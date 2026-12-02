import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { errorHandler } from "../../middleware/index.js";
import { PushNotifier } from "./notifier.js";
import { isAcceptablePushEndpoint, microvacPushRoutes } from "./routes.js";
import { PushStore } from "./store.js";

const keys = {
  p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
  auth: "BTBZMqHH6r4Tts7J_aSIgg",
};
const endpoint = "https://fcm.googleapis.com/fcm/send/abc";
const board = (userId: string) => ({ type: "board", userId, source: "session", isInstanceAdmin: false });
const agent = { type: "agent", agentId: "a1", companyId: "c1", source: "agent_key" };

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function createApp(actor: unknown, options: { running?: boolean } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), "microvac-push-routes-"));
  dirs.push(dir);
  const send = vi.fn(async () => "delivered" as const);
  const notifier = new PushNotifier({
    db: {} as never,
    registry: { candidates: async () => new Set<string>(), compute: async () => new Map() } as never,
    store: new PushStore(path.join(dir, "microvac-push.json")),
    config: { reasons: ["awaiting_human_answer"], subject: "mailto:admin@example.com", sweepSeconds: 60 },
    source: { companyIds: async () => [], issues: async () => [], recipients: async () => [] },
    send,
  });
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.actor = actor as never;
    next();
  });
  app.use("/api", microvacPushRoutes({} as never, { notifier: () => (options.running === false ? null : notifier) }));
  app.use(errorHandler);
  return { app, notifier, send };
}

describe("microvac push routes", () => {
  it("gives the public key and whether this browser is subscribed", async () => {
    const { app, notifier } = createApp(board("u1"));
    const before = await request(app).get("/api/microvac/push").query({ endpoint });
    expect(before.body).toEqual({
      enabled: true, publicKey: (await notifier.store.vapidKeys()).publicKey, reasons: ["awaiting_human_answer"], subscribed: false,
    });
    expect((await request(app).post("/api/microvac/push/subscriptions").send({ endpoint, keys })).status).toBe(201);
    expect((await request(app).get("/api/microvac/push").query({ endpoint })).body.subscribed).toBe(true);
    expect(await notifier.store.subscriptionsOf(["u1"])).toMatchObject([{ endpoint, keys, userId: "u1" }]);
  });

  it("sends a test notification to the caller's own subscription only", async () => {
    const { app, send } = createApp(board("u1"));
    expect((await request(app).post("/api/microvac/push/test").send({ endpoint })).status).toBe(409);
    await request(app).post("/api/microvac/push/subscriptions").send({ endpoint, keys });
    const response = await request(app).post("/api/microvac/push/test").send({ endpoint });
    expect(response.body).toEqual({ outcome: "delivered" });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("unsubscribes", async () => {
    const { app, notifier } = createApp(board("u1"));
    await request(app).post("/api/microvac/push/subscriptions").send({ endpoint, keys });
    expect((await request(app).delete("/api/microvac/push/subscriptions").send({ endpoint })).status).toBe(204);
    expect(await notifier.store.subscriptionsOf(["u1"])).toEqual([]);
  });

  it("refuses agents, bad subscriptions and a disabled plugin", async () => {
    expect((await request(createApp(agent).app).get("/api/microvac/push")).status).toBe(403);
    const { app } = createApp(board("u1"));
    for (const body of [
      { endpoint: "http://fcm.googleapis.com/x", keys },
      { endpoint: "https://127.0.0.1/x", keys },
      { endpoint, keys: { ...keys, auth: "short" } },
      { endpoint, keys, extra: true },
    ]) {
      expect((await request(app).post("/api/microvac/push/subscriptions").send(body)).status).toBe(400);
    }
    const off = createApp(board("u1"), { running: false }).app;
    expect((await request(off).get("/api/microvac/push")).body).toEqual({ enabled: false, publicKey: null, reasons: [], subscribed: false });
    const refused = await request(off).post("/api/microvac/push/subscriptions").send({ endpoint, keys });
    expect(refused.status).toBe(409);
    expect(refused.body.details).toEqual({ code: "push_disabled" });
  });

  it("accepts push service URLs only", () => {
    for (const ok of [endpoint, "https://updates.push.services.mozilla.com/wpush/v2/x", "https://web.push.apple.com/abc"]) {
      expect(isAcceptablePushEndpoint(ok)).toBe(true);
    }
    for (const bad of [
      "http://web.push.apple.com/x", "https://localhost/x", "https://10.0.0.1/x", "https://[::1]/x", "https://printer.local/x",
      "https://db.internal/x", "https://user:pw@push.example.com/x", "https://intranet/x", "not a url",
    ]) {
      expect(isAcceptablePushEndpoint(bad)).toBe(false);
    }
  });
});
