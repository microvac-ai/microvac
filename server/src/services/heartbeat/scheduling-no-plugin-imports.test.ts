// MON-2012 (tranche of MON-1837): `heartbeat/scheduling.ts` must couple to
// monitor kinds through the core's generic registry (`attachMonitorDatabase`,
// `monitor-registry.ts`) only — never by importing `pr-ci-monitor` or
// `probe-monitors` directly. This is a literal source-text assertion, not an
// import-graph one: it fails the instant someone reintroduces a direct
// `import ... from ".../microvac/pr-ci-monitor/..."` (or `probe-monitors/...`)
// in this file, the same shape as the issue's acceptance grep
// (`git grep -nE "microvac/(pr-ci-monitor|probe-monitors)" -- server/src/services/heartbeat server/src/routes`).

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { describe, expect, it } from "vitest";

const schedulingSource = readFileSync(
  path.join(path.dirname(fileURLToPath(import.meta.url)), "scheduling.ts"),
  "utf8",
);

// Only count real import/require statements, not doc-comment mentions such as
// "docs/microvac/pr-ci-monitor.md" (those stay, and should).
const importLines = schedulingSource
  .split("\n")
  .filter((line) => /^\s*import\b/.test(line));

describe("heartbeat/scheduling.ts has no direct plugin import (MON-1837 couture)", () => {
  it("never imports pr-ci-monitor or probe-monitors by relative path", () => {
    const offendingImport = importLines.find((line) =>
      /microvac\/(pr-ci-monitor|probe-monitors)/.test(line),
    );
    expect(offendingImport).toBeUndefined();
  });

  it("couples to monitor kinds through the generic core extension point instead", () => {
    expect(schedulingSource).toMatch(/from\s+"\.\.\/\.\.\/microvac\/monitor-registry\.js"/);
    expect(schedulingSource).toMatch(/\battachMonitorDatabase\(db\)/);
  });

  it("no longer carries the removed prCiMonitor dependency override", () => {
    expect(schedulingSource).not.toMatch(/dependencies\.prCiMonitor/);
    expect(schedulingSource).not.toMatch(/prCiMonitor\?:\s*PrCiMonitorHook/);
  });
});
