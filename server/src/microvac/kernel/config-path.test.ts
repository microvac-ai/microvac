import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { resolveMicrovacConfigPath } from "./config-path.js";

describe("resolveMicrovacConfigPath", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("places microvac.yml next to the Paperclip config file", () => {
    vi.stubEnv("PAPERCLIP_CONFIG", "/srv/instance/config.json");
    expect(resolveMicrovacConfigPath()).toBe(path.resolve("/srv/instance/microvac.yml"));
  });
});
