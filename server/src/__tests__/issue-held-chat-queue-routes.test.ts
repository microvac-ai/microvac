import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import request from "supertest";
import { beforeAll, describe, expect, it } from "vitest";
import { agents, agentWakeupRequests, heartbeatRuns, issueComments, issues } from "@paperclipai/db";
import { instanceSettingsService } from "../services/instance-settings.js";
import { getEmbeddedPostgresTestSupport } from "./helpers/embedded-postgres.js";
import { createIssueQueuedCommentsHarness, type QueuedCommentsDb } from "./helpers/issue-queued-comments-harness.js";

const support = await getEmbeddedPostgresTestSupport();

(support.supported ? describe : describe.skip)("queued comments of a chat that the daily limit holds", () => {
  const h = createIssueQueuedCommentsHarness("paperclip-held-chat-queue-");
  let db!: QueuedCommentsDb;
  beforeAll(async () => {
    db = h.db;
    await instanceSettingsService(db).updateExperimental({ enableAgentChat: true });
  });

  /** A chat with two queued messages, one held message, and an agent at its daily run limit. */
  async function seedHeldChat() {
    const seeded = await h.seedQueue();
    await db.update(issues).set({
      conversationAgentId: seeded.agentId, conversationUserId: "queue-owner", conversationState: "waiting",
    }).where(eq(issues.id, seeded.issueId));
    await db.update(agents).set({ runtimeConfig: { heartbeat: { maxDailyRuns: 1 } } }).where(eq(agents.id, seeded.agentId));
    await db.update(heartbeatRuns).set({ startedAt: new Date() }).where(eq(heartbeatRuns.id, seeded.runId));
    const heldId = randomUUID();
    await db.insert(issueComments).values({
      id: heldId, companyId: seeded.companyId, issueId: seeded.issueId, authorType: "user",
      authorUserId: "queue-owner", body: "Held message", clientRequestId: randomUUID(),
    });
    return { ...seeded, heldId };
  }

  async function readQueue(seeded: { companyId: string; issueId: string }) {
    const response = await request(h.app(seeded.companyId)).get(`/api/issues/${seeded.issueId}/queued-comments`);
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    return response.body;
  }

  const entriesOf = (queue: { entries: Array<Record<string, any>> }) =>
    queue.entries.map(({ comment, position, canEdit, canDiscard }) => ({ id: comment.id, position, canEdit, canDiscard }));

  it("shows the held message as saved and read-only when there is no queue", async () => {
    const seeded = await seedHeldChat();
    await db.delete(agentWakeupRequests).where(eq(agentWakeupRequests.id, seeded.wakeId));

    const queue = await readQueue(seeded);

    expect(queue).toMatchObject({
      issueId: seeded.issueId, queueId: null, state: "deferred", targetRunId: null, steeringDisposition: "unsupported",
      executionWait: { reason: "heartbeat.daily_run_limit", message: expect.stringContaining("Your message is saved") },
    });
    expect(entriesOf(queue)).toEqual([{ id: seeded.heldId, position: 0, canEdit: false, canDiscard: false }]);
  });

  it("adds the held message after the queued messages, which keep their controls", async () => {
    const seeded = await seedHeldChat();
    // This queued message is also owed to the chat. It must not appear two times.
    await db.update(issueComments).set({ clientRequestId: randomUUID() }).where(eq(issueComments.id, seeded.commentIds[1]!));

    const queue = await readQueue(seeded);

    expect(queue).toMatchObject({
      queueId: seeded.wakeId, state: "deferred", targetRunId: seeded.runId,
      executionWait: { reason: "heartbeat.daily_run_limit" },
    });
    expect(entriesOf(queue)).toEqual([
      { id: seeded.commentIds[0], position: 0, canEdit: true, canDiscard: true },
      { id: seeded.commentIds[1], position: 1, canEdit: true, canDiscard: true },
      { id: seeded.heldId, position: 2, canEdit: false, canDiscard: false },
    ]);
  });

  it("keeps the wait reason that the queue already has", async () => {
    const seeded = await seedHeldChat();
    const [wake] = await db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.id, seeded.wakeId));
    const executionWait = { reason: "test_wait", message: "The queue waits for another reason." };
    await db.update(agentWakeupRequests).set({ payload: { ...wake!.payload, executionWait } })
      .where(eq(agentWakeupRequests.id, seeded.wakeId));

    expect((await readQueue(seeded)).executionWait).toEqual(executionWait);
  });
});
