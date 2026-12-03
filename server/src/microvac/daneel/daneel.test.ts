import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import express from "express";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { errorHandler } from "../../middleware/index.js";
import { ConfigGrants } from "../config/grants.js";
import type { ConfigService } from "../config/service.js";
import { createConfigStores, mountConfigStores } from "../config/stores.js";
import { activeDaneel, daneelPlugin, type ActiveDaneel } from "./plugin.js";
import { DaneelRegistry } from "./registry.js";
import { microvacDaneelRoutes } from "./routes.js";
import { CONFERENCE_ROOM_KEY, DaneelService, type AgentSummary, type DaneelAgents } from "./service.js";
import { DANEEL_SKILL } from "./skill.js";

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "microvac-daneel-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

function fakeAgents(initial: (AgentSummary & { companyId: string })[] = []) {
  const rows = [...initial];
  const hired: { companyId: string; adapterType: string; userId: string }[] = [];
  const recorded: string[] = [];
  const agents: DaneelAgents = {
    companyExists: async (companyId) => companyId === "c1" || companyId === "c2",
    byId: async (companyId, agentId) =>
      rows.find((row) => row.companyId === companyId && row.id === agentId && row.status !== "terminated") ?? null,
    byReference: async (companyId, reference) =>
      rows.find((row) => row.companyId === companyId && row.status !== "terminated" && (row.id === reference || row.name === reference)) ?? null,
    hire: async (companyId, input) => {
      hired.push({ companyId, ...input });
      const row = { id: `daneel-${companyId}`, name: "Daneel", status: "idle", companyId };
      rows.push(row);
      return row;
    },
    recordProvisioned: async (_companyId, agent) => {
      recorded.push(agent.id);
    },
  };
  return { agents, rows, hired, recorded };
}

function fakeConfig() {
  const set = vi.fn(async () => ({ status: "applied" }));
  return { config: { set } as unknown as ConfigService, set };
}

function plugin(codeChangeAssignee = ""): ActiveDaneel {
  return {
    registry: new DaneelRegistry(path.join(dir, "daneel.json")),
    config: { codeChangeAssignee, defaultAdapterType: "hermes_local" },
  };
}

describe("DaneelRegistry", () => {
  it("keeps one Daneel per company in a private file", async () => {
    const file = path.join(dir, "daneel.json");
    const registry = new DaneelRegistry(file, () => new Date("2026-12-03T00:00:00Z"));
    await registry.set("c1", "a1", "u1");
    await registry.set("c2", "b1", "u1");
    await registry.set("c1", "a2", "u2");
    expect(await registry.isDaneel({ agentId: "a2", companyId: "c1" })).toBe(true);
    expect(await registry.isDaneel({ agentId: "a1", companyId: "c1" })).toBe(false);
    expect(await registry.isDaneel({ agentId: "b1", companyId: "c1" })).toBe(false);
    expect((await stat(file)).mode & 0o777).toBe(0o600);
    const reread = new DaneelRegistry(file);
    expect(await reread.get("c1")).toEqual({ companyId: "c1", agentId: "a2", provisionedByUserId: "u2", at: "2026-12-03T00:00:00.000Z" });
    expect(await reread.clear("c1")).toBe(true);
    expect(await reread.clear("c1")).toBe(false);
    expect(JSON.parse(await readFile(file, "utf8")).agents).toHaveLength(1);
  });
});

describe("daneel plugin", () => {
  it("makes the company's Daneel an implicit holder of Configure Microvac while it runs", async () => {
    const stores = createConfigStores(dir);
    const unmount = mountConfigStores(stores);
    const effects: (() => void)[] = [];
    const ctx = { effect: (run: () => () => void) => effects.push(run()) };
    try {
      daneelPlugin(path.join(dir, "daneel.json")).apply(ctx as never, { codeChangeAssignee: "", defaultAdapterType: "hermes_local" });
      await activeDaneel()!.registry.set("c1", "a1", "u1");
      expect(await stores.grants.holds({ agentId: "a1", companyId: "c1" })).toBe(true);
      expect(await stores.grants.holds({ agentId: "a1", companyId: "c2" })).toBe(false);
      for (const dispose of effects) dispose();
      expect(activeDaneel()).toBeNull();
      expect(await stores.grants.holds({ agentId: "a1", companyId: "c1" })).toBe(false);
    } finally {
      unmount();
    }
  });

  it("does not let an agent claim the role through a grant file it does not own", async () => {
    const grants = new ConfigGrants(path.join(dir, "grants.json"));
    expect(await grants.holds({ agentId: "a1", companyId: "c1" })).toBe(false);
  });
});

