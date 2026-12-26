import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { agents, companies, companyMemberships, createDb, issues } from "@paperclipai/db";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { getEmbeddedPostgresTestSupport, startEmbeddedPostgresTestDatabase } from "./helpers/embedded-postgres.js";

// The services have their own tests. These tests keep the access checks of the
// routes and the exact input that the services receive.
const confirmNativeControllerStopped = vi.hoisted(() => vi.fn());
const confirmOwnerGone = vi.hoisted(() => vi.fn());
vi.mock("../services/native-runtime/native-controller-host-recovery.js", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  confirmNativeControllerStopped,
}));
vi.mock("../services/recovery/owner-gone-attestation.js", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  confirmOwnerGone,
}));

const support = await getEmbeddedPostgresTestSupport();
const stopEvidence = "The previous server is off and its disk is detached.";
const routes = [
  {
    path: "confirm-controller-stopped",
    service: confirmNativeControllerStopped,
    body: { actionId: randomUUID(), runId: randomUUID(), stopEvidence },
  },
  {
    path: "confirm-owner-gone",
    service: confirmOwnerGone,
    body: {
      actionId: randomUUID(),
      recordId: randomUUID(),
      stopEvidence,
      recordVersion: "2026-01-01T00:00:00.000Z",
    },
  },
];

describe.skipIf(!support.supported)("confirming that the owner of a resource stopped", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;
  let issueRoutes!: typeof import("../routes/issues.js").issueRoutes;
  let errorHandler!: typeof import("../middleware/index.js").errorHandler;
  let ownableKinds!: typeof import("../services/recovery/ownership-registry.js").OWNABLE_KINDS;
  const companyId = randomUUID();
  const agentId = randomUUID();
  const issueId = randomUUID();

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-confirm-owner-stop-");
    db = createDb(tempDb.connectionString);
    ({ issueRoutes } = await import("../routes/issues.js"));
    ({ errorHandler } = await import("../middleware/index.js"));
    ({ OWNABLE_KINDS: ownableKinds } = await import("../services/recovery/ownership-registry.js"));
    await db.insert(companies).values({ id: companyId, name: "Company", issuePrefix: "OWN" });
    await db.insert(companyMemberships).values({
      companyId,
      principalType: "user",
      principalId: "board-user",
      status: "active",
      membershipRole: "admin",
    });
    await db.insert(agents).values({
      id: agentId,
      companyId,
      name: "Agent",
      role: "engineer",
      adapterType: "codex_local",
      adapterConfig: {},
      runtimeConfig: {},
      permissions: {},
    });
    await db.insert(issues).values({
      id: issueId,
      companyId,
      title: "Stuck task",
      status: "blocked",
      priority: "medium",
      assigneeAgentId: agentId,
      issueNumber: 1,
      identifier: "OWN-1",
    });
  }, 180_000);

  afterAll(async () => {
    await db?.$client.end({ timeout: 1 });
    await tempDb?.cleanup();
  });

  beforeEach(() => {
    for (const { service } of routes) service.mockReset().mockResolvedValue({ status: "queued" });
  });

  function board(membershipRole: "admin" | "viewer", company = companyId): Express.Request["actor"] {
    return {
      type: "board",
      userId: "board-user",
      companyIds: [company],
      memberships: [{ companyId: company, membershipRole, status: "active" }],
      isInstanceAdmin: false,
      source: "session",
    };
  }

  function post(actor: Express.Request["actor"], path: string, body: object, id = issueId) {
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.actor = actor;
      next();
    });
    app.use("/api", issueRoutes(db, {} as Parameters<typeof issueRoutes>[1]));
    app.use(errorHandler);
    return request(app).post(`/api/issues/${id}/recovery-actions/${path}`).send(body);
  }

  describe.each(routes)("$path", ({ path, service, body }) => {
    it("gives the confirmation of a board admin to the service", async () => {
      const res = await post(board("admin"), path, body);

      expect(res.status, JSON.stringify(res.body)).toBe(202);
      expect(res.body).toEqual({ status: "queued" });
      expect(service).toHaveBeenCalledTimes(1);
      expect(service.mock.calls[0]![0]).toEqual({
        db,
        companyId,
        issueId,
        actorId: "board-user",
        ...body,
        ...(service === confirmOwnerGone ? { kinds: ownableKinds } : {}),
      });
    });

    it.each([
      ["a viewer", () => board("viewer"), 403],
      [
        "an agent",
        (): Express.Request["actor"] => ({
          type: "agent",
          agentId,
          companyId,
          runId: randomUUID(),
          source: "agent_jwt",
        }),
        403,
      ],
      ["a member of another company", () => board("admin", randomUUID()), 404],
    ])("refuses %s", async (_name, actor, status) => {
      const res = await post(actor(), path, body);

      expect(res.status, JSON.stringify(res.body)).toBe(status);
      expect(service).not.toHaveBeenCalled();
    });

    it("refuses an unknown task and a short proof", async () => {
      expect((await post(board("admin"), path, body, randomUUID())).status).toBe(404);
      expect((await post(board("admin"), path, { ...body, stopEvidence: "stopped" })).status).toBe(400);
      expect(service).not.toHaveBeenCalled();
    });
  });
});
