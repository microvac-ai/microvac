import { resolveExternalTestDatabaseUrl } from "../../__tests__/helpers/external-test-database.js";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import express from "express";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  activityLog,
  applyPendingMigrations,
  companies,
  createDb,
  publications,
} from "@paperclipai/db";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "../../__tests__/helpers/embedded-postgres.js";
import { actorMiddleware } from "../../middleware/auth.js";
import { errorHandler } from "../../middleware/index.js";
import { createLocalAgentProcessBoundary } from "../../middleware/local-agent-process-boundary.js";
import { activatePublications } from "./port.js";
import { publicationsRoutes } from "./routes.js";

/**
 * MON-1677: verifies the `local_trusted` deployment-mode semantics that
 * `plan`'s human check (`req.actor.type === "board"`,
 * server/src/microvac/publications/port.ts `isHuman`) relies on, end to end
 * through real HTTP requests from separate OS processes — not a hand-built
 * `req.actor` fixture (see routes.test.ts for the fixture-level coverage of
 * the 403/200 split between an agent and a board actor).
 *
 * In `local_trusted` mode (no login), `actorMiddleware` grants implicit board
 * access to a request with no bearer credential only when
 * `localAgentProcessBoundary.grantsImplicitBoard` classifies the calling
 * process as NOT an agent run (server/src/middleware/local-agent-process-
 * boundary.ts, exhaustively covered by its own process-spawning test suite in
 * local-agent-process-boundary.test.ts). This test closes the loop: an
 * agent-run process calling `plan` directly over HTTP, bypassing
 * its own agent key, is downgraded to `{ type: "none" }` and rejected, never
 * elevated to "human" merely because it reached the local port without
 * credentials.
 */
const external = resolveExternalTestDatabaseUrl("PAPERCLIP_PUBLICATIONS_TEST_DATABASE_URL");
const embeddedPostgresSupport = external ? { supported: true, reason: undefined } : await getEmbeddedPostgresTestSupport();
const processSpawningSupported = process.platform === "linux" || process.platform === "darwin";
const describeSupported = embeddedPostgresSupport.supported && processSpawningSupported ? describe : describe.skip;

if (!embeddedPostgresSupport.supported || !processSpawningSupported) {
  console.warn(
    "Skipping local_trusted authorize-send process-boundary test: "
      + `${!embeddedPostgresSupport.supported ? (embeddedPostgresSupport.reason ?? "embedded Postgres unsupported") : "process spawning unsupported on this platform"}`,
  );
}

