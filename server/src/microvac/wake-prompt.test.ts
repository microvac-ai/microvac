import { Context } from "@deepseek-ai/cordis";
import { afterEach, describe, expect, it } from "vitest";
import { HookRegistry } from "./kernel/hooks.js";
import { wakePromptSections } from "./wake-prompt.js";

describe("wake prompt sections", () => {
  const fibers: { dispose(): Promise<unknown> }[] = [];
  afterEach(async () => {
    for (const fiber of fibers.splice(0)) await fiber.dispose();
  });

  const context = { companyId: "c1", issueId: "t1", agentId: "kael" };

  it("collects the sections plugins add", async () => {
    const root = new Context();
    fibers.push(await root.plugin(HookRegistry));
    root.hooks.register("issue.wakePrompt.sections", (value, ctx) => (ctx.agentId === "kael" ? [...value, "## Routing", " "] : value));
    expect(await wakePromptSections(context)).toEqual(["## Routing"]);
    expect(await wakePromptSections({ ...context, agentId: "noa" })).toEqual([]);
  });

  it("adds nothing without a plugin or when one fails", async () => {
    expect(await wakePromptSections(context)).toEqual([]);
    const root = new Context();
    fibers.push(await root.plugin(HookRegistry));
    root.hooks.register("issue.wakePrompt.sections", () => {
      throw new Error("boom");
    });
    expect(await wakePromptSections(context)).toEqual([]);
  });
});
