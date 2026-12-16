import { describe, expect, it } from "vitest";
import * as plugin from "../src/index.js";

describe("@microvac/plugin-watch-plan host face (MON-1834 scaffold)", () => {
  it("declares its name and the microvacPorts injection", () => {
    expect(plugin.name).toBe("@microvac/plugin-watch-plan");
    expect(plugin.inject).toEqual(["microvacPorts"]);
  });

  it("serves the watch-plan port for as long as its effect runs", () => {
    let served = false;
    const stop = () => {
      served = false;
    };
    let dispose: (() => void) | undefined;
    const ctx = {
      microvacPorts: {
        open: () => ({
          serve: () => {
            served = true;
            return stop;
          },
        }),
      },
      effect: (start: () => () => void) => {
        dispose = start();
        return dispose;
      },
    };
    plugin.apply(ctx);
    expect(served).toBe(true);
    dispose?.();
    expect(served).toBe(false);
  });
});
