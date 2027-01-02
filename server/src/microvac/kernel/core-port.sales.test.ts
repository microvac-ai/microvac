import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import express from "express";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as salesPlugin from "@microvac/plugin-sales";

const logActivity = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("../../services/activity-log.js", () => ({ logActivity, publishActivity: vi.fn() }));

import { errorHandler } from "../../middleware/index.js";
import type { CorePort } from "./core-port.js";
import { pluginRoutes, servePluginRoutes } from "./plugin-routes.js";
import { PluginStateStore } from "./plugin-state.js";

const board = (userId: string, companyIds = ["c1"]) => ({
  type: "board",
  userId,
  source: "session",
  isInstanceAdmin: false,
  companyIds,
  memberships: companyIds.map((companyId) => ({ companyId, status: "active", membershipRole: "owner" })),
});
const agent = { type: "agent", agentId: "a1", companyId: "c1", source: "agent_key" };
const ISSUE = "5f0c1d6e-0000-4000-8000-000000000001";

const dirs: string[] = [];
let stopServing: (() => void) | null = null;
let cards: Map<string, { status: string; outcome: string | null }>;
let fetches: string[];

beforeEach(() => {
  cards = new Map();
  fetches = [];
});

afterEach(() => {
  stopServing?.();
  stopServing = null;
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  logActivity.mockClear();
});

function storeFile() {
  const dir = mkdtempSync(path.join(tmpdir(), "microvac-sales-"));
  dirs.push(dir);
  return path.join(dir, "microvac-sales.json");
}

/** A port over a real state file, with an in-memory vault and cards and a fetch that fails the test. */
function fakePort(store: PluginStateStore): CorePort {
  let ids = 0;
  return {
    read: (companyId) => store.read(companyId),
    update: (companyId, change) => store.update(companyId, change),
    secret: async () => null,
    hasSecret: async () => false,
    async createConfirmation() {
      const id = `card-${++ids}`;
      cards.set(id, { status: "pending", outcome: null });
      return { id };
    },
    card: async (_companyId, id) => cards.get(id) ?? null,
    issueExists: async (companyId, issueId) => companyId === "c1" && issueId === ISSUE,
    goalExists: async () => false,
    comment: async () => undefined,
    notify: async () => undefined,
    runsSince: async () => 0,
    readAsset: async () => null,
    newId: () => `id-${++ids}`,
    fetch: (async (url: string) => {
      fetches.push(String(url));
      throw new Error("no network in tests");
    }) as typeof fetch,
    now: () => new Date("2026-12-10T12:00:00.000Z"),
  };
}

function createApp(actor: unknown, options: { running?: boolean } = {}) {
  const store = new PluginStateStore(storeFile());
  if (options.running !== false) {
    // The plugin's own host face builds its desk over the port and serves its routes.
    salesPlugin.apply({
      microvacPorts: { open: () => ({ connect: () => fakePort(store), serve: (routes: never) => servePluginRoutes("sales", routes, store as never) }) },
      effect: (start: () => () => void) => void (stopServing = start()),
    });
  }
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.actor = actor as never;
    next();
  });
  app.use("/api", pluginRoutes({} as never));
  app.use(errorHandler);
  return { app, store };
}

const mandateInput = {
  productId: "engawa",
  target: "A2 Japanese learners",
  offer: "19 € launch price",
  tone: "warm",
  channels: ["bluesky"],
  maxPerWeek: { bluesky: 3 },
};

