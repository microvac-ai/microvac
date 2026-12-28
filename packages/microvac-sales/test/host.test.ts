import { describe, expect, it } from "vitest";
import * as plugin from "../src/index.js";

describe("host face", () => {
  it("names the plugin and injects the ports of the kernel", () => {
    expect(plugin.name).toBe("@microvac/plugin-sales");
    expect(plugin.inject).toEqual(["microvacPorts"]);
  });

  it("declares its secrets, and serves its routes while it runs", () => {
    const events: string[] = [];
    let secrets: readonly string[] = [];
    let routes: { method: string; path: string; access: string }[] = [];
    let stop: (() => void) | null = null;
    plugin.apply({
      microvacPorts: {
        open: () => ({
          connect: (needs: { secrets: readonly string[] }) => {
            secrets = needs.secrets;
            return {} as never;
          },
          serve: (list: typeof routes) => {
            routes = list;
            events.push("serve");
            return () => events.push("stop");
          },
        }),
      },
      effect: (start: () => () => void) => (stop = start()),
    });
    expect(secrets).toEqual(["GUMROAD_ACCESS_TOKEN", "BLUESKY_HANDLE", "BLUESKY_APP_PASSWORD", "YOUTUBE_CLIENT_JSON", "YOUTUBE_REFRESH_TOKEN"]);
    expect(routes.map((route) => `${route.method} ${route.path} ${route.access}`)).toEqual([
      "get / company",
      "put /settings board",
      "post /mandates boardOrAgent",
      "post /mandates/:mandateId/submit boardOrAgent",
      "post /mandates/:mandateId/end board",
      "post /quotas/elevenlabs boardOrAgent",
      "post /publications boardOrAgent",
    ]);
    stop!();
    expect(events).toEqual(["serve", "stop"]);
  });
});
