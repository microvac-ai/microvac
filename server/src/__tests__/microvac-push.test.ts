import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Context } from "@deepseek-ai/cordis";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { agents, companies, companyMemberships, createDb, issues, issueThreadInteractions } from "@paperclipai/db";
import { getEmbeddedPostgresTestSupport, startEmbeddedPostgresTestDatabase } from "./helpers/embedded-postgres.js";
import * as defaultBlockReasons from "../microvac/block-reasons/defaults.js";
import { BlockReasonRegistry } from "../microvac/block-reasons/registry.js";
import {
  activePushNotifier,
  attachPushDatabase,
  PushNotifier,
  pushNotificationsPlugin,
} from "../microvac/push/notifier.js";
import { PushStore } from "../microvac/push/store.js";
import type { PushRequest } from "../microvac/push/web-push.js";

/** A question asked on an issue reaches the subscribed board members of its company. */
const support = await getEmbeddedPostgresTestSupport();
const describePostgres = support.supported ? describe : describe.skip;
if (!support.supported) console.warn(`Skipping push notification tests: ${support.reason}`);

const keys = {
  p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
  auth: "BTBZMqHH6r4Tts7J_aSIgg",
};

describePostgres("push notifications on block reasons", () => {
  let db: ReturnType<typeof createDb>;
  let database: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>>;
  let kernel: { dispose(): Promise<unknown> } | undefined;
  let registry: BlockReasonRegistry;
  let dir: string;
  const companyId = randomUUID();
  const otherCompanyId = randomUUID();
  const agentId = randomUUID();
  const issueId = randomUUID();

  beforeAll(async () => {
    database = await startEmbeddedPostgresTestDatabase("microvac-push-");
    db = createDb(database.connectionString);
    dir = mkdtempSync(path.join(tmpdir(), "microvac-push-it-"));
    await db.insert(companies).values([
      { id: companyId, name: "Push", issuePrefix: "PSH", requireBoardApprovalForNewAgents: false },
      { id: otherCompanyId, name: "Other", issuePrefix: "OTP", requireBoardApprovalForNewAgents: false },
    ]);
    await db.insert(companyMemberships).values([
      { companyId, principalType: "user", principalId: "member", status: "active", membershipRole: "owner" },
      { companyId: otherCompanyId, principalType: "user", principalId: "outsider", status: "active", membershipRole: "owner" },
    ] as never);
    await db.insert(agents).values({ id: agentId, companyId, name: "Coder", role: "engineer", adapterType: "hermes_local", status: "active" });
    await db.insert(issues).values({
      id: issueId, companyId, title: "Pick a database", identifier: "PSH-1", issueNumber: 1, status: "in_progress", assigneeAgentId: agentId,
    });
    const root = new Context();
    kernel = await root.plugin({
      name: "test/push",
      async apply(ctx: Context) {
        await ctx.plugin(BlockReasonRegistry);
        await ctx.plugin(defaultBlockReasons);
        await ctx.plugin({
          name: "test/push-registry",
          inject: ["blockReasons"],
          apply(inner: Context) {
            registry = inner.blockReasons;
          },
        });
      },
    });
  }, 60_000);

  afterAll(async () => {
    await kernel?.dispose();
    await database?.cleanup();
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  it("notifies the subscribed members when the agent asks a question", async () => {
    const store = new PushStore(path.join(dir, "it.json"));
    await store.subscribe("member", { endpoint: "https://push.example.net/member", keys });
    await store.subscribe("outsider", { endpoint: "https://push.example.net/outsider", keys });
    const sent: PushRequest[] = [];
    const notifier = new PushNotifier({
      db,
      registry,
      store,
      config: { reasons: ["awaiting_human_answer"], subject: "mailto:admin@example.com", sweepSeconds: 60 },
      send: async (request) => {
        sent.push(request);
        return "delivered";
      },
    });
    await notifier.sweep();
    expect(sent).toEqual([]);

    await db.insert(issueThreadInteractions).values({
      companyId, issueId, kind: "ask_user_questions", title: "Which database?", payload: { questions: [] } as never, createdByAgentId: agentId,
    });
    await notifier.sweep();
    expect(sent.map((request) => request.endpoint)).toEqual(["https://push.example.net/member"]);
    await notifier.sweep();
    expect(sent).toHaveLength(1);
  });

  it("starts as a Cordis plugin once the server hands it the database, and stops with it", async () => {
    vi.useFakeTimers({ toFake: ["setInterval"] });
    try {
      const root = new Context();
      const host = await root.plugin({
        name: "test/push-plugin",
        async apply(ctx: Context) {
          await ctx.plugin(BlockReasonRegistry);
          await ctx.plugin(defaultBlockReasons);
          await ctx.plugin(pushNotificationsPlugin(path.join(dir, "plugin.json")), {
            reasons: " awaiting_human_answer, ", subject: "", sweepSeconds: 60,
          });
        },
      });
      attachPushDatabase(db);
      expect(activePushNotifier()?.reasons).toEqual(["awaiting_human_answer"]);
      await host.dispose();
      expect(activePushNotifier()).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});
