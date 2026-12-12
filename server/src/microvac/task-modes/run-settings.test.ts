import { Context } from "@deepseek-ai/cordis";
import { forgetTaskModeBasesForTests } from "@paperclipai/shared";
import { afterEach, describe, expect, it } from "vitest";
import { TaskModeRegistry } from "./registry.js";
import { modeAdapterConfig, taskModeRunSettings, withTaskModeRunSettings } from "./run-settings.js";

const opus = { model: "claude-opus-5-5", effort: "high", provider: "anthropic" };
const opusConfig = { model: "claude-opus-5-5", reasoningEffort: "high", provider: "anthropic" };

describe("task mode run settings", () => {
  const fibers: { dispose(): Promise<unknown> }[] = [];

  async function start() {
    const root = new Context();
    fibers.push(await root.plugin(TaskModeRegistry));
    fibers.push(await root.plugin({
      name: "test/wayfinder",
      inject: ["taskModes"],
      apply(ctx: Context) {
        ctx.taskModes.register({
          id: "wayfinder.grilling", label: "Grilling", baseMode: "ask",
          hooks: { runSettings: ({ companyId }) => (companyId === "c-off" ? null : opus) },
        });
        ctx.taskModes.register({ id: "wayfinder.delivery", label: "Delivery", baseMode: "standard" });
        ctx.taskModes.register({
          id: "wayfinder.broken", label: "Broken", baseMode: "standard",
          hooks: { runSettings: () => { throw new Error("boom"); } },
        });
      },
    }));
  }

  afterEach(async () => {
    for (const fiber of fibers.splice(0).reverse()) await fiber.dispose();
    forgetTaskModeBasesForTests();
  });

  it("puts the mode's run settings on a task without any, as task routing writes them", async () => {
    await start();
    expect(withTaskModeRunSettings("c1", "wayfinder.grilling", null)).toEqual({ adapterConfig: opusConfig });
    expect(withTaskModeRunSettings("c1", "wayfinder.grilling", { useProjectWorkspace: true, adapterConfig: { timeoutSec: 60 } }))
      .toEqual({ useProjectWorkspace: true, adapterConfig: { timeoutSec: 60, ...opusConfig } });
  });

  it("writes the run settings keys task routing writes", async () => {
    // The plugin's JS source has no declarations for the server's typecheck: a variable specifier skips them.
    const routing = new URL("../../../../packages/microvac-task-routing/src/routing.js", import.meta.url).href;
    const { adapterConfigFor } = (await import(routing)) as { adapterConfigFor: (entry: unknown) => Record<string, unknown> };
    expect(modeAdapterConfig(opus)).toEqual(adapterConfigFor(opus));
    expect(modeAdapterConfig({ model: "gpt-5.5" })).toEqual(adapterConfigFor({ model: "gpt-5.5", effort: null, provider: null } as never));
  });

  it("never replaces run settings already on the task", async () => {
    await start();
    expect(withTaskModeRunSettings("c1", "wayfinder.grilling", { adapterConfig: { model: "claude-sonnet-5" } })).toBeUndefined();
    expect(withTaskModeRunSettings("c1", "wayfinder.grilling", { adapterConfig: { reasoningEffort: "low" } })).toBeUndefined();
  });

  it("leaves the task alone for a mode without run settings, a core mode, a company turned off or a failing hook", async () => {
    await start();
    expect(withTaskModeRunSettings("c1", "wayfinder.delivery", null)).toBeUndefined();
    expect(withTaskModeRunSettings("c1", "planning", null)).toBeUndefined();
    expect(withTaskModeRunSettings("c1", null, null)).toBeUndefined();
    expect(withTaskModeRunSettings("c-off", "wayfinder.grilling", null)).toBeUndefined();
    expect(taskModeRunSettings("c1", "wayfinder.broken")).toBeNull();
  });

  it("does nothing once the plugin is gone", async () => {
    await start();
    for (const fiber of fibers.splice(0).reverse()) await fiber.dispose();
    expect(withTaskModeRunSettings("c1", "wayfinder.grilling", null)).toBeUndefined();
  });
});
