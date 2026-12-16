import { describe, expect, it } from "vitest";
import { SalesDesk } from "../src/desk.js";
import * as plugin from "../src/index.js";

describe("host face", () => {
  it("names the plugin and injects the server's sales port", () => {
    expect(plugin.name).toBe("@microvac/plugin-sales");
    expect(plugin.inject).toEqual(["microvacPorts"]);
  });

  it("serves a desk over the port while it runs", () => {
    const events: string[] = [];
    let served: unknown = null;
    let stop: (() => void) | null = null;
    const port = {} as never;
    plugin.apply({
      microvacPorts: {
        open: () => ({
          port,
          serve: (desk: never) => {
            served = desk;
            events.push("serve");
            return () => events.push("stop");
          },
        }),
      },
      effect: (start) => {
        stop = start();
        return stop;
      },
    });
    expect(served).toBeInstanceOf(SalesDesk);
    expect((served as SalesDesk).port).toBe(port);
    stop!();
    expect(events).toEqual(["serve", "stop"]);
  });
});