describeSupported("plan honors the local_trusted agent-process boundary", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;
  let server: Server;
  let baseUrl: string;
  let deactivate: (() => void) | null = null;

  beforeAll(async () => {
    if (external) await applyPendingMigrations(external);
    else tempDb = await startEmbeddedPostgresTestDatabase("paperclip-publications-local-trusted-");
    db = createDb(external ?? tempDb!.connectionString);
    deactivate = activatePublications();

    const app = express();
    app.use(express.json());
    app.use(actorMiddleware(db, {
      deploymentMode: "local_trusted",
      localAgentProcessBoundary: createLocalAgentProcessBoundary({}),
    }));
    app.use("/api", publicationsRoutes(db));
    app.use(errorHandler);
    await new Promise<void>((resolve) => {
      server = app.listen(0, "127.0.0.1", () => resolve());
    });
    const { port } = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${port}/api`;
  }, 30_000);

  afterEach(async () => {
    await db.delete(activityLog);
    await db.delete(publications);
    await db.delete(companies);
  });

  afterAll(async () => {
    deactivate?.();
    await new Promise((resolve) => server.close(resolve));
    await db?.$client.end({ timeout: 1 });
    await tempDb?.cleanup();
  });

  function operatorEnvironment(): NodeJS.ProcessEnv {
    const env = { ...process.env };
    for (const key of ["PAPERCLIP_RUN_ID", "PAPERCLIP_AGENT_ID", "PAPERCLIP_AGENT_KEY_ID", "PAPERCLIP_RUNNER_INSTANCE_ID"]) {
      delete env[key];
    }
    return env;
  }

  function agentRunEnvironment(): NodeJS.ProcessEnv {
    return { ...operatorEnvironment(), PAPERCLIP_RUN_ID: randomUUID() };
  }

  /** POST `path` from a fresh child process, with `env` controlling how the process boundary classifies it. */
  function postFromProcess(
    path: string,
    body: Record<string, unknown>,
    env: NodeJS.ProcessEnv,
  ): Promise<{ status: number; body: unknown }> {
    const script = [
      "fetch(process.argv[1], {",
      "  method: 'POST',",
      "  headers: { 'content-type': 'application/json' },",
      "  body: process.argv[2],",
      "}).then(async (r) => {",
      "  const text = await r.text();",
      "  process.stdout.write(JSON.stringify({ status: r.status, body: text ? JSON.parse(text) : null }));",
      "});",
    ].join("\n");
    return new Promise((resolve, reject) => {
      execFile(
        process.execPath,
        ["-e", script, `${baseUrl}${path}`, JSON.stringify(body)],
        { env, timeout: 20_000 },
        (error, stdout) => {
          if (error) reject(error);
          else resolve(JSON.parse(stdout));
        },
      );
    });
  }

  it("rejects authorize-send from an agent-run process with no bearer token, accepts it from an operator process", async () => {
    const companyId = randomUUID();
    await db.insert(companies).values({ id: companyId, name: "Local Trusted Co", issuePrefix: "LTC" });

    // Build the publication up to send_authorization as the operator (board)
    // process, mirroring a human using the local web app with no credentials.
    const created = (await postFromProcess(
      `/companies/${companyId}/publications`,
      { type: "linkedin_text", content: { text: "Ready to ship" } },
      operatorEnvironment(),
    )) as { status: number; body: { id: string; version: number } };
    expect(created.status).toBe(201);
    const publicationId = created.body.id;

    const started = (await postFromProcess(
      `/companies/${companyId}/publications/${publicationId}/start-validation`,
      { expectedVersion: created.body.version },
      operatorEnvironment(),
    )) as { status: number; body: { version: number } };
    expect(started.status).toBe(200);

    const approved = (await postFromProcess(
      `/companies/${companyId}/publications/${publicationId}/approve`,
      { expectedVersion: started.body.version },
      operatorEnvironment(),
    )) as { status: number; body: { version: number; status: string } };
    expect(approved.status).toBe(200);
    expect(approved.body.status).toBe("send_authorization");

    // An agent-run process (PAPERCLIP_RUN_ID set) calling plan
    // directly over HTTP without its agent key is downgraded to { type:
    // "none" } by the process boundary, never implicitly elevated to board
    // merely for lacking a bearer token on a local_trusted instance.
    const deniedToAgentRun = await postFromProcess(
      `/companies/${companyId}/publications/${publicationId}/plan`,
      { expectedVersion: approved.body.version, scheduledAt: "2027-01-10T09:00:00.000Z" },
      agentRunEnvironment(),
    );
    expect(deniedToAgentRun.status).toBe(401);

    const [row] = await db.select().from(publications).where(eq(publications.id, publicationId));
    expect(row?.status).toBe("send_authorization");
    expect(row?.version).toBe(approved.body.version);

    // The operator process (no run id, the same process class a human's
    // browser session resolves to) is granted board access and may plan
    // the send.
    const authorizedByOperator = (await postFromProcess(
      `/companies/${companyId}/publications/${publicationId}/plan`,
      { expectedVersion: approved.body.version, scheduledAt: "2027-01-10T09:00:00.000Z" },
      operatorEnvironment(),
    )) as { status: number; body: { status: string } };
    expect(authorizedByOperator.status).toBe(200);
    expect(authorizedByOperator.body.status).toBe("scheduled");
  });
});
