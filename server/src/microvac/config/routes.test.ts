import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import express from "express";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { InstanceSettings } from "@paperclipai/shared";
import { errorHandler } from "../../middleware/index.js";
import { isPrivateMicrovacPluginConfigHttpRequest } from "../../middleware/http-log-policy.js";
import { journaledInstanceWrite } from "./hooks.js";
import { ConfigJournal } from "./journal.js";
import { microvacConfigRoutes } from "./routes.js";
import { ConfigService } from "./service.js";
import type { RunSource } from "./card.js";
import { ConfirmationDesk } from "./confirmations.js";
import { ConfigGrants } from "./grants.js";
import { ConfigPolicyStore } from "./policy.js";

const admin = { type: "board", userId: "admin", source: "session", isInstanceAdmin: true };
const member = { type: "board", userId: "member", source: "session", isInstanceAdmin: false };
const agent = { type: "agent", agentId: "a1", companyId: "c1", runId: "run-1", source: "agent_jwt" };

let dir: string;
let journal: ConfigJournal;
let policy: ConfigPolicyStore;
beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "microvac-config-routes-"));
  journal = new ConfigJournal(path.join(dir, "journal.json"));
  policy = new ConfigPolicyStore(path.join(dir, "policy.json"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

function createApp(actor: unknown, options: { grants?: ConfigGrants; runs?: RunSource; desk?: ConfirmationDesk } = {}) {
  const state = { general: {} as Record<string, unknown>, experimental: { enableAgentChat: false } as Record<string, unknown> };
  const service = new ConfigService({
    instance: {
      get: async (section) => ({ ...state[section] }),
      update: async (section, patch) => {
        Object.assign(state[section], patch);
        return { ...state[section] };
      },
    },
    plugins: () => null,
    journal: () => journal,
    policy: () => policy,
    confirmations: () => options.desk ?? null,
  });
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.actor = actor as never;
    next();
  });
  app.use(
    "/api",
    microvacConfigRoutes({} as never, {
      service,
      grants: () => options.grants ?? null,
      runs: options.runs ?? { run: async () => null, isInstanceAdmin: async () => false },
    }),
  );
  app.use(errorHandler);
  return { app, state };
}

