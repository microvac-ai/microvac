import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { IssueBlockReason } from "@paperclipai/shared";
import { Config, PushNotifier, notificationFor, parseReasons, vapidSubject, type PushIssue, type PushSource } from "./notifier.js";
import { PushStore } from "./store.js";
import type { PushRequest } from "./web-push.js";

const keys = {
  p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
  auth: "BTBZMqHH6r4Tts7J_aSIgg",
};
const reason = (id: string, label = id): IssueBlockReason => ({ id, label, priority: 10 });
const issue = (id: string, extra: Partial<PushIssue> = {}): PushIssue => ({
  id, status: "in_progress", parentId: null, identifier: `MV-${id}`, title: `Task ${id}`, companyId: "c1", issuePrefix: "MV", ...extra,
});

const dirs: string[] = [];
function store() {
  const dir = mkdtempSync(path.join(tmpdir(), "microvac-push-"));
  dirs.push(dir);
  return new PushStore(path.join(dir, "microvac-push.json"));
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function setup(options: { reasons?: string[]; recipients?: string[] } = {}) {
  const has = new Map<string, Set<string>>(); // reasonId -> issue ids
  const all = new Map<string, IssueBlockReason[]>();
  const setReasons = (issueId: string, list: IssueBlockReason[]) => {
    all.set(issueId, list);
    for (const ids of has.values()) ids.delete(issueId);
    for (const entry of list) (has.get(entry.id) ?? has.set(entry.id, new Set()).get(entry.id)!).add(issueId);
  };
  const registry = {
    candidates: vi.fn(async (ids: readonly string[]) => new Set(ids.flatMap((id) => [...(has.get(id) ?? [])]))),
    compute: vi.fn(async (rows: { id: string }[]) => new Map(rows.filter((row) => all.has(row.id)).map((row) => [row.id, all.get(row.id)!]))),
  };
  const source: PushSource = {
    companyIds: async () => ["c1"],
    issues: async (_companyId, ids) => ids.map((id) => issue(id)),
    recipients: async () => options.recipients ?? ["u1"],
  };
  const sent: { endpoint: string; request: PushRequest }[] = [];
  const outcomes = new Map<string, "delivered" | "gone" | "failed">();
  const send = vi.fn(async (request: PushRequest) => {
    sent.push({ endpoint: request.endpoint, request });
    return outcomes.get(request.endpoint) ?? "delivered";
  });
  const pushStore = store();
  const notifier = new PushNotifier({
    db: {} as never,
    registry: registry as never,
    store: pushStore,
    config: { reasons: options.reasons ?? ["awaiting_human_answer"], subject: "mailto:admin@example.com", sweepSeconds: 60 },
    source,
    send,
  });
  return { notifier, setReasons, sent, outcomes, pushStore, registry };
}

describe("push notifier", () => {
  it("touches nothing while nobody is subscribed, then starts from what is there", async () => {
    const { notifier, setReasons, sent, pushStore, registry } = setup();
    setReasons("old", [reason("awaiting_human_answer")]);
    await notifier.sweep();
    await notifier.sweepCompany("c1");
    expect(registry.candidates).not.toHaveBeenCalled();

    await pushStore.subscribe("u1", { endpoint: "https://push.example.net/a", keys });
    await notifier.sweep();
    expect(sent).toEqual([]);
    setReasons("new", [reason("awaiting_human_answer")]);
    await notifier.sweepCompany("c1");
    expect(sent).toHaveLength(1);
  });

  it("records what is there on the first sweep, then notifies only issues entering a configured reason", async () => {
    const { notifier, setReasons, sent, pushStore } = setup();
    await pushStore.subscribe("u1", { endpoint: "https://push.example.net/a", keys });
    setReasons("old", [reason("awaiting_human_answer")]);
    await notifier.sweep();
    expect(sent).toEqual([]);

    setReasons("new", [reason("awaiting_human_answer", "Awaiting your answer")]);
    setReasons("failed", [reason("agent_failed")]);
    await notifier.sweep();
    expect(sent.map((entry) => entry.endpoint)).toEqual(["https://push.example.net/a"]);
    expect(sent[0]!.request.headers).toMatchObject({ "Content-Encoding": "aes128gcm", Topic: expect.any(String) });

    await notifier.sweep();
    expect(sent).toHaveLength(1);

    // Answered, then asked again: it enters the reason again.
    setReasons("new", []);
    await notifier.sweep();
    setReasons("new", [reason("awaiting_human_answer")]);
    await notifier.sweep();
    expect(sent).toHaveLength(2);
  });

  it("notifies a reason that is not the issue's top one", async () => {
    const { notifier, setReasons, sent, pushStore } = setup();
    await pushStore.subscribe("u1", { endpoint: "https://push.example.net/a", keys });
    await notifier.sweep();
    setReasons("both", [reason("agent_failed"), reason("awaiting_human_answer")]);
    await notifier.sweep();
    expect(sent).toHaveLength(1);
  });

  it("sends only to subscribed members of the issue's company", async () => {
    const { notifier, setReasons, sent, pushStore } = setup({ recipients: ["u1", "u2"] });
    await pushStore.subscribe("u1", { endpoint: "https://push.example.net/u1", keys });
    await pushStore.subscribe("outsider", { endpoint: "https://push.example.net/outsider", keys });
    await notifier.sweep();
    setReasons("x", [reason("awaiting_human_answer")]);
    await notifier.sweep();
    expect(sent.map((entry) => entry.endpoint)).toEqual(["https://push.example.net/u1"]);
  });

  it("drops a subscription the push service reports gone", async () => {
    const { notifier, setReasons, outcomes, pushStore } = setup();
    await pushStore.subscribe("u1", { endpoint: "https://push.example.net/gone", keys });
    outcomes.set("https://push.example.net/gone", "gone");
    await notifier.sweep();
    setReasons("x", [reason("awaiting_human_answer")]);
    await notifier.sweep();
    expect(await pushStore.subscriptionsOf(["u1"])).toEqual([]);
  });

  it("follows the configured reasons", async () => {
    const { notifier, setReasons, sent, pushStore } = setup({ reasons: ["agent_failed"] });
    await pushStore.subscribe("u1", { endpoint: "https://push.example.net/a", keys });
    await notifier.sweep();
    setReasons("q", [reason("awaiting_human_answer")]);
    setReasons("f", [reason("agent_failed")]);
    await notifier.sweep();
    expect(sent).toHaveLength(1);
  });

  it("builds the notification from the issue and its reason", () => {
    expect(notificationFor(issue("1"), reason("agent_failed", "Agent failed"))).toEqual({
      title: "MV-1: Agent failed", body: "Task 1", url: "/MV/issues/MV-1", tag: "microvac-issue-1",
    });
  });

  it("opens the pending question's card on the Decisions page, inherited or not", () => {
    const own = { ...reason("awaiting_human_answer", "Awaiting your answer"), detail: { text: "Which database?", interactionId: "i-7" } };
    expect(notificationFor(issue("1"), own)).toEqual({
      title: "MV-1: Awaiting your answer", body: "Task 1", url: "/MV/decisions?card=issue_thread_interaction%3Ai-7", tag: "microvac-issue-1",
    });
    const inherited = { ...reason("blocked_by_child", "Blocked by a subtask"), detail: { issueId: "2", reasonId: "awaiting_human_answer", interactionId: "i-8" } };
    expect(notificationFor(issue("1"), inherited).url).toBe("/MV/decisions?card=issue_thread_interaction%3Ai-8");
    expect(new URL(notificationFor(issue("1"), own).url, "https://mv.example").searchParams.get("card")).toBe("issue_thread_interaction:i-7");
  });

  it("notifies no block reason by default (ADR 0047)", () => {
    expect(parseReasons(Config({} as never).reasons)).toEqual([]);
  });

  it("reads the comma-separated reasons", () => {
    expect(parseReasons(" agent_failed,,awaiting_human_answer , agent_failed")).toEqual(["agent_failed", "awaiting_human_answer"]);
    expect(parseReasons("")).toEqual([]);
  });

  it("picks the VAPID subject from the config, then the public URL", () => {
    expect(vapidSubject("mailto:ops@example.com", {})).toBe("mailto:ops@example.com");
    expect(vapidSubject("", { PAPERCLIP_PUBLIC_URL: "https://mv.example.com/app" })).toBe("https://mv.example.com");
    expect(vapidSubject("", { PAPERCLIP_PUBLIC_URL: "http://localhost:3100" })).toBe("mailto:push@microvac.invalid");
  });
});

describe("push store", () => {
  it("generates the VAPID keys once and keeps the file private", async () => {
    const pushStore = store();
    const first = await pushStore.vapidKeys();
    expect(await new PushStore(pushStore.filename).vapidKeys()).toEqual(first);
    expect(statSync(pushStore.filename).mode & 0o777).toBe(0o600);
  });

  it("gives an endpoint to one user and lets only its owner remove it", async () => {
    const pushStore = store();
    await pushStore.subscribe("u1", { endpoint: "https://push.example.net/a", keys });
    await pushStore.subscribe("u2", { endpoint: "https://push.example.net/a", keys });
    expect((await pushStore.subscriptionsOf(["u1", "u2"])).map((entry) => entry.userId)).toEqual(["u2"]);
    expect(await pushStore.unsubscribe("https://push.example.net/a", "u1")).toBe(false);
    expect(await pushStore.unsubscribe("https://push.example.net/a", "u2")).toBe(true);
  });
});
