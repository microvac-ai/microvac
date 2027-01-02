import { describe, expect, it } from "vitest";
import * as plugin from "../src/index.js";

describe("home-overview host face", () => {
  it("is named after its package and has nothing to configure", () => {
    expect(plugin.name).toBe("@microvac/plugin-home-overview");
    expect(plugin.Config({})).toEqual({});
    expect(plugin.inject).toEqual(["microvacPorts"]);
  });

  it("serves its routes while it runs", () => {
    const events: string[] = [];
    let stop: () => void = () => {};
    plugin.apply({
      microvacPorts: { open: () => ({ connect: () => ({}) as never, serve: () => (events.push("serve"), () => void events.push("stop")) }) },
      effect: (start) => void (stop = start()),
    });
    stop();
    expect(events).toEqual(["serve", "stop"]);
  });
});
