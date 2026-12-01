import { Context } from "@deepseek-ai/cordis";
import { afterEach, describe, expect, it } from "vitest";
import { applyHook, HookRegistry } from "./hooks.js";

declare module "./hooks.js" {
  interface HookPoints {
    "test/label": { value: string; context: { prefix: string } };
  }
}

describe("HookRegistry", () => {
  const fibers: { dispose(): Promise<unknown> }[] = [];
  afterEach(async () => {
    for (const fiber of fibers.splice(0)) await fiber.dispose();
  });

  async function boot() {
    const root = new Context();
    fibers.push(await root.plugin(HookRegistry));
    return root;
  }

  it("returns the value unchanged when no kernel is running", async () => {
    await expect(applyHook("test/label", "x", { prefix: ">" })).resolves.toBe("x");
  });

  it("applies handlers in registration order, then by priority", async () => {
    const root = await boot();
    root.hooks.register("test/label", (value) => `${value}-a`);
    root.hooks.register("test/label", (value, context) => `${context.prefix}${value}`, { priority: 10 });
    root.hooks.register("test/label", async (value) => `${value}-b`);
    await expect(root.hooks.apply("test/label", "x", { prefix: ">" })).resolves.toBe(">x-a-b");
    await expect(applyHook("test/label", "x", { prefix: ">" })).resolves.toBe(">x-a-b");
  });

  it("removes a handler with the plugin that registered it", async () => {
    const root = await boot();
    const fiber = await root.plugin({
      name: "suffix",
      inject: ["hooks"],
      apply(ctx: Context) {
        ctx.hooks.register("test/label", (value) => `${value}!`);
      },
    });
    await expect(root.hooks.apply("test/label", "x", { prefix: "" })).resolves.toBe("x!");
    await fiber.dispose();
    await expect(root.hooks.apply("test/label", "x", { prefix: "" })).resolves.toBe("x");
  });

  it("stops serving applyHook once the kernel is gone", async () => {
    const root = await boot();
    root.hooks.register("test/label", (value) => `${value}!`);
    for (const fiber of fibers.splice(0)) await fiber.dispose();
    await expect(applyHook("test/label", "x", { prefix: "" })).resolves.toBe("x");
  });
});