describe("DaneelService", () => {
  it("reports a disabled plugin and no target", async () => {
    const { agents } = fakeAgents();
    const service = new DaneelService({ daneel: () => null, agents, config: () => fakeConfig().config, blockedTarget: () => null });
    expect(await service.status("c1")).toEqual({
      enabled: false,
      agent: null,
      codeChangeAssignee: null,
      reportToAgentId: null,
      reportToSource: null,
    });
    await expect(service.provision("c1", { type: "user", id: "u1" })).rejects.toMatchObject({ status: 409 });
  });

  it("provisions Daneel once, turns the Conference Room off and makes it the default report target", async () => {
    const { agents, hired, recorded } = fakeAgents([{ id: "dev", name: "Developer", status: "idle", companyId: "c1" }]);
    const { config, set } = fakeConfig();
    const active = plugin("Developer");
    const service = new DaneelService({ daneel: () => active, agents, config: () => config, blockedTarget: () => null });

    const first = await service.provision("c1", { type: "user", id: "u1" });
    expect(first.created).toBe(true);
    expect(hired).toEqual([{ companyId: "c1", adapterType: "hermes_local", userId: "u1" }]);
    expect(recorded).toEqual(["daneel-c1"]);
    expect(set).toHaveBeenCalledWith(CONFERENCE_ROOM_KEY, false, {
      actor: { type: "user", id: "u1" },
      origin: "direct",
      confirmed: true,
    });
    expect(first.status).toEqual({
      enabled: true,
      agent: { id: "daneel-c1", name: "Daneel", status: "idle", companyId: "c1" },
      codeChangeAssignee: { id: "dev", name: "Developer" },
      reportToAgentId: "daneel-c1",
      reportToSource: "daneel",
    });

    const second = await service.provision("c1", { type: "user", id: "u1" }, { adapterType: "claude_local" });
    expect(second.created).toBe(false);
    expect(hired).toHaveLength(1);
    await expect(service.provision("missing", { type: "user", id: "u1" })).rejects.toMatchObject({ status: 404 });
  });

  it("provisions again when the company's Daneel was terminated, with the chosen adapter", async () => {
    const { agents, rows, hired } = fakeAgents();
    const active = plugin();
    const service = new DaneelService({ daneel: () => active, agents, config: () => fakeConfig().config, blockedTarget: () => null });
    await service.provision("c1", { type: "user", id: "u1" });
    rows[0]!.status = "terminated";
    expect((await service.status("c1")).agent).toBeNull();
    rows.splice(0, 1);
    await service.provision("c1", { type: "user", id: "u1" }, { adapterType: "claude_local" });
    expect(hired.map((entry) => entry.adapterType)).toEqual(["hermes_local", "claude_local"]);
  });

  it("prefers the Blocked plugin's reportToAgentId setting over Daneel", async () => {
    const { agents } = fakeAgents();
    const active = plugin("nobody");
    const service = new DaneelService({ daneel: () => active, agents, config: () => fakeConfig().config, blockedTarget: () => "agent-x" });
    await service.provision("c1", { type: "user", id: "u1" });
    expect(await service.status("c1")).toMatchObject({ reportToAgentId: "agent-x", reportToSource: "setting", codeChangeAssignee: null });
  });
});

describe("daneel routes", () => {
  const admin = { type: "board", userId: "admin", source: "session", isInstanceAdmin: true, companyIds: ["c1"] };
  const member = { type: "board", userId: "member", source: "session", isInstanceAdmin: false, companyIds: ["c1"] };
  const otherAgent = { type: "agent", agentId: "a9", companyId: "c2", source: "agent_jwt" };

  function createApp(actor: unknown) {
    const { agents } = fakeAgents();
    const active = plugin();
    const service = new DaneelService({ daneel: () => active, agents, config: () => fakeConfig().config, blockedTarget: () => null });
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.actor = actor as never;
      next();
    });
    app.use("/api", microvacDaneelRoutes({} as never, { service, config: () => fakeConfig().config }));
    app.use(errorHandler);
    return app;
  }

  it("lets a human instance admin provision and the company read its setup", async () => {
    const app = createApp(admin);
    const created = await request(app).post("/api/microvac/daneel/companies/c1/provision").send({});
    expect(created.status).toBe(201);
    expect(created.body.agent.id).toBe("daneel-c1");
    const again = await request(app).post("/api/microvac/daneel/companies/c1/provision").send({});
    expect(again.status).toBe(200);
    const read = await request(app).get("/api/microvac/daneel/companies/c1");
    expect(read.status).toBe(200);
    expect(read.body.reportToAgentId).toBe("daneel-c1");
  });

  it("refuses provisioning to non-admins and agents, and company reads to other companies' agents", async () => {
    expect((await request(createApp(member)).post("/api/microvac/daneel/companies/c1/provision").send({})).status).toBe(403);
    expect((await request(createApp(otherAgent)).post("/api/microvac/daneel/companies/c2/provision").send({})).status).toBe(403);
    expect((await request(createApp(otherAgent)).get("/api/microvac/daneel/companies/c1")).status).toBe(403);
    expect((await request(createApp(admin)).post("/api/microvac/daneel/companies/c1/provision").send({ extra: 1 })).status).toBe(400);
  });
});

describe("Daneel skill", () => {
  it("names the config tools, the answers and the code change rule", () => {
    for (const text of [
      "/microvac/config/describe",
      "/microvac/config/set",
      "/microvac/config/undo",
      "secret_link",
      "pending",
      "config_delegation_refused",
      "codeChangeAssignee",
      "enableConferenceRoomChat",
    ]) {
      expect(DANEEL_SKILL).toContain(text);
    }
  });
});
