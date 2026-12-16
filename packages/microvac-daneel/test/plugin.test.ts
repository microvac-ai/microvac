import { describe, expect, it } from "vitest";
import * as plugin from "../src/index.js";

describe("plugin entry", () => {
  it("activates the daneelPort with defaults, and deactivates it on stop", () => {
    const activated: unknown[] = [];
    let deactivated = false;
    let stop: (() => void) | null = null;
    const ctx = {
      microvacPorts: {
        open(portName: string) {
          expect(portName).toBe("daneelPort");
          return {
            activate(config: unknown) {
              activated.push(config);
              return () => {
                deactivated = true;
              };
            },
          };
        },
      },
      effect(start: () => () => void) {
        stop = start();
      },
    };
    plugin.apply(ctx as never);
    expect(plugin.inject).toEqual(["microvacPorts"]);
    expect(activated).toEqual([{ codeChangeAssignee: "", defaultAdapterType: "hermes_local" }]);
    stop!();
    expect(deactivated).toBe(true);
  });

  it("forwards a configured codeChangeAssignee and defaultAdapterType", () => {
    const activated: unknown[] = [];
    const ctx = {
      microvacPorts: {
        open() {
          return {
            activate(config: unknown) {
              activated.push(config);
              return () => {};
            },
          };
        },
      },
      effect(start: () => () => void) {
        start();
      },
    };
    plugin.apply(ctx as never, { codeChangeAssignee: "MON-1", defaultAdapterType: "codex_local" });
    expect(activated).toEqual([{ codeChangeAssignee: "MON-1", defaultAdapterType: "codex_local" }]);
  });
});
