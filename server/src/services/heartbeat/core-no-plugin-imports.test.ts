// MON-1837: the core couples to the features it moved into bundled plugins
// (ports, Hermes adapter, Daneel, monitors, secret requests, home dashboard)
// through generic extension points only. A direct import from the heartbeat
// or the routes would keep the feature alive when its plugin is off. This is
// the issue's acceptance grep as a test, over every non-test source file.

import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const serverSrc = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const coreDirs = ["services/heartbeat", "routes"];

const extractedModule =
  /(?:\/microvac\/(?:task-routing|sales|daneel|pr-ci-monitor|probe-monitors|secret-requests|home-dashboard|hermes-adapter)\/|^@microvac\/plugin-|^@paperclipai\/hermes-paperclip-adapter(?:\/|$))/;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".ts") && !/\.test\.ts$/.test(entry.name))
    .map((entry) => path.join(entry.parentPath, entry.name));
}

function importSpecifiers(source: string): string[] {
  const specifiers: string[] = [];
  for (const match of source.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|^\s*import\s+)["']([^"']+)["']/gm)) {
    specifiers.push(match[1]!);
  }
  return specifiers;
}

describe("core has no direct import of an extracted plugin (MON-1837)", () => {
  it("matches imports of the extracted modules, relative or by package", () => {
    expect(importSpecifiers('import type { X } from "@microvac/plugin-pr-ci-monitor";\n')).toEqual([
      "@microvac/plugin-pr-ci-monitor",
    ]);
    expect(extractedModule.test("@microvac/plugin-pr-ci-monitor")).toBe(true);
    expect(extractedModule.test("@paperclipai/hermes-paperclip-adapter/server")).toBe(true);
    expect(extractedModule.test("../../microvac/probe-monitors/port.js")).toBe(true);
    expect(extractedModule.test("../../microvac/monitor-registry.js")).toBe(false);
  });

  it.each(coreDirs)("server/src/%s imports none of them", (dir) => {
    const offending = sourceFiles(path.join(serverSrc, dir)).flatMap((file) =>
      importSpecifiers(readFileSync(file, "utf8"))
        .filter((specifier) => extractedModule.test(specifier))
        .map((specifier) => `${path.relative(serverSrc, file)}: ${specifier}`),
    );
    expect(offending).toEqual([]);
  });
});
