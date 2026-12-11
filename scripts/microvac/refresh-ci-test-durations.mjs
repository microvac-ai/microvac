#!/usr/bin/env node
// Refreshes scripts/microvac/ci-test-durations.json from the test logs of a
// full quality-release run (an rc or main push), so the shard planner balances
// on measured durations rather than the stale upstream manifests.
//
//   node scripts/microvac/refresh-ci-test-durations.mjs <run-id> [--repo owner/name]
//
// Reads the logs through `gh`. A file that ran in several jobs keeps its
// longest duration; the timing reporter's wall time wins over Vitest's.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const target = path.join(repoRoot, "scripts/microvac/ci-test-durations.json");

export const passedFileLine = /✓\s+@paperclipai\/(\S+)\s+(\S+\.test\.(?:ts|tsx|mjs|js))\s+\(.*?\)\s+(\d+)ms\s*$/;

// Written by scripts/ci/test-timing-reporter.mjs for server files: the file's
// wall time including import and setup, which Vitest's per-file figure omits.
export const timingLine = /PAPERCLIP_TEST_TIMING (\{.*\})\s*$/;

export function parseDurations(logs, packageDirs) {
  const vitest = {};
  const timing = {};
  const keepLongest = (table, file, ms) => { table[file] = Math.max(table[file] ?? 0, ms); };
  for (const log of logs) {
    for (const line of log.replace(/\x1b\[[0-9;]*m/g, "").split("\n")) {
      const timed = timingLine.exec(line);
      if (timed) {
        try {
          const record = JSON.parse(timed[1]);
          if (typeof record.file === "string" && Number.isFinite(record.durationMs)) keepLongest(timing, record.file, record.durationMs);
        } catch { /* a truncated log line */ }
        continue;
      }
      const match = passedFileLine.exec(line);
      if (!match || !(match[1] in packageDirs)) continue;
      keepLongest(vitest, path.posix.normalize(path.posix.join(packageDirs[match[1]], match[2])), Number(match[3]));
    }
  }
  const durations = { ...vitest, ...timing };
  return Object.fromEntries(Object.entries(durations).sort(([a], [b]) => a.localeCompare(b)));
}

function workspacePackageDirs() {
  const dirs = {};
  const files = execFileSync("git", ["ls-files", "*package.json"], { cwd: repoRoot, encoding: "utf8" }).split("\n");
  for (const file of files.filter(Boolean)) {
    let name;
    try { name = JSON.parse(readFileSync(path.join(repoRoot, file), "utf8")).name; } catch { continue; }
    if (typeof name === "string" && name.startsWith("@paperclipai/")) {
      dirs[name.slice("@paperclipai/".length)] = path.posix.dirname(file);
    }
  }
  return dirs;
}

function main(argv) {
  const runId = argv.find((arg) => /^\d+$/.test(arg));
  if (!runId) throw new Error("Usage: refresh-ci-test-durations.mjs <run-id> [--repo owner/name]");
  const repoIndex = argv.indexOf("--repo");
  const repo = repoIndex >= 0 ? argv[repoIndex + 1] : "microvac-ai/microvac";
  const gh = (args) => execFileSync("gh", args, { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  const jobs = JSON.parse(gh(["run", "view", runId, "--repo", repo, "--json", "jobs"])).jobs
    .filter((job) => job.name.startsWith("tests (") && job.conclusion !== "skipped");
  const logs = jobs.map((job) => gh(["api", "--allow-escape-sequences", `repos/${repo}/actions/jobs/${job.databaseId}/logs`]));
  const durations = parseDurations(logs, workspacePackageDirs());
  writeFileSync(target, `${JSON.stringify({
    _comment: `Per-file test durations (ms) measured in quality-release run ${runId}; they override the upstream shard duration manifests. Refresh with scripts/microvac/refresh-ci-test-durations.mjs.`,
    durations,
  }, null, 2)}\n`);
  process.stdout.write(`${Object.keys(durations).length} durations from ${jobs.length} jobs of run ${runId}\n`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv.slice(2));
