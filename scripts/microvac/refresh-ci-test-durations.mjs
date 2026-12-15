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

// Printed by scripts/microvac/ci-tests.mjs before each lane, and by Vitest at
// the end of each run of that lane (a lane may run Vitest more than once).
export const laneLine = /^\[ci-tests\] ([a-z][a-z-]*): \d+ files\s*$/;
export const vitestDurationLine = /^\s*Duration\s+([\d.]+)s\b/;
const referenceLane = "general-server-without-chat";

function testFileOf(line, packageDirs) {
  const timed = timingLine.exec(line);
  if (timed) {
    try {
      const record = JSON.parse(timed[1]);
      return typeof record.file === "string" ? record.file : null;
    } catch { return null; }
  }
  const match = passedFileLine.exec(line);
  if (!match || !(match[1] in packageDirs)) return null;
  return path.posix.normalize(path.posix.join(packageDirs[match[1]], match[2]));
}

// Per-file weights are not in the same unit across lanes: server lanes record
// each file's wall time while several files run at once, and the UI lanes record
// Vitest's per-file figure, which leaves out import and jsdom setup (most of
// their wall time). Compare each lane's measured wall time with the weight of
// the files it ran, and express it relative to the general server lane, so the
// planner can put every lane in that lane's unit.
export function parseLaneScales(logs, durations, packageDirs) {
  const totals = {};
  for (const log of logs) {
    let lane = null;
    let files = new Set();
    let wall = 0;
    const close = () => {
      if (!lane || wall === 0) return;
      const weight = [...files].reduce((sum, file) => sum + (durations[file] ?? 0), 0);
      if (weight === 0) return;
      totals[lane] ??= { wall: 0, weight: 0 };
      totals[lane].wall += wall;
      totals[lane].weight += weight;
    };
    for (const raw of log.replace(/\x1b\[[0-9;]*m/g, "").split("\n")) {
      const line = raw.replace(/^\S+Z /, "");
      const header = laneLine.exec(line);
      if (header) {
        close();
        lane = header[1];
        files = new Set();
        wall = 0;
        continue;
      }
      if (!lane) continue;
      const took = vitestDurationLine.exec(line);
      if (took) {
        wall += Number(took[1]) * 1000;
        continue;
      }
      const file = testFileOf(line, packageDirs);
      if (file) files.add(file);
    }
    close();
  }
  const reference = totals[referenceLane];
  if (!reference) return {};
  const unit = reference.wall / reference.weight;
  return Object.fromEntries(Object.entries(totals)
    .map(([lane, { wall, weight }]) => [lane, Math.round((wall / weight / unit) * 100) / 100])
    .sort(([a], [b]) => a.localeCompare(b)));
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
  const packageDirs = workspacePackageDirs();
  const durations = parseDurations(logs, packageDirs);
  const laneScales = parseLaneScales(logs, durations, packageDirs);
  writeFileSync(target, `${JSON.stringify({
    _comment: `Per-file test durations (ms) measured in quality-release run ${runId}; they override the upstream shard duration manifests. laneScales converts each lane's weights to the general server lane's unit (measured lane wall time / weight of its files). Refresh with scripts/microvac/refresh-ci-test-durations.mjs.`,
    laneScales,
    durations,
  }, null, 2)}\n`);
  process.stdout.write(`${Object.keys(durations).length} durations from ${jobs.length} jobs of run ${runId}; lane scales ${JSON.stringify(laneScales)}\n`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv.slice(2));