describe("sales routes", () => {
  it("answer 404 while the plugin is not running", async () => {
    const { app } = createApp(board("u1"), { running: false });
    expect((await request(app).get("/api/companies/c1/sales")).status).toBe(404);
  });

  it("refuse another company's board", async () => {
    const { app } = createApp(board("u1", ["c2"]));
    expect((await request(app).get("/api/companies/c1/sales")).status).toBe(403);
  });

  it("show an explicit empty state without the Gumroad token, and never call the network", async () => {
    const { app } = createApp(board("u1"));
    const response = await request(app).get("/api/companies/c1/sales");
    expect(response.status).toBe(200);
    expect(response.body.sales).toEqual({ state: "unconfigured" });
    expect(response.body.products.map((product: { id: string }) => product.id)).toEqual(["engawa"]);
    expect(response.body.quotas.elevenlabs).toMatchObject({ used: 0, limit: 30000, level: "ok" });
    expect(response.body.secrets.GUMROAD_ACCESS_TOKEN).toBe(false);
    expect(fetches).toEqual([]);
  });

  it("let only the board change the settings, and log the change", async () => {
    const settings = {
      products: [{ id: "engawa", name: "Engawa", gumroadProductId: "abc", goalId: null, pageUrl: "https://kitsunewisp.com/engawa", utmPrefix: "engawa" }],
      quotas: { elevenlabsCharsPerMonth: 20000, agentRunsPerMonth: 60, alertRatio: 0.8, salesAgentId: null },
    };
    expect((await request(createApp(agent).app).put("/api/companies/c1/sales/settings").send(settings)).status).toBe(403);
    const { app } = createApp(board("u1"));
    const saved = await request(app).put("/api/companies/c1/sales/settings").send(settings);
    expect(saved.status).toBe(200);
    expect(saved.body.products[0].gumroadProductId).toBe("abc");
    expect(saved.body.quotas.elevenlabs.limit).toBe(20000);
    expect(logActivity).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ action: "sales.settings_updated", companyId: "c1" }));
    expect((await request(app).put("/api/companies/c1/sales/settings").send({ ...settings, quotas: { ...settings.quotas, alertRatio: 3 } })).status).toBe(400);
  });

  it("refuse a mandate with a budget or a channel outside the first wave", async () => {
    const { app } = createApp(board("u1"));
    expect((await request(app).post("/api/companies/c1/sales/mandates").send({ ...mandateInput, budgetEur: 50 })).status).toBe(400);
    expect((await request(app).post("/api/companies/c1/sales/mandates").send({ ...mandateInput, channels: ["tiktok"] })).status).toBe(400);
  });

  it("activate a mandate only through its human decision card, then guard publications", async () => {
    const { app } = createApp(agent);
    const created = await request(app).post("/api/companies/c1/sales/mandates").send(mandateInput);
    expect(created.status).toBe(200);
    expect(created.body).toMatchObject({ status: "draft", budgetEur: 0, calibration: true });
    const mandateId = created.body.id as string;

    const publication = { mandateId, channel: "bluesky", contentId: "post-1", text: "Learn Japanese with stories" };
    const early = await request(app).post("/api/companies/c1/sales/publications").send(publication);
    expect(early.status).toBe(200);
    expect(early.body).toMatchObject({ published: false, code: "no_active_mandate" });

    const submitted = await request(app).post(`/api/companies/c1/sales/mandates/${mandateId}/submit`).send({ issueId: ISSUE });
    expect(submitted.status).toBe(200);
    expect(submitted.body.status).toBe("pending_validation");
    expect(submitted.body.validationInteractionId).toBe("card-2");

    cards.set("card-2", { status: "answered", outcome: "accepted" });
    const overview = await request(app).get("/api/companies/c1/sales");
    expect(overview.body.mandates[0].status).toBe("active");

    const outside = await request(app).post("/api/companies/c1/sales/publications").send({ ...publication, channel: "youtube" });
    expect(outside.body).toMatchObject({ published: false, code: "channel_not_allowed" });

    const calibrating = await request(app).post("/api/companies/c1/sales/publications").send(publication);
    // In calibration, the first content opens a verdict card instead of publishing.
    expect(calibrating.body).toMatchObject({ published: false, code: "calibration_verdict_required", interactionId: "card-3" });
    const stillPending = await request(app).post("/api/companies/c1/sales/publications").send(publication);
    expect(stillPending.body).toMatchObject({ published: false, code: "calibration_pending" });
    expect(fetches).toEqual([]);
    expect(logActivity).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ action: "sales.publication_refused", details: expect.objectContaining({ code: "calibration_pending" }) }),
    );
  });

  it("refuse a validation card on an issue of another company", async () => {
    const { app } = createApp(board("u1"));
    const created = await request(app).post("/api/companies/c1/sales/mandates").send(mandateInput);
    const response = await request(app)
      .post(`/api/companies/c1/sales/mandates/${created.body.id}/submit`)
      .send({ issueId: "5f0c1d6e-0000-4000-8000-0000000000ff" });
    expect(response.status).toBe(422);
    expect(response.body.error).toMatch(/Issue not found/);
  });

  it("refuse ElevenLabs characters beyond the monthly quota", async () => {
    const { app } = createApp(agent);
    expect((await request(app).post("/api/companies/c1/sales/quotas/elevenlabs").send({ characters: 25000 })).status).toBe(200);
    const refused = await request(app).post("/api/companies/c1/sales/quotas/elevenlabs").send({ characters: 6000 });
    expect(refused.status).toBe(409);
    expect(refused.body.error).toMatch(/30000/);
  });
});

describe("PluginStateStore", () => {
  it("keeps each company's state in a private file", async () => {
    const filename = storeFile();
    const store = new PluginStateStore(filename);
    await store.update("c1", () => ({ mandates: [] }));
    expect(statSync(filename).mode & 0o777).toBe(0o600);
    expect(await new PluginStateStore(filename).read("c1")).toEqual({ mandates: [] });
    expect(await store.read("c2")).toBeNull();
  });

  it("writes nothing when a change throws", async () => {
    const store = new PluginStateStore(storeFile());
    await store.update("c1", () => ({ n: 1 }));
    await expect(
      store.update("c1", () => {
        throw new Error("refused");
      }),
    ).rejects.toThrow("refused");
    expect(await store.read("c1")).toEqual({ n: 1 });
  });
});
