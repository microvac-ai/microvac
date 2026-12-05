import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  distribution,
  distributionForPackage,
  distTagForSpec,
  MICROVAC_DISTRIBUTION,
  UPSTREAM_DISTRIBUTION,
  withBetaAlias,
} from "../distribution.js";
import { renderSystemdUnit } from "../services/service-manager.js";

describe("Microvac distribution hook", () => {
  it("declares the microvac bin with paperclipai as a compatibility alias", () => {
    const pkg = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as { bin: Record<string, string> };
    expect(pkg.bin).toEqual({ microvac: "./dist/index.js", paperclipai: "./dist/index.js" });
  });

  it("keeps upstream names in a source checkout", () => {
    expect(distribution).toBe(UPSTREAM_DISTRIBUTION);
    expect(distributionForPackage("paperclipai")).toBe(UPSTREAM_DISTRIBUTION);
    expect(distributionForPackage(undefined)).toBe(UPSTREAM_DISTRIBUTION);
  });

  it("selects the Microvac names for the published @microvac/cli", () => {
    const dist = distributionForPackage("@microvac/cli");
    expect(dist).toBe(MICROVAC_DISTRIBUTION);
    expect(dist).toMatchObject({ packageName: "@microvac/cli", binName: "microvac", npmScope: "@microvac", serviceStem: "microvac" });
    expect(dist.serviceAliases).toEqual(["paperclipai.service"]);
  });

  it("maps the canary channel to the beta dist-tag for Microvac only", () => {
    expect(distTagForSpec("canary", MICROVAC_DISTRIBUTION)).toBe("beta");
    expect(distTagForSpec("latest", MICROVAC_DISTRIBUTION)).toBe("latest");
    expect(distTagForSpec("0.2.0-rc.3", MICROVAC_DISTRIBUTION)).toBe("0.2.0-rc.3");
    expect(distTagForSpec("canary", UPSTREAM_DISTRIBUTION)).toBe("canary");
  });

  it("treats --beta as --canary", () => {
    expect(withBetaAlias({ beta: true, yes: true })).toEqual({ canary: true, yes: true });
    expect(withBetaAlias({ beta: undefined, latest: true })).toEqual({ latest: true });
  });

  it("renders no unit alias for the upstream distribution", () => {
    expect(renderSystemdUnit({ instanceId: "default", shimPath: "/h/.local/bin/paperclipai", homeDir: "/h/.paperclip" })).not.toMatch(/^Alias=/m);
  });

  // Run adoption (ADR 0012): KillMode=mixed SIGKILLs every process left in the
  // unit's cgroup once the server exits, so detached agent runs die on a hot
  // restart. KillMode=process signals the server alone and leaves them alive.
  it("keeps agent runs alive across a Microvac service restart", () => {
    const unit = renderSystemdUnit({ instanceId: "default", shimPath: "/h/.local/bin/microvac", homeDir: "/h/.paperclip" }, MICROVAC_DISTRIBUTION);
    expect(unit).toMatch(/^KillMode=process$/m);
    expect(unit).not.toMatch(/^KillMode=mixed$/m);
    expect(unit).toMatch(/^Description=Microvac \(default\)$/m);
    expect(unit).toMatch(/^Alias=paperclipai\.service$/m);
  });

  it("keeps the upstream kill mode and description in a source checkout", () => {
    const unit = renderSystemdUnit({ instanceId: "default", shimPath: "/h/.local/bin/paperclipai", homeDir: "/h/.paperclip" });
    expect(unit).toMatch(/^KillMode=mixed$/m);
    expect(unit).toMatch(/^Description=Paperclip AI \(default\)$/m);
  });
});
