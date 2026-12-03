// @vitest-environment node
import { Context } from "@deepseek-ai/cordis";
import { afterEach, describe, expect, it } from "vitest";
import { applyHook, BrowserHooks } from "./hooks";

declare module "./hooks" {
  interface HookPoints {
    "test/label": { value: string; context: { prefix: string } };
  }
}

describe("BrowserHooks", () => {
  const fibers: { dispose(): Promise<unknown> }[] = [];
  afterEach(async () => {
    for (const fiber of fibers.splice(0)) await fiber.dispose();
  });

  async function boot() {
    const root = new Context();
    fibers.push(await root.plugin(BrowserHooks));
    return root;
  }

  it("returns the value unchanged when no kernel is running", () => {
    expect(applyHook("test/label", "x", { prefix: ">" })).toBe("x");
  });

  it("applies handlers synchronously, by priority then registration order", async () => {
    const root = await boot();
    root.hooks.register("test/label", (value) => `${value}-a`);
    root.hooks.register("test/label", (value, context) => `${context.prefix}${value}`, { priority: 10 });
    root.hooks.register("test/label", (value) => `${value}-b`);
    expect(root.hooks.apply("test/label", "x", { prefix: ">" })).toBe(">x-a-b");
    expect(applyHook("test/label", "x", { prefix: ">" })).toBe(">x-a-b");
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
    expect(applyHook("test/label", "x", { prefix: "" })).toBe("x!");
    await fiber.dispose();
    expect(applyHook("test/label", "x", { prefix: "" })).toBe("x");
  });

  it("keeps the value when a handler throws, and reports the failure", async () => {
    const root = await boot();
    const errors: unknown[] = [];
    const original = console.error;
    console.error = (...args: unknown[]) => void errors.push(args);
    try {
      root.hooks.register("test/label", () => {
        throw new Error("broken plugin");
      });
      root.hooks.register("test/label", (value) => `${value}-b`);
      expect(applyHook("test/label", "x", { prefix: "" })).toBe("x-b");
    } finally {
      console.error = original;
    }
    expect(errors).toHaveLength(1);
  });

  it("stops applying once the kernel is disposed", async () => {
    const root = await boot();
    root.hooks.register("test/label", (value) => `${value}!`);
    await fibers.pop()!.dispose();
    expect(applyHook("test/label", "x", { prefix: "" })).toBe("x");
  });
});
