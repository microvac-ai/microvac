import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildClientPlugin } from "../../../scripts/microvac/build-client-plugin.mjs";
import { apply, inject, name, TASK_DETAIL_VIEW_SLOT } from "../src/client.js";

const packageDir = new URL("..", import.meta.url).pathname;

describe("watch-plan-checklist client plugin", () => {
  it("is the build of src/client.tsx (run `pnpm --filter @microvac/plugin-watch-plan build:client`)", async () => {
    const built = readFileSync(new URL("../lib/client.js", import.meta.url), "utf8");
    const { code } = await buildClientPlugin({ packageDir, write: false });
    expect(built).toBe(code);
  });

  it("declares its Cordis identity and injected services", () => {
    expect(name).toBe("@microvac/plugin-watch-plan");
    expect(inject).toEqual(["slots"]);
  });

  it("registers and disposes the checklist, then restores it for existing plans", () => {
    let occupant: typeof import("../src/client.js").WatchPlanChecklistOccupant | undefined;
    let dispose: (() => void) | undefined;
    const ctx = {
      slots: {
        register(_options: { name: string; id: string }, component: typeof import("../src/client.js").WatchPlanChecklistOccupant) {
          occupant = component;
          return () => { occupant = undefined; };
        },
      },
      effect(start: () => () => void) { dispose = start(); },
    };
    apply(ctx);
    expect(occupant).toBeDefined();
    dispose?.();
    expect(occupant).toBeUndefined();
    apply(ctx);
    expect(occupant).toBeDefined();
    dispose?.();
  });

  it("registers one occupant in the issue conversation (taskDetailView) slot", () => {
    expect(TASK_DETAIL_VIEW_SLOT).toBe("paperclip.taskDetailView");
    const registered: Array<{ name: string; id: string }> = [];
    const effects: Array<() => () => void> = [];
    const ctx = {
      slots: {
        register(options: { name: string; id: string }) {
          registered.push(options);
          return () => {};
        },
      },
      effect(start: () => () => void) {
        effects.push(start);
        return start();
      },
    };
    apply(ctx as any);
    expect(effects).toHaveLength(1);
    expect(registered).toEqual([{ name: "paperclip.taskDetailView", id: name }]);
  });
});
