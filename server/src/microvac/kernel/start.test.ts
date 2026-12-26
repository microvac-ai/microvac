import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import express from "express";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import type { Context } from "@deepseek-ai/cordis";
import { findServerAdapter } from "../../adapters/index.js";
import { applyHook } from "./hooks.js";
import "../plugin-cards/validation.js";
import { listBlockReasonIds } from "../block-reasons/registry.js";
import { activePluginSettings } from "../settings/plugin-settings.js";
import type { LegacyServerDeps, ShutdownSignal } from "./legacy-paperclip.js";
import { pluginRoutes } from "./plugin-routes.js";
import { BUILTIN_CLIENT_PLUGINS, startMicrovacServer, type MicrovacServerOptions } from "./start.js";
import { clientGraphForActor, injectKernelHtml, shellPeer, subscribeClientGraphChanges, webCarrierFetch } from "./web-carrier.js";

declare module "./hooks.js" {
  interface HookPoints {
    "test/kernel": { value: number; context: Record<string, never> };
  }
}

type FakeServer = { id: string; shutdown: Mock<(signal?: ShutdownSignal) => Promise<void>> };

describe("startMicrovacServer", () => {
  let dir: string;
  let configPath: string;
  let workerManager: { stopAll: Mock<() => Promise<void>> };
  let legacy: FakeServer;
  let options: MicrovacServerOptions<FakeServer> & {
    startLegacyServer: Mock<(deps: LegacyServerDeps) => Promise<FakeServer>>;
  };

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "microvac-kernel-"));
    configPath = path.join(dir, "microvac.yml");
    workerManager = { stopAll: vi.fn(async () => {}) };
    legacy = { id: "legacy", shutdown: vi.fn(async (_signal?: ShutdownSignal) => {}) };
    options = {
      configPath,
      createPluginWorkerManager: () => workerManager as never,
      startLegacyServer: vi.fn(async (_deps: LegacyServerDeps) => legacy),
    };
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("writes a microvac.yml with the default plugins and starts the legacy server with the isolated plugin host", async () => {
    const started = await startMicrovacServer(options);
    expect(started.id).toBe("legacy");
    expect(options.startLegacyServer).toHaveBeenCalledWith({ pluginWorkerManager: workerManager });
    expect(readFileSync(configPath, "utf8")).toMatch(/name: ['"]@microvac\/plugin-issue-defaults['"]/);
    expect(readFileSync(configPath, "utf8")).toMatch(/name: ['"]@microvac\/plugin-bottom-bar['"]/);
    expect(readFileSync(configPath, "utf8")).toMatch(/name: ['"]?cordis:microvac\/push-notifications['"]?/);
    expect(readFileSync(configPath, "utf8")).toMatch(/name: ['"]@microvac\/plugin-daneel['"]/);
    expect(readFileSync(configPath, "utf8")).toMatch(/name: ['"]@microvac\/plugin-task-routing['"]/);
    expect(readFileSync(configPath, "utf8")).toMatch(/name: ['"]@microvac\/plugin-home-overview['"]/);
    expect(readFileSync(configPath, "utf8")).toMatch(/name: ['"]@microvac\/plugin-secret-requests['"]/);
    expect(activePluginSettings()!.list().map((plugin) => [plugin.id, plugin.state])).toEqual([
      ["issue-defaults", "running"],
      ["bottom-bar", "running"],
      ["decisions-native", "running"],
      ["blocked", "running"],
      ["openui-cards", "running"],
      ["push-notifications", "running"],
      ["daneel", "running"],
      ["task-routing", "running"],
      ["probe-monitors", "running"],
      ["pr-ci-monitor", "stopped"],
      ["secret-requests", "running"],
      ["home-overview", "running"],
    ]);
    const card = (body: string) =>
      applyHook(
        "interaction.pluginCard.validate",
        { status: "unhandled" },
        { companyId: "c", issueId: "i", title: "t", phase: "create", payload: { plugin: "openui-cards", type: "openui", body } },
      );
    expect(await card('root = Card([Actions([Button("go", "Go")])])')).toEqual({ status: "valid", actions: ["go"] });
    expect(await card("root = Card([Foo()])")).toMatchObject({ status: "invalid" });
    await started.shutdown("SIGTERM");
  });

  it("syncs the issue-defaults policy from microvac.yml to signed-in users' pages only", async () => {
    writeFileSync(
      configPath,
      ["- id: issue-defaults", "  name: \"@microvac/plugin-issue-defaults\"", "  config:", "    policy: last-used", ""].join("\n"),
    );
    const shell = "<html><head></head><body></body></html>";
    const started = await startMicrovacServer(options);
    const policyIn = (html: string) => /"policy":"([a-z-]+)"/.exec(html)?.[1];
    const ownerPage = injectKernelHtml(shell, shellPeer({ type: "board" }));
    expect(ownerPage).toContain("plugins/??@microvac/plugin-issue-defaults/client.js");
    expect(policyIn(ownerPage)).toBe("last-used");
    expect(policyIn(injectKernelHtml(shell, shellPeer({ type: "none" })))).toBe("unassigned");
    const ownerGraph = clientGraphForActor({ type: "board" });
    expect(JSON.stringify(ownerGraph)).toContain('"policy":"last-used"');
    expect(JSON.stringify(clientGraphForActor({ type: "none" }))).toContain('"policy":"unassigned"');
    expect(ownerGraph).not.toBe(clientGraphForActor({ type: "board" }));
    await activePluginSettings()!.update("issue-defaults", { policy: "unassigned" });
    expect(JSON.stringify(clientGraphForActor({ type: "board" }))).toContain('"policy":"unassigned"');
    await started.shutdown("SIGTERM");
    expect(clientGraphForActor({ type: "board" })).toBeUndefined();
  });

  it("notifies without data after a client graph config change and stops on unsubscribe", async () => {
    writeFileSync(configPath, ["- id: issue-defaults", "  name: \"@microvac/plugin-issue-defaults\"", "  config:", "    policy: last-used", ""].join("\n"));
    const started = await startMicrovacServer(options);
    const received = vi.fn();
    const unsubscribe = subscribeClientGraphChanges(received);
    expect(unsubscribe).toBeTypeOf("function");
    await activePluginSettings()!.update("issue-defaults", { policy: "unassigned" });
    expect(received).toHaveBeenCalled();
    expect(received.mock.calls.every((args) => args.length === 0)).toBe(true);
    expect(JSON.stringify(clientGraphForActor({ type: "board" }))).toContain('"policy":"unassigned"');
    unsubscribe!();
    received.mockClear();
    await activePluginSettings()!.update("issue-defaults", { policy: "last-used" });
    expect(received).not.toHaveBeenCalled();
    await started.shutdown();
    expect(subscribeClientGraphChanges(received)).toBeUndefined();
  });

  it("notifies after an external config file edit has updated the client graph", async () => {
    const config = (policy: string) => ["- id: issue-defaults", "  name: \"@microvac/plugin-issue-defaults\"", "  config:", `    policy: ${policy}`, ""].join("\n");
    writeFileSync(configPath, config("last-used"));
    const started = await startMicrovacServer(options);
    const graphs: unknown[] = [];
    const unsubscribe = subscribeClientGraphChanges(() => graphs.push(clientGraphForActor({ type: "board" })));
    expect(unsubscribe).toBeTypeOf("function");
    writeFileSync(configPath, config("unassigned"));
    await vi.waitFor(() => expect(JSON.stringify(graphs)).toContain('"policy":"unassigned"'));
    unsubscribe!();
    await started.shutdown();
  });

  it("serves the bottom-bar client face with the instance layout", async () => {
    writeFileSync(
      configPath,
      ["- id: bottom-bar", "  name: \"@microvac/plugin-bottom-bar\"", "  config:", "    entries: home, decisions", ""].join("\n"),
    );
    const started = await startMicrovacServer(options);
    const page = injectKernelHtml("<html><head></head><body></body></html>", shellPeer({ type: "board" }));
    expect(page).toContain("plugins/??@microvac/plugin-bottom-bar/client.js");
    expect(/"entries":"([^"]+)"/.exec(page)?.[1]).toBe("home, decisions");
    await started.shutdown("SIGTERM");
  });

  it("loads the Hermes adapter package as a Cordis plugin before the legacy server starts", async () => {
    expect(findServerAdapter("hermes_local")).toBeNull();
    let duringStart: unknown;
    options.startLegacyServer.mockImplementation(async () => {
      duringStart = findServerAdapter("hermes_local");
      return legacy;
    });
    const started = await startMicrovacServer(options);
    expect(duringStart).toMatchObject({ type: "hermes_local", runtimeToolDelivery: "environment" });
    expect(findServerAdapter("hermes_gateway")?.runtimeToolDelivery).toBe("invocation_context");
    await started.shutdown("SIGTERM");
    expect(findServerAdapter("hermes_local")).toBeNull();
  });

  it("serves the routes of a plugin that uses the core port, until it is switched off", async () => {
    writeFileSync(configPath, ["- id: sales", "  name: \"@microvac/plugin-sales\"", ""].join("\n"));
    writeFileSync(path.join(dir, "microvac-sales.json"), JSON.stringify({ companies: { c1: { products: [] } } }));
    const app = express();
    app.use((req, _res, next) => {
      req.actor = { type: "agent", agentId: "a1", companyId: "c1", source: "agent_key" } as never;
      next();
    });
    // The vault is empty: the page reads the state file and shows no secret.
    const query = { from: () => query, where: () => query, limit: () => query, then: (done: (rows: unknown[]) => unknown) => Promise.resolve([]).then(done) };
    app.use("/api", pluginRoutes({ select: () => query } as never));
    const started = await startMicrovacServer(options);
    const page = await request(app).get("/api/companies/c1/sales");
    expect(page.status).toBe(200);
    expect(page.body).toMatchObject({ products: [], sales: { state: "unconfigured" } });
    await activePluginSettings()!.setDisabled("sales", true);
    expect((await request(app).get("/api/companies/c1/sales")).status).toBe(404);
    await activePluginSettings()!.setDisabled("sales", false);
    expect((await request(app).get("/api/companies/c1/sales")).body).toMatchObject({ products: [] });
    await started.shutdown("SIGTERM");
  });

  it("shuts the legacy server down before the isolated plugin host", async () => {
    const order: string[] = [];
    legacy.shutdown.mockImplementation(async () => void order.push("legacy"));
    workerManager.stopAll.mockImplementation(async () => void order.push("workers"));
    const started = await startMicrovacServer(options);
    await started.shutdown("SIGINT");
    expect(legacy.shutdown).toHaveBeenCalledWith("SIGINT");
    expect(order).toEqual(["legacy", "workers"]);
  });

  it("registers the default block reasons while the kernel runs", async () => {
    expect(listBlockReasonIds()).toBeNull();
    const started = await startMicrovacServer(options);
    expect(listBlockReasonIds()).toEqual([
      "vault_sealed",
      "awaiting_human_answer",
      "agent_failed",
      "blocked_by_child",
      "blocked_by_paused_project",
    ]);
    await started.shutdown("SIGTERM");
    expect(listBlockReasonIds()).toBeNull();
  });

  it("serves hook points while the kernel runs", async () => {
    const started = await startMicrovacServer({
      ...options,
      builtins: {
        "test/double": {
          name: "double",
          inject: ["hooks"],
          apply(ctx: Context) {
            ctx.hooks.register("test/kernel", (value) => value * 2);
          },
        },
      },
    });
    expect(await applyHook("test/kernel", 1, {})).toBe(1);
    await started.shutdown("SIGTERM");

    writeFileSync(
      configPath,
      ["- id: double", "  name: cordis:test/double", ""].join("\n"),
    );
    const again = await startMicrovacServer({
      ...options,
      builtins: {
        "test/double": {
          name: "double",
          inject: ["hooks"],
          apply(ctx: Context) {
            ctx.hooks.register("test/kernel", (value) => value * 2);
          },
        },
      },
    });
    expect(await applyHook("test/kernel", 3, {})).toBe(6);
    await again.shutdown("SIGTERM");
    expect(await applyHook("test/kernel", 3, {})).toBe(3);
  });

  it("serves the built-in client plugins under /plugins and boots them from the HTML shell", async () => {
    const shell = "<html><head></head><body><div id=\"root\"></div></body></html>";
    const started = await startMicrovacServer(options);
    const html = injectKernelHtml(shell);
    expect(html).toContain("__ModuleLoader__");
    expect(html).toContain("__DSH_BOOT__");
    for (const id of BUILTIN_CLIENT_PLUGINS) expect(html).toContain(id);
    const bootstrap = /<script src="([^"]+)"><\/script>/.exec(html)?.[1];
    expect(bootstrap).toMatch(/^\/plugins\/\?\?/);
    const response = await webCarrierFetch(new Request(`http://host${bootstrap!.replaceAll("&amp;", "&")}`));
    expect(response?.status).toBe(200);
    expect(response?.headers.get("content-type")).toContain("javascript");
    await started.shutdown("SIGTERM");
    expect(injectKernelHtml(shell)).toBe(shell);
  });

  it("rejects with the legacy startup error and stops the kernel", async () => {
    options.startLegacyServer = vi.fn(async (_deps: LegacyServerDeps): Promise<FakeServer> => {
      throw new Error("database unavailable");
    });
    await expect(startMicrovacServer(options)).rejects.toThrow("database unavailable");
    expect(workerManager.stopAll).toHaveBeenCalled();
  });

  it("starts the legacy server before microvac.yml has loaded", async () => {
    let calls = 0;
    const starting = startMicrovacServer({
      ...options,
      startLegacyServer: async () => {
        calls += 1;
        return legacy;
      },
    });
    for (let tick = 0; tick < 5 && calls === 0; tick += 1) await Promise.resolve();
    expect(calls).toBe(1);
    await (await starting).shutdown("SIGTERM");
  });

  it("rejects an invalid microvac.yml after stopping the legacy server", async () => {
    writeFileSync(configPath, "id: not-a-list\n");
    await expect(startMicrovacServer(options)).rejects.toThrow();
    expect(legacy.shutdown).toHaveBeenCalled();
    expect(workerManager.stopAll).toHaveBeenCalled();
  });
});
