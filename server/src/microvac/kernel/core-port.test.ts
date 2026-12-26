import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Context } from "@deepseek-ai/cordis";
import express from "express";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const interaction = vi.hoisted(() => ({ getById: vi.fn(), create: vi.fn() }));
const addComment = vi.hoisted(() => vi.fn());
const secrets = vi.hoisted(() => ({ getByName: vi.fn(), resolveSecretValue: vi.fn() }));
const logActivity = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("../../services/activity-log.js", () => ({ logActivity, publishActivity: vi.fn() }));
vi.mock("../../services/issue-thread-interactions.js", () => ({ issueThreadInteractionService: () => interaction }));
vi.mock("../../services/issues.js", () => ({ issueService: () => ({ addComment }) }));
vi.mock("../../services/secrets.js", () => ({ secretService: () => secrets }));

import { errorHandler } from "../../middleware/index.js";
import { corePort, pluginIdOf, type CorePort, type CorePortHandle } from "./core-port.js";
import { pluginRoutes, type PluginRoute } from "./plugin-routes.js";
import { microvacPortsPlugin } from "./ports.js";

const fibers: { dispose(): Promise<unknown> }[] = [];
let directory: string;

beforeEach(() => {
  directory = mkdtempSync(path.join(tmpdir(), "microvac-core-port-"));
});

afterEach(async () => {
  for (const fiber of fibers.splice(0).reverse()) await fiber.dispose();
  rmSync(directory, { recursive: true, force: true });
  vi.clearAllMocks();
});

/** Runs a plugin that opens the core port, on a database where no issue exists. */
async function boot(name: string, routes: PluginRoute[] = []) {
  const root = new Context();
  fibers.push(await root.plugin(microvacPortsPlugin({ corePort: corePort(directory) })));
  const db = { select: () => ({ from: () => ({ where: async () => [] }) }) };
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.actor = { type: "agent", agentId: "a1", companyId: "c1", source: "agent_key" } as never;
    next();
  });
  app.use("/api", pluginRoutes(db as never));
  app.use(errorHandler);
  let port!: CorePort;
  const plugin = await root.plugin({
    name,
    inject: ["microvacPorts"],
    apply(ctx: Context) {
      const core = ctx.microvacPorts.open<CorePortHandle>("corePort");
      port = core.connect({ secrets: ["DEMO_TOKEN"] });
      ctx.effect(() => core.serve(routes), "demo/routes");
    },
  });
  fibers.push(plugin);
  return { app, port, plugin };
}

const route = (path: string, access: PluginRoute["access"], run: PluginRoute["run"]): PluginRoute => ({ method: "get", path, access, run });

describe("corePort", () => {
  it("takes the plugin's id from its name", () => {
    expect(pluginIdOf("@microvac/plugin-task-routing")).toBe("task-routing");
    expect(() => pluginIdOf("other")).toThrow(/refused "other"/);
    expect(() => pluginIdOf("@microvac/plugin-../x")).toThrow(/refused/);
  });

  it("keeps the state of each plugin in its own file", async () => {
    const { port } = await boot("@microvac/plugin-demo");
    await port.update("c1", () => ({ n: 1 }));
    expect(JSON.parse(readFileSync(path.join(directory, "microvac-demo.json"), "utf8"))).toEqual({ companies: { c1: { n: 1 } } });
  });

  it("refuses a secret the plugin does not declare", async () => {
    const { port } = await boot("@microvac/plugin-demo");
    secrets.getByName.mockResolvedValue({ id: "s1" });
    secrets.resolveSecretValue.mockResolvedValue("value");
    expect(await port.secret("c1", "DEMO_TOKEN")).toBe("value");
    await expect(port.secret("c1", "OTHER")).rejects.toThrow(/does not declare the secret "OTHER"/);
    await expect(port.hasSecret("c1", "OTHER")).rejects.toThrow(/does not declare/);
  });

  it("does not reach an issue or a card of another company", async () => {
    const { port } = await boot("@microvac/plugin-demo");
    interaction.getById.mockResolvedValue({ companyId: "c2", status: "pending", result: null });
    expect(await port.card("c1", "i1")).toBeNull();
    expect(await port.card("c2", "i1")).toEqual({ status: "pending", outcome: null });
    await expect(port.comment("c1", "issue-of-c2", "text", "why")).rejects.toMatchObject({ status: 404 });
    await expect(port.createConfirmation("c1", "issue-of-c2", {} as never)).rejects.toMatchObject({ status: 404 });
    expect(addComment).not.toHaveBeenCalled();
    expect(interaction.create).not.toHaveBeenCalled();
  });
});

describe("plugin routes", () => {
  it("answer only while the plugin runs", async () => {
    const { app, plugin } = await boot("@microvac/plugin-demo", [route("/", "company", async ({ companyId }) => ({ companyId }))]);
    expect((await request(app).get("/api/companies/c1/demo")).body).toEqual({ companyId: "c1" });
    await plugin.dispose();
    expect((await request(app).get("/api/companies/c1/demo")).status).toBe(404);
  });

  it("check the access before the plugin runs", async () => {
    const run = vi.fn(async () => ({}));
    const { app } = await boot("@microvac/plugin-demo", [route("/", "company", run), route("/admin", "board", run)]);
    expect((await request(app).get("/api/companies/c2/demo")).status).toBe(403);
    expect((await request(app).get("/api/companies/c1/demo/admin")).status).toBe(403);
    expect(run).not.toHaveBeenCalled();
  });

  it("log in the name of the caller, with the plugin's id", async () => {
    const { app } = await boot("@microvac/plugin-demo", [
      route("/", "company", async ({ log }) => {
        await log("read", { details: { a: 1 } });
        return {};
      }),
    ]);
    await request(app).get("/api/companies/c1/demo");
    expect(logActivity).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ action: "demo.read", actorType: "agent", agentId: "a1", companyId: "c1", entityId: "c1" }));
  });

  it("keep the status and the code of a plugin error", async () => {
    const { app } = await boot("@microvac/plugin-demo", [
      route("/", "company", async () => {
        throw Object.assign(new Error("quota reached"), { status: 409, code: "quota" });
      }),
    ]);
    const response = await request(app).get("/api/companies/c1/demo");
    expect(response.status).toBe(409);
    expect(response.body.error).toBe("quota reached");
  });
});