describe("microvac config routes", () => {
  it("describes, reads, sets, lists and undoes for an instance admin", async () => {
    const { app, state } = createApp(admin);
    const described = await request(app).get("/api/microvac/config/describe?q=agent%20chat");
    expect(described.status).toBe(200);
    expect(described.body.keys.map((key: { key: string }) => key.key)).toContain("instance.experimental.enableAgentChat");

    const set = await request(app).post("/api/microvac/config/set").send({ key: "instance.experimental.enableAgentChat", value: true });
    expect(set.status).toBe(200);
    expect(set.body.changes[0]).toMatchObject({ number: 1, before: false, after: true, actor: { type: "user", id: "admin" } });
    expect(state.experimental.enableAgentChat).toBe(true);

    const read = await request(app).post("/api/microvac/config/read").send({ keys: ["instance.experimental.enableAgentChat"] });
    expect(read.body.values).toEqual({ "instance.experimental.enableAgentChat": true });

    const undone = await request(app).post("/api/microvac/config/undo").send({ change: 1 });
    expect(undone.status).toBe(200);
    expect(state.experimental.enableAgentChat).toBe(false);

    const listed = await request(app).get("/api/microvac/config/journal");
    expect(listed.body.map((change: { number: number }) => change.number)).toEqual([2, 1]);
  });

  it("answers 404 for an unknown key or change", async () => {
    const { app } = createApp(admin);
    expect((await request(app).post("/api/microvac/config/set").send({ key: "nope", value: 1 })).status).toBe(404);
    expect((await request(app).post("/api/microvac/config/undo").send({ change: 9 })).status).toBe(404);
  });

  it("lets an agent holding Configure Microvac use the tools, with the origin of its run", async () => {
    const grants = new ConfigGrants(path.join(dir, "grants.json"));
    await grants.set({ agentId: "a1", companyId: "c1" }, true, "admin");
    const desk = new ConfirmationDesk(path.join(dir, "confirmations.json"), () => ({
      ask: async () => ({ companyId: "c1", issueId: "i1", interactionId: "card-1" }),
      answer: async () => ({ status: "pending" }),
    }));
    const woken = { type: "user", id: "admin" };
    const runs: RunSource = {
      run: async () => ({ companyId: "c1", issueId: "i1", wokenBy: woken }),
      isInstanceAdmin: async (userId) => userId === "admin",
    };
    const { app, state } = createApp(agent, { grants, runs, desk });
    expect((await request(app).get("/api/microvac/config/describe")).status).toBe(200);

    const direct = await request(app).post("/api/microvac/config/set").send({ key: "instance.experimental.enableAgentChat", value: true });
    expect(direct.body).toMatchObject({ status: "applied", changes: [{ origin: "direct", actor: { type: "agent", runId: "run-1" } }] });

    woken.type = "agent";
    const delegated = await request(app).post("/api/microvac/config/set").send({ key: "instance.experimental.enableAgentChat", value: false });
    expect(delegated.body).toMatchObject({ status: "pending", confirmation: { reason: "delegated" } });
    expect(state.experimental.enableAgentChat).toBe(true);
    const listed = await request(app).get("/api/microvac/config/confirmations?status=pending");
    expect(listed.body).toHaveLength(1);
  });

  it("refuses an agent without the grant, and grants only to a human admin", async () => {
    const grants = new ConfigGrants(path.join(dir, "grants.json"));
    const { app } = createApp(agent, { grants });
    const refused = await request(app).get("/api/microvac/config/describe");
    expect(refused.status).toBe(403);
    expect(refused.body.details?.code ?? refused.body.code).toBe("config_permission_missing");
    expect((await request(app).put("/api/microvac/config/grants/a1").send({ granted: true })).status).toBe(403);
    expect(await grants.holds({ agentId: "a1", companyId: "c1" })).toBe(false);
  });

  it("refuses everyone but an instance admin", async () => {
    for (const actor of [member, agent, { type: "none" }]) {
      const { app, state } = createApp(actor);
      expect((await request(app).get("/api/microvac/config/describe")).status).toBeGreaterThanOrEqual(401);
      const set = await request(app).post("/api/microvac/config/set").send({ key: "instance.experimental.enableAgentChat", value: true });
      expect(set.status).toBeGreaterThanOrEqual(401);
      expect(state.experimental.enableAgentChat).toBe(false);
    }
  });
});

describe("journaled upstream instance writes", () => {
  it("journals the keys a settings-page save changed", async () => {
    let experimental: Record<string, unknown> = { enableAgentChat: false, enableBuiltInAgents: true };
    const write = journaledInstanceWrite(
      () => journal,
      "experimental",
      async (patch: Record<string, unknown>) => {
        experimental = { ...experimental, ...patch };
        return { experimental } as unknown as InstanceSettings;
      },
      {
        actor: { actorType: "user", actorId: "admin", agentId: null, runId: null, actorSource: "session" } as never,
        current: async () => ({ ...experimental }),
      },
    );
    await write({ enableAgentChat: true, enableBuiltInAgents: true });
    const changes = await journal.list();
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({ key: "instance.experimental.enableAgentChat", before: false, after: true });
  });
});

describe("http logging of the config routes", () => {
  it("keeps their bodies private", () => {
    expect(isPrivateMicrovacPluginConfigHttpRequest("/api/microvac/config/set")).toBe(true);
    expect(isPrivateMicrovacPluginConfigHttpRequest("/api/microvac/config/journal?limit=5")).toBe(true);
    expect(isPrivateMicrovacPluginConfigHttpRequest("/api/microvac/configuration")).toBe(false);
  });
});
