import { Context } from "@deepseek-ai/cordis";
import { afterEach, describe, expect, it } from "vitest";
import { microvacPortsPlugin } from "./ports.js";

describe("microvacPorts", () => {
  const fibers: { dispose(): Promise<unknown> }[] = [];
  afterEach(async () => {
    for (const fiber of fibers.splice(0)) await fiber.dispose();
  });

  async function boot(events: string[]) {
    const root = new Context();
    fibers.push(
      await root.plugin(
        microvacPortsPlugin({
          demoPort: (owner) => {
            events.push("open");
            owner.effect(() => () => events.push("close"), "demo-port");
            return { ping: () => "pong" };
          },
        }),
      ),
    );
    return root;
  }

  it("declares a port without starting it", async () => {
    const events: string[] = [];
    await boot(events);
    expect(events).toEqual([]);
  });

  it("starts the port with the plugin that opens it and stops it with that plugin", async () => {
    const events: string[] = [];
    const root = await boot(events);
    let reply: string | null = null;
    const plugin = await root.plugin({
      name: "demo",
      inject: ["microvacPorts"],
      apply(ctx: Context) {
        reply = ctx.microvacPorts.open<{ ping(): string }>("demoPort").ping();
      },
    });
    expect(reply).toBe("pong");
    expect(events).toEqual(["open"]);
    await plugin.dispose();
    expect(events).toEqual(["open", "close"]);
  });

  it("refuses a port nobody declared", async () => {
    const root = await boot([]);
    expect(() => root.microvacPorts.open("missing")).toThrow('Microvac has no port named "missing"');
    expect(() => root.microvacPorts.open("toString")).toThrow('Microvac has no port named "toString"');
  });
});
