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
const notifyCompany = vi.hoisted(() => vi.fn(async () => 1));
vi.mock("../push/notifier.js", () => ({ activePushNotifier: () => ({ notifyCompany }) }));
vi.mock("../../services/activity-log.js", () => ({ logActivity, publishActivity: vi.fn() }));
vi.mock("../../services/issue-thread-interactions.js", () => ({ issueThreadInteractionService: () => interaction }));
vi.mock("../../services/issues.js", () => ({ issueService: () => ({ addComment }) }));
vi.mock("../../services/secrets.js", () => ({ secretService: () => secrets }));

import { errorHandler } from "../../middleware/index.js";
import { CompanyPlugins, COMPANY_PLUGINS_FILENAME, mountCompanyPlugins } from "./company-plugins.js";
import { corePort, pluginIdOf, type CorePort, type CorePortHandle, type TaskWake } from "./core-port.js";
import { HookRegistry } from "./hooks.js";
import { wakePromptSections } from "../wake-prompt.js";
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
const agent = { type: "agent", agentId: "a1", companyId: "c1", source: "agent_key" };
const board = { type: "board", userId: "u1", source: "local_implicit" };

async function boot(name: string, routes: PluginRoute[] = [], actor: () => object = () => agent) {
  const root = new Context();
  root.effect(() => mountCompanyPlugins(new CompanyPlugins(directory)), "test/company-plugins");
  fibers.push(root.fiber);
  fibers.push(await root.plugin(microvacPortsPlugin({ corePort: corePort(directory) })));
  const db = { select: () => ({ from: () => ({ where: async () => [] }) }) };
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.actor = actor() as never;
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
  it("adds a section to a task wake, except when the company switched the plugin off or the plugin fails", async () => {
    const root = new Context();
    fibers.push(root.fiber);
    const choices = new CompanyPlugins(directory);
    root.effect(() => mountCompanyPlugins(choices), "test/company-plugins");
    await root.plugin(HookRegistry);
    await root.plugin(microvacPortsPlugin({ corePort: corePort(directory) }));
    pluginRoutes({ execute: async () => [{ id: "root", origin_kind: "manual" }] } as never);
    const section = vi.fn(async ({ root: task }: TaskWake): Promise<string | null> => `${task.id} ${task.originKind}`);
    await root.plugin({
      name: "@microvac/plugin-demo",
      inject: ["hooks", "microvacPorts"],
      apply(ctx: Context) {
        const core = ctx.microvacPorts.open<CorePortHandle>("corePort");
        ctx.hooks.register("issue.wakePrompt.sections", core.taskWakeHandler(section));
      },
    });
    const wake = () => wakePromptSections({ companyId: "c1", issueId: "child", agentId: "a1" });
    expect(await wake()).toEqual(["root manual"]);
    section.mockRejectedValueOnce(new Error("broken"));
    expect(await wake()).toEqual([]);
    await choices.setEnabled("c1", "demo", false);
    expect(await wake()).toEqual([]);
  });

  it("sends a push that opens the page of the plugin, or the task it is about", async () => {
    const { port } = await boot("@microvac/plugin-demo");
    await port.notify("c1", "Title", "Body", "quota");
    expect(notifyCompany).toHaveBeenLastCalledWith("c1", { title: "Title", body: "Body", url: "/demo", tag: "microvac-demo-quota-c1" });
    pluginRoutes({ select: () => ({ from: () => ({ where: async () => [{ prefix: "ABC" }] }) }) } as never);
    await port.notify("c1", "Title", "Body", "emergency", "t1");
    expect(notifyCompany).toHaveBeenLastCalledWith("c1", { title: "Title", body: "Body", url: "/ABC/issues/t1", tag: "microvac-issue-t1" });
  });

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

describe("a plugin switched off for one company", () => {
  const hello = [route("/", "company", async ({ companyId }) => ({ companyId }))];

  it("stops for that company only, keeps its data, and comes back", async () => {
    const { app, port } = await boot("@microvac/plugin-demo", hello, () => board);
    await port.update("c1", () => ({ n: 1 }));
    const switched = await request(app).put("/api/companies/c1/microvac-plugins/demo").send({ enabled: false });
    expect(switched.body).toEqual([{ id: "demo", name: "@microvac/plugin-demo", displayName: expect.any(String), enabled: false, hasData: true }]);
    const refused = await request(app).get("/api/companies/c1/demo");
    expect(refused.status).toBe(404);
    expect(refused.body.error).toBe("This plugin is off for this company");
    expect((await request(app).get("/api/companies/c2/demo")).body).toEqual({ companyId: "c2" });
    expect(await port.read("c1")).toEqual({ n: 1 });
    expect(JSON.parse(readFileSync(path.join(directory, COMPANY_PLUGINS_FILENAME), "utf8"))).toEqual({ companies: { c1: { off: ["demo"] } } });
    await request(app).put("/api/companies/c1/microvac-plugins/demo").send({ enabled: true });
    expect((await request(app).get("/api/companies/c1/demo")).body).toEqual({ companyId: "c1" });
    expect(logActivity).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ action: "microvac.plugin.company_disabled", companyId: "c1", entityId: "demo" }));
  });

  it("lets a request in progress finish", async () => {
    let release!: () => void;
    let started!: () => void;
    const running = new Promise<void>((resolve) => (started = resolve));
    const gate = new Promise<void>((resolve) => (release = resolve));
    const { app } = await boot("@microvac/plugin-demo", [
      route("/", "company", async () => {
        started();
        await gate;
        return { done: true };
      }),
    ], () => board);
    const pending = request(app).get("/api/companies/c1/demo").then((response) => response);
    await running;
    await request(app).put("/api/companies/c1/microvac-plugins/demo").send({ enabled: false });
    // The request in progress could write the data again, so the deletion waits.
    expect((await request(app).delete("/api/companies/c1/microvac-plugins/demo/data")).status).toBe(409);
    release();
    expect((await pending).body).toEqual({ done: true });
    expect((await request(app).delete("/api/companies/c1/microvac-plugins/demo/data")).status).toBe(200);
  });

  it("is a choice of the board, for a plugin that runs", async () => {
    let actor: object = agent;
    const { app } = await boot("@microvac/plugin-demo", hello, () => actor);
    const put = (path: string, body: object) => request(app).put(`/api/companies/${path}`).send(body);
    expect((await put("c1/microvac-plugins/demo", { enabled: false })).status).toBe(403);
    expect((await request(app).get("/api/companies/c2/microvac-plugins")).status).toBe(403);
    expect((await request(app).get("/api/companies/c1/microvac-plugins")).body).toMatchObject([{ id: "demo", enabled: true }]);
    actor = board;
    expect((await put("c1/microvac-plugins/unknown", { enabled: false })).status).toBe(404);
    expect((await put("c1/microvac-plugins/demo", { enabled: "no" })).status).toBe(400);
  });

  it("deletes its data for that company only, once it is off", async () => {
    let actor: object = board;
    const { app, port } = await boot("@microvac/plugin-demo", hello, () => actor);
    const remove = () => request(app).delete("/api/companies/c1/microvac-plugins/demo/data");
    await port.update("c1", () => ({ n: 1 }));
    await port.update("c2", () => ({ n: 2 }));
    expect((await remove()).status).toBe(409);
    await request(app).put("/api/companies/c1/microvac-plugins/demo").send({ enabled: false });
    actor = agent;
    expect((await remove()).status).toBe(403);
    expect(await port.read("c1")).toEqual({ n: 1 });
    actor = board;
    expect((await remove()).body).toMatchObject([{ id: "demo", enabled: false, hasData: false }]);
    expect(await port.read("c1")).toBeNull();
    expect(JSON.parse(readFileSync(path.join(directory, "microvac-demo.json"), "utf8"))).toEqual({ companies: { c2: { n: 2 } } });
    expect(logActivity).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ action: "microvac.plugin.company_data_deleted", companyId: "c1", entityId: "demo" }));
  });
});
