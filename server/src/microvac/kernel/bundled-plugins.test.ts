// @vitest-environment node
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { BUNDLED_PLUGINS, resolveBundledPlugins } from "./bundled-plugins.js";

describe("resolveBundledPlugins", () => {
  const cleanups: (() => void)[] = [];
  afterEach(() => {
    for (const cleanup of cleanups.splice(0)) cleanup();
  });

  function dataDir() {
    const dir = mkdtempSync(path.join(tmpdir(), "microvac-bundled-"));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    return pathToFileURL(path.join(dir, "microvac.yml")).href;
  }

  it("lists the plugins Microvac ships", () => {
    expect(BUNDLED_PLUGINS).toContain("@microvac/plugin-issue-defaults");
  });

  it("resolves a bundled plugin from a data directory that has no node_modules", () => {
    const from = createRequire(dataDir());
    expect(() => from.resolve("@microvac/plugin-issue-defaults/package.json")).toThrow();
    cleanups.push(resolveBundledPlugins());
    expect(from.resolve("@microvac/plugin-issue-defaults/package.json")).toMatch(/microvac-issue-defaults[\\/]package\.json$/);
  });

  it("leaves every other specifier to Node", () => {
    const from = createRequire(dataDir());
    cleanups.push(resolveBundledPlugins());
    expect(() => from.resolve("@microvac/plugin-unknown")).toThrow();
    expect(() => from.resolve("@microvac/plugin-issue-defaults-extra")).toThrow();
  });

  it("stops resolving once disposed", () => {
    const from = createRequire(dataDir());
    resolveBundledPlugins()();
    expect(() => from.resolve("@microvac/plugin-issue-defaults/package.json")).toThrow();
  });
});
