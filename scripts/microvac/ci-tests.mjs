#!/usr/bin/env node
// Microvac CI test plan: which Vitest files a run executes and how they split
// across the `tests` matrix of .github/workflows/quality-release.yml.
//
//   node scripts/microvac/ci-tests.mjs --shard 3/16 [--event pull_request --base <sha>] [--dry-run | --plan-out <file>]
//   node scripts/microvac/ci-tests.mjs --plan <file>
//
// Selection depends on the event:
// - push (rc/main): the whole suite.
// - pull_request: the test files the diff changes plus the tests that import a
//   changed file directly (one level, not the transitive closure). A change below a
//   src/ folder adds the tests of ci-source-scan-tests.txt. A change to a config,
//   manifest, lockfile, workflow or to this pipeline selects the whole suite.
// scripts/microvac/ci-test-exclusions.txt applies in every case.
//
// Execution reuses the upstream runner (scripts/run-vitest-stable.mjs) in its
// selection mode: one single-shard selection per lane (general server,
// serialized routes, chat, workspaces), parallel fork workers from
// scripts/ci/vitest-workers.mjs, and one shared test PostgreSQL server per job.
import { execFileSync, spawn } from "node:child_process";
import { appendFileSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { defaultSuiteWeight, loadShardDurations } from "../general-server-shard.mjs";

const posix = path.posix;
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

// Lanes in execution order. Each lane runs a group of scripts/run-vitest-stable.mjs
// (`runnerGroup`, by default the lane itself).
const laneOrder = [
  "general-server-without-chat",
  "native-runner",
  "serialized",
  "general-chat",
  "general-workspaces-c",
  "general-workspaces-a",
  "general-workspaces-b",
];
// Mirrors the workspace groups of scripts/run-vitest-stable.mjs.
const workspacesAProjects = new Set(["@paperclipai/ui", "paperclipai"]);
const workspacesCProjects = new Set(["@paperclipai/db"]);
const workspacesBProjects = new Set([
  "@paperclipai/shared", "@paperclipai/skills-catalog", "@paperclipai/adapter-utils",
  "@paperclipai/adapter-claude-local", "@paperclipai/adapter-codex-local", "@paperclipai/adapter-cursor-cloud",
  "@paperclipai/adapter-cursor-local", "@paperclipai/adapter-gemini-local", "@paperclipai/adapter-grok-local",
  "@paperclipai/hermes-paperclip-adapter", "@paperclipai/adapter-kimi-local", "@paperclipai/adapter-openclaw-gateway",
  "@paperclipai/adapter-opencode-local", "@paperclipai/adapter-pi-local", "@paperclipai/plugin-daytona",
  "@paperclipai/plugin-sdk", "@paperclipai/create-paperclip-plugin", "@microvac/plugin-issue-defaults",
  "@microvac/plugin-blocked", "@microvac/plugin-bottom-bar", "@microvac/plugin-decisions-classic",
  "@microvac/plugin-decisions-native", "@microvac/plugin-openui-cards", "@microvac/plugin-task-routing",
  "@microvac/plugin-wayfinder", "@microvac/plugin-sales", "@microvac/plugin-bitwarden", "@microvac/plugin-pr-ci-monitor",
  "@microvac/plugin-watch-plan", "@microvac/plugin-dashboard-classic", "@microvac/plugin-home-overview", "@microvac/plugin-secret-requests",
]);
// Native Runner suites build the Rust Runner with cargo in beforeAll, under a
// timeout. A shard that runs any of them first builds the binaries they use, so
// the compile happens once per shard and outside the suites' timeout. The
// workflow restores the Runner target directory from the Actions cache before
// (see .github/workflows/quality-release.yml): the build is then incremental,
// which lets the lane spread over several shards like any other.
// The build runs in the Runner workspace so rustup installs the pinned toolchain
// (packages/paperclip-runner/rust-toolchain.toml) once, before parallel suites
// would race to install it.
const runnerGroup = { "native-runner": "general-server-without-chat" };
const runnerWorkspace = "packages/paperclip-runner/runner";
const runnerCargoBuild = ["build", "--release", "--locked", "-p", "paperclip-runner-core",
  "--bin", "paperclip-runnerd", "--bin", "fake-codex-app-server", "--example", "recovery-fixture"];
const serverProject = "@paperclipai/server";
const postgresProjects = new Set([serverProject, "@paperclipai/db"]);

// Weight units are the upstream duration manifests' (ms of file cost). A file
// outside them weighs the server median (server) or a small constant (others:
// unit tests of packages and UI are mostly a second or two). Starting a lane
// costs a Vitest boot, transforms and possibly a PostgreSQL server.
const nonServerWeight = 1500;
const laneStartupWeight = 60000;
// Restoring the cached Runner target, an incremental release build and the
// Vitest boot. A cold build (~4 min) only happens on a cache miss.
const runnerStartupWeight = 90000;
const defaultLaneStartup = (lane) => (lane === "native-runner" ? runnerStartupWeight : laneStartupWeight);
const defaultWholeLanes = new Set();
const defaultChunkedLanes = new Set(["general-workspaces-a", "general-workspaces-b", "general-workspaces-c"]);

const broadPatterns = [
  [/(^|\/)package\.json$/, "package manifest"],
  [/(^|\/)pnpm-(lock|workspace)\.yaml$/, "pnpm lockfile or workspace"],
  [/(^|\/)\.npmrc$/, "npm configuration"],
  [/^patches\//, "dependency patch"],
  [/(^|\/)tsconfig[^/]*\.json$/, "TypeScript configuration"],
  [/(^|\/)(vitest|vite)\.(config|workspace|setup)\.[cm]?[jt]sx?$/, "Vite or Vitest configuration"],
  [/^\.github\/workflows\//, "CI workflow"],
  [/^scripts\/microvac\/ci-/, "Microvac test pipeline"],
  [/^scripts\/run-vitest-stable\.mjs$/, "upstream test runner"],
  [/^scripts\/ci\//, "upstream test tooling"],
  [/^scripts\/general-server-shard\.mjs$/, "upstream test sharding"],
  [/^scripts\/[^/]*-shard-durations\.json$/, "test duration manifest"],
  [/^scripts\/ensure-(workspace-package-links|plugin-build-deps)\.mjs$/, "workspace preparation"],
];

export function parseExclusions(text) {
  return text.split("\n").map((line) => line.trim()).filter((line) => line && !line.startsWith("#"));
}

export function isExcluded(file, patterns) {
  return patterns.some((pattern) => file === pattern || path.matchesGlob(file, pattern));
}

export function parseShard(value) {
  const match = /^(\d+)\/(\d+)$/.exec(value ?? "");
  const index = match ? Number(match[1]) : 0;
  const count = match ? Number(match[2]) : 0;
  if (!match || count < 1 || index < 1 || index > count) {
    throw new Error(`Expected --shard <index>/<count> with 1 <= index <= count, received "${value}"`);
  }
  return { index: index - 1, count };
}

// A reason when a changed file can affect tests that do not import it, else null.
export function broadChangeReason(file, setupFiles = []) {
  if (setupFiles.includes(file)) return `test setup file ${file}`;
  for (const [pattern, reason] of broadPatterns) {
    if (pattern.test(file)) return `${reason} ${file}`;
  }
  return null;
}

const codeExtensions = [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"];
const typeScriptFor = { ".js": [".ts", ".tsx"], ".jsx": [".tsx"], ".mjs": [".mts"], ".cjs": [".cts"] };

function resolveCandidates(base) {
  const list = [base];
  const extension = posix.extname(base);
  for (const replacement of typeScriptFor[extension] ?? []) list.push(base.slice(0, -extension.length) + replacement);
  for (const ext of codeExtensions) list.push(base + ext);
  for (const ext of codeExtensions) list.push(posix.join(base, `index${ext}`));
  return list;
}

function resolveFile(base, files) {
  const candidates = resolveCandidates(base);
  // Workspace packages may export their build output; tests run against sources.
  if (/(^|\/)dist\//.test(base)) candidates.push(...resolveCandidates(base.replace(/(^|\/)dist\//, "$1src/")));
  return candidates.find((candidate) => files.has(candidate)) ?? null;
}

const conditionOrder = ["source", "development", "import", "node", "module", "default", "require"];

function exportCondition(target) {
  if (typeof target === "string") return target;
  if (Array.isArray(target)) {
    for (const entry of target) {
      const resolved = exportCondition(entry);
      if (resolved) return resolved;
    }
    return null;
  }
  if (target && typeof target === "object") {
    for (const condition of conditionOrder) {
      if (condition in target) {
        const resolved = exportCondition(target[condition]);
        if (resolved) return resolved;
      }
    }
  }
  return null;
}

function exportTarget(exportsField, subpath) {
  if (exportsField === undefined || exportsField === null) return undefined;
  const map = typeof exportsField === "string" || Array.isArray(exportsField)
    || !Object.keys(exportsField).some((key) => key.startsWith("."))
    ? { ".": exportsField } : exportsField;
  if (subpath in map) return exportCondition(map[subpath]);
  for (const [key, target] of Object.entries(map)) {
    const star = key.indexOf("*");
    if (star < 0) continue;
    const prefix = key.slice(0, star);
    const suffix = key.slice(star + 1);
    if (subpath.startsWith(prefix) && subpath.endsWith(suffix) && subpath.length >= prefix.length + suffix.length) {
      const value = exportCondition(target);
      return value ? value.replaceAll("*", subpath.slice(prefix.length, subpath.length - suffix.length)) : null;
    }
  }
  return null;
}

function packageNameOf(specifier) {
  const parts = specifier.split("/");
  return specifier.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0];
}

// Repository path of the file an import specifier loads, or null when it is an
// external package, a builtin, or cannot be found among `files`.
export function resolveImport(specifier, importer, { files, packages = new Map(), aliases = [] }) {
  let request = specifier.split("?")[0];
  if (!request || request.startsWith("node:")) return null;
  if (request.startsWith(".")) return resolveFile(posix.normalize(posix.join(posix.dirname(importer), request)), files);
  for (const { find, replacement } of aliases) {
    if (typeof find === "string") {
      if (request === find || request.startsWith(`${find}/`)) return resolveFile(posix.normalize(replacement + request.slice(find.length)), files);
    } else if (find.test(request)) {
      return resolveFile(posix.normalize(request.replace(find, replacement)), files);
    }
  }
  if (request.startsWith("/")) return null;
  const name = packageNameOf(request);
  const workspacePackage = packages.get(name);
  if (!workspacePackage) return null;
  const subpath = request === name ? "." : `.${request.slice(name.length)}`;
  const target = exportTarget(workspacePackage.manifest.exports, subpath);
  if (target) return resolveFile(posix.normalize(posix.join(workspacePackage.dir, target)), files);
  if (target === null) return null;
  const entry = subpath === "."
    ? workspacePackage.manifest.module ?? workspacePackage.manifest.main ?? "src/index.ts"
    : `src/${subpath.slice(2)}`;
  return resolveFile(posix.normalize(posix.join(workspacePackage.dir, entry)), files)
    ?? (subpath === "." ? resolveFile(posix.join(workspacePackage.dir, "src/index"), files) : null);
}

export function selectDirectTests({ tests, changed, resolvedImportsOf }) {
  const changedSet = new Set(changed);
  return tests
    .filter((file) => changedSet.has(file) || (resolvedImportsOf(file) ?? []).some((target) => changedSet.has(target)))
    .sort();
}

// The listed tests read source files as text, so no import leads to them. A listed
// file that is not a test of the suite is an error: it would never run again.
export function sourceScanTests({ listed, tests, changed }) {
  const known = new Set(tests);
  const missing = listed.filter((file) => !known.has(file));
  if (missing.length > 0) throw new Error(`ci-source-scan-tests.txt lists unknown tests: ${missing.join(", ")}`);
  return changed.some((file) => file.split("/").includes("src")) ? [...listed] : [];
}

export function laneOf({ project, file }, owners) {
  if (project === serverProject) {
    if (owners.nativeRunner?.has(file)) return "native-runner";
    if (owners.serialized.has(file)) return "serialized";
    if (owners.chat.has(file)) return "general-chat";
    if (owners.general.has(file)) return "general-server-without-chat";
    throw new Error(`No upstream server lane owns ${file}`);
  }
  if (workspacesAProjects.has(project)) return "general-workspaces-a";
  if (workspacesCProjects.has(project)) return "general-workspaces-c";
  if (workspacesBProjects.has(project)) return "general-workspaces-b";
  throw new Error(`No upstream workspace lane runs project ${project} (${file})`);
}

// Lanes record per-file weights in different units (the server lanes' file wall
// time under parallel workers, the UI lanes' Vitest figure without import and
// jsdom setup). `scales`, measured by refresh-ci-test-durations.mjs, puts every
// lane in the general server lane's unit; a lane without a scale keeps its own.
export function scaleByLane(weightOf, scales = {}) {
  return (item) => weightOf(item) * (scales[item.lane] ?? 1);
}

function loadLaneScales(manifestPath) {
  try {
    const scales = JSON.parse(readFileSync(manifestPath, "utf8")).laneScales ?? {};
    return Object.fromEntries(Object.entries(scales).filter(([, scale]) => Number.isFinite(scale) && scale > 0));
  } catch {
    return {};
  }
}

// Longest-processing-time partition, heaviest unit first, each to the shard
// where it ends lightest; a shard pays `laneStartup` the first time it runs a
// lane. A unit is one file, or a contiguous chunk (by path) of a lane in
// `chunkedLanes`: many small files whose lane would otherwise boot on every
// shard. A lane in `wholeLanes` is a single unit. `laneStartup` is a weight or
// a function of the lane. Ties break by path then by shard index, so every job
// of the matrix computes the same complete, non-overlapping cover.
export function partitionShards(items, shardCount, {
  weightOf, laneStartup = defaultLaneStartup, chunkedLanes = defaultChunkedLanes, wholeLanes = defaultWholeLanes, chunkWeight,
}) {
  const startupOf = typeof laneStartup === "function" ? laneStartup : () => laneStartup;
  const weighted = items.map((item) => ({ item, weight: weightOf(item) }));
  const total = weighted.reduce((sum, entry) => sum + entry.weight, 0);
  const chunkLimit = chunkWeight ?? total / (shardCount * 3);
  const units = [];
  const byLane = new Map();
  for (const entry of weighted) {
    if (chunkedLanes.has(entry.item.lane) || wholeLanes.has(entry.item.lane)) {
      if (!byLane.has(entry.item.lane)) byLane.set(entry.item.lane, []);
      byLane.get(entry.item.lane).push(entry);
    } else {
      units.push({ items: [entry.item], weight: entry.weight, lane: entry.item.lane, key: entry.item.file });
    }
  }
  for (const [lane, entries] of byLane) {
    entries.sort((a, b) => a.item.file.localeCompare(b.item.file));
    const laneWeight = entries.reduce((sum, entry) => sum + entry.weight, 0);
    const count = wholeLanes.has(lane) ? 1 : Math.max(1, Math.ceil(laneWeight / (chunkLimit || 1)));
    const target = laneWeight / count;
    const chunks = Array.from({ length: count }, () => ({ items: [], weight: 0, lane, key: "" }));
    let before = 0;
    for (const entry of entries) {
      const chunk = chunks[Math.min(count - 1, target > 0 ? Math.floor(before / target) : 0)];
      chunk.items.push(entry.item);
      chunk.weight += entry.weight;
      chunk.key ||= entry.item.file;
      before += entry.weight;
    }
    units.push(...chunks.filter((chunk) => chunk.items.length > 0));
  }
  units.sort((a, b) => b.weight - a.weight || a.key.localeCompare(b.key));
  const shards = Array.from({ length: shardCount }, () => ({ items: [], total: 0, lanes: new Set() }));
  for (const unit of units) {
    let target = 0;
    let best = Infinity;
    for (let index = 0; index < shards.length; index += 1) {
      const cost = shards[index].total + unit.weight + (shards[index].lanes.has(unit.lane) ? 0 : startupOf(unit.lane));
      if (cost < best) {
        best = cost;
        target = index;
      }
    }
    shards[target].items.push(...unit.items);
    shards[target].total = best;
    shards[target].lanes.add(unit.lane);
  }
  return shards.map((shard) => shard.items.sort((a, b) => a.file.localeCompare(b.file)));
}

// One scripts/run-vitest-stable.mjs invocation per lane of a shard, each with a
// single-shard selection manifest (scripts/ci/test-selection-manifest.mjs).
export function laneRuns(shardItems, head) {
  return laneOrder.flatMap((lane) => {
    const laneItems = shardItems.filter((item) => item.lane === lane).sort((a, b) => a.file.localeCompare(b.file));
    if (laneItems.length === 0) return [];
    const shard = {};
    for (const item of laneItems) (shard[item.project] ??= []).push(item.file);
    const group = runnerGroup[lane] ?? lane;
    return [{
      lane,
      args: group === "serialized" ? ["--mode", "serialized"] : ["--mode", "general", "--group", group],
      manifest: { version: 1, head, lanes: { [group]: { shards: [shard] } } },
      buildsRunner: lane === "native-runner",
      usesPostgres: Object.keys(shard).some((project) => postgresProjects.has(project)),
    }];
  });
}

function git(...args) {
  return execFileSync("git", args, { cwd: repoRoot, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }).trim();
}

function parseArgs(argv) {
  const options = { event: process.env.GITHUB_EVENT_NAME ?? "push", base: process.env.BASE_SHA ?? "", dryRun: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const value = () => {
      index += 1;
      if (argv[index] === undefined) throw new Error(`Missing value for ${arg}`);
      return argv[index];
    };
    if (arg === "--shard") options.shard = parseShard(value());
    else if (arg === "--event") options.event = value();
    else if (arg === "--base") options.base = value();
    else if (arg === "--plan") options.plan = value();
    else if (arg === "--plan-out") options.planOut = value();
    else if (arg === "--dry-run") options.dryRun = true;
    else throw new Error(`Unknown argument ${arg}`);
  }
  if (!options.shard && !options.plan) throw new Error("Missing --shard <index>/<count>");
  if (options.plan && options.planOut) throw new Error("--plan and --plan-out are exclusive");
  return options;
}

// Environment of the upstream runner. The planner selects every file, so the
// upstream PR-only nightly exclusion never applies (PAPERCLIP_CI_FULL). Vitest
// retries a failed test once (scripts/ci/vitest-retry.mjs): parallel workers
// load the runner, and upstream PR CI uses the same net for contention flakes;
// scripts/ci/retry-reporter.mjs lists every pass that needed it.
export function runnerEnv(base = process.env) {
  const env = { ...base, PAPERCLIP_CI_FULL: "1" };
  if (!env.PAPERCLIP_VITEST_RETRY?.trim()) env.PAPERCLIP_VITEST_RETRY = "1";
  delete env.PAPERCLIP_CI_TEST_SELECTION;
  delete env.PAPERCLIP_CI_SELECTION_HASH;
  return env;
}

function upstreamInventory(args) {
  return JSON.parse(execFileSync(process.execPath, ["scripts/run-vitest-stable.mjs", ...args, "--dry-run"],
    { cwd: repoRoot, env: runnerEnv(), encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }));
}

function serverOwners() {
  return {
    serialized: new Set(upstreamInventory(["--mode", "serialized", "--shard-index", "0", "--shard-count", "1"]).selectedSerializedSuites),
    chat: new Set(upstreamInventory(["--mode", "general", "--group", "general-chat"]).selectedChatSuites),
    nativeRunner: new Set(upstreamInventory(["--mode", "general", "--group", "general-server-native-runner"]).selectedGeneralServerSuites),
    general: new Set(upstreamInventory(["--mode", "general", "--group", "general-server-without-chat",
      "--shard-index", "0", "--shard-count", "1"]).selectedGeneralServerSuites),
  };
}

function relative(file) {
  return path.relative(repoRoot, file).split(path.sep).join("/");
}

async function vitestInventory() {
  const { createVitest } = await import("vitest/node");
  const ctx = await createVitest({ root: repoRoot, watch: false, reporters: [], cliExclude: ["**/dist/**"] });
  try {
    const specs = await ctx.globTestSpecifications();
    const aliases = new Map();
    const setupFiles = new Set();
    for (const project of ctx.projects) {
      const projectAliases = [];
      for (const { find, replacement } of project.vite?.config?.resolve?.alias ?? []) {
        if (typeof replacement !== "string" || !path.isAbsolute(replacement) || replacement.startsWith("/@fs/")) continue;
        const target = relative(replacement);
        if (target.startsWith("..") || target.includes("node_modules/")) continue;
        projectAliases.push({ find, replacement: target });
      }
      aliases.set(project.name, projectAliases);
      for (const file of [...(project.config.setupFiles ?? []), ...(project.config.globalSetup ?? [])]) {
        if (path.isAbsolute(file)) setupFiles.add(relative(file));
      }
    }
    const tests = specs.map((spec) => ({ file: relative(spec.moduleId), project: spec.project.name }));
    return { tests, aliases, setupFiles: [...setupFiles] };
  } finally {
    await ctx.close();
  }
}

function workspacePackages(files) {
  const packages = new Map();
  const manifests = [...files].filter((file) => file.endsWith("package.json") && !file.includes("node_modules/"))
    .sort((a, b) => a.length - b.length || a.localeCompare(b));
  for (const file of manifests) {
    let manifest;
    try {
      manifest = JSON.parse(readFileSync(path.join(repoRoot, file), "utf8"));
    } catch {
      continue;
    }
    if (typeof manifest.name === "string" && !packages.has(manifest.name)) {
      packages.set(manifest.name, { dir: posix.dirname(file), manifest });
    }
  }
  return packages;
}

async function selectPullRequestTests(inventory, base) {
  if (!/^[0-9a-f]{7,40}$/.test(base)) return { full: true, reason: "no pull request base commit" };
  const changed = git("diff", "--name-only", "--no-renames", base, "HEAD").split("\n").filter(Boolean);
  for (const file of changed) {
    const reason = broadChangeReason(file, inventory.setupFiles);
    if (reason) return { full: true, reason, changed };
  }
  const files = new Set([...git("ls-files", "-z").split("\0").filter(Boolean), ...changed]);
  const packages = workspacePackages(files);
  const { sourceDependencies } = await import("../ci/vitest-selection-graph.mjs");
  const projectOf = new Map(inventory.tests.map((test) => [test.file, test.project]));
  const resolvedImportsOf = (file) => {
    let imports;
    try {
      imports = sourceDependencies(file, readFileSync(path.join(repoRoot, file), "utf8")).imports;
    } catch (error) {
      // An unparsable test cannot be cleared by its imports: keep it.
      console.warn(`[ci-tests] keeping ${file}: ${error.message}`);
      return [...changed];
    }
    const context = { files, packages, aliases: inventory.aliases.get(projectOf.get(file)) ?? [] };
    return imports.map((specifier) => resolveImport(specifier, file, context)).filter(Boolean);
  };
  const tests = [...projectOf.keys()];
  const listed = parseExclusions(readFileSync(path.join(repoRoot, "scripts/microvac/ci-source-scan-tests.txt"), "utf8"));
  const selected = new Set([
    ...selectDirectTests({ tests, changed, resolvedImportsOf }),
    ...sourceScanTests({ listed, tests, changed }),
  ]);
  return { full: false, reason: "tests changed by or directly importing the diff, and source scans", changed, selected };
}

async function buildPlan(options) {
  const exclusions = parseExclusions(readFileSync(path.join(repoRoot, "scripts/microvac/ci-test-exclusions.txt"), "utf8"));
  const inventory = await vitestInventory();
  const owners = serverOwners();
  const selection = options.event === "pull_request"
    ? await selectPullRequestTests(inventory, options.base)
    : { full: true, reason: `${options.event} event runs the whole suite` };
  const durations = {
    ...loadShardDurations(path.join(repoRoot, "scripts/chat-shard-durations.json")),
    ...loadShardDurations(path.join(repoRoot, "scripts/serialized-shard-durations.json")),
    ...loadShardDurations(path.join(repoRoot, "scripts/general-server-shard-durations.json")),
    // Microvac measurements that override stale upstream entries.
    ...loadShardDurations(path.join(repoRoot, "scripts/microvac/ci-test-durations.json")),
  };
  const serverWeight = defaultSuiteWeight(durations);
  const items = inventory.tests
    .filter((test) => !isExcluded(test.file, exclusions))
    .filter((test) => selection.full || selection.selected.has(test.file))
    .map((test) => ({ ...test, lane: laneOf(test, owners) }));
  const weightOf = scaleByLane(
    (item) => durations[item.file] ?? (item.project === serverProject ? serverWeight : nonServerWeight),
    loadLaneScales(path.join(repoRoot, "scripts/microvac/ci-test-durations.json")),
  );
  const shards = partitionShards(items, options.shard.count, { weightOf });
  return {
    selection: { full: selection.full, reason: selection.reason, changed: selection.changed?.length ?? null },
    inventory: inventory.tests.length,
    selected: items.length,
    shardSizes: shards.map((shard) => shard.length),
    shardWeights: shards.map((shard) => Math.round(shard.reduce((sum, item) => sum + weightOf(item), 0) / 1000)),
    shard: options.shard,
    items: shards[options.shard.index],
  };
}

function runLane(run, directory) {
  const manifestPath = path.join(directory, `${run.lane}.json`);
  writeFileSync(manifestPath, JSON.stringify(run.manifest));
  const env = { ...runnerEnv(), PAPERCLIP_CI_TEST_SELECTION: manifestPath };
  const files = Object.values(Object.values(run.manifest.lanes)[0].shards[0]).flat();
  console.log(`\n[ci-tests] ${run.lane}: ${files.length} files`);
  if (run.buildsRunner) {
    const started = Date.now();
    console.log(`[ci-tests] cargo ${runnerCargoBuild.join(" ")}`);
    try {
      execFileSync("cargo", runnerCargoBuild, { cwd: path.join(repoRoot, runnerWorkspace), stdio: "inherit" });
    } catch (error) {
      console.error(`[ci-tests] Runner build failed: ${error.message}`);
      return Promise.resolve(1);
    }
    console.log(`[ci-tests] Runner built in ${Math.round((Date.now() - started) / 1000)}s`);
  }
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ["scripts/run-vitest-stable.mjs", ...run.args], { cwd: repoRoot, env, stdio: "inherit" });
    child.once("error", (error) => {
      console.error(`[ci-tests] ${run.lane}: ${error.message}`);
      resolve(1);
    });
    child.once("close", (code, signal) => resolve(signal ? 1 : code ?? 1));
  });
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const plan = options.plan ? JSON.parse(readFileSync(options.plan, "utf8")) : await buildPlan(options);
  if (!options.plan) {
    const { items, ...summary } = plan;
    console.log(`[ci-tests] ${JSON.stringify(summary)}`);
    const lanes = {};
    for (const item of items) lanes[item.lane] = (lanes[item.lane] ?? 0) + 1;
    console.log(`[ci-tests] shard ${plan.shard.index + 1}/${plan.shard.count}: ${items.length} files ${JSON.stringify(lanes)}`);
  }
  if (options.dryRun) {
    writeFileSync(1, `${JSON.stringify(plan, null, 2)}\n`);
    return;
  }
  // Plan step of the workflow: the job restores the Runner cache only when the
  // shard builds the Runner, then runs the saved plan (--plan).
  if (options.planOut) {
    writeFileSync(options.planOut, JSON.stringify(plan));
    const output = `builds-runner=${plan.items.some((item) => item.lane === "native-runner")}\n`;
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, output);
    else process.stdout.write(output);
    return;
  }
  if (plan.items.length === 0) {
    console.log("[ci-tests] nothing to run on this shard");
    return;
  }
  const runs = laneRuns(plan.items, git("rev-parse", "HEAD"));
  const directory = mkdtempSync(path.join(os.tmpdir(), "microvac-ci-tests-"));
  // One shared test PostgreSQL server for every lane of the job (upstream wrapper).
  const { runUnderSharedPostgres, shouldWrapWithSharedPostgres } = await import("../ci/vitest-shared-postgres.mjs");
  if (shouldWrapWithSharedPostgres({
    repoRoot, dryRun: false, hasSharedTestDatabase: false,
    usesPostgres: runs.some((run) => run.usesPostgres), hasScheduledSuites: true,
  })) {
    const planPath = path.join(directory, "plan.json");
    writeFileSync(planPath, JSON.stringify(plan));
    await runUnderSharedPostgres({ repoRoot, runnerScriptPath: fileURLToPath(import.meta.url), argv: ["--plan", planPath] });
    return;
  }
  const failed = [];
  for (const run of runs) {
    if ((await runLane(run, directory)) !== 0) failed.push(run.lane);
  }
  if (failed.length > 0) {
    console.error(`[ci-tests] failed lanes: ${failed.join(", ")}`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`[ci-tests] ${error.stack ?? error.message}`);
    process.exitCode = 1;
  });
}
