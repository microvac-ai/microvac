import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { validateSelection } from "../ci/test-selection-manifest.mjs";
import {
  broadChangeReason,
  isExcluded,
  laneOf,
  laneRuns,
  parseExclusions,
  parseShard,
  partitionShards,
  resolveImport,
  runnerEnv,
  scaleByLane,
  selectDirectTests,
  sourceScanTests,
} from "./ci-tests.mjs";

test("runs the upstream runner on the planned files with one retry unless configured", () => {
  const env = runnerEnv({ PATH: "/bin", PAPERCLIP_CI_TEST_SELECTION: "/tmp/x.json", PAPERCLIP_CI_SELECTION_HASH: "h" });
  assert.equal(env.PATH, "/bin");
  assert.equal(env.PAPERCLIP_CI_FULL, "1");
  assert.equal(env.PAPERCLIP_VITEST_RETRY, "1");
  assert.equal("PAPERCLIP_CI_TEST_SELECTION" in env, false);
  assert.equal("PAPERCLIP_CI_SELECTION_HASH" in env, false);
  assert.equal(runnerEnv({ PAPERCLIP_VITEST_RETRY: "0" }).PAPERCLIP_VITEST_RETRY, "0");
});

test("reads exclusion globs, skipping blank lines and comments", () => {
  assert.deepEqual(parseExclusions("# why\n\nserver/src/a.test.ts\n  # indented comment\nui/src/**/*.test.tsx\n"), [
    "server/src/a.test.ts",
    "ui/src/**/*.test.tsx",
  ]);
});

test("excludes exact paths and globs", () => {
  const patterns = ["server/src/a.test.ts", "ui/src/legacy/**"];
  assert.equal(isExcluded("server/src/a.test.ts", patterns), true);
  assert.equal(isExcluded("ui/src/legacy/deep/b.test.tsx", patterns), true);
  assert.equal(isExcluded("server/src/ab.test.ts", patterns), false);
});

test("parses the shard of a matrix job", () => {
  assert.deepEqual(parseShard("3/16"), { index: 2, count: 16 });
  assert.throws(() => parseShard("0/16"), /shard/);
  assert.throws(() => parseShard("17/16"), /shard/);
  assert.throws(() => parseShard("x"), /shard/);
});

test("a config, manifest, lockfile, workflow or test pipeline change selects the whole suite", () => {
  for (const file of [
    "package.json",
    "server/package.json",
    "pnpm-lock.yaml",
    "pnpm-workspace.yaml",
    "tsconfig.base.json",
    "server/tsconfig.json",
    "vitest.config.ts",
    "ui/vitest.config.ts",
    "ui/vite.config.ts",
    "ui/vitest.setup.ts",
    ".github/workflows/quality-release.yml",
    "scripts/microvac/ci-test-exclusions.txt",
    "scripts/microvac/ci-tests.mjs",
    "scripts/run-vitest-stable.mjs",
    "scripts/ci/vitest-workers.mjs",
    "scripts/general-server-shard.mjs",
    "scripts/general-server-shard-durations.json",
    "patches/postgres@3.4.9.patch",
  ]) {
    assert.ok(broadChangeReason(file), `${file} should select the whole suite`);
  }
  assert.ok(broadChangeReason("server/src/__tests__/setup-supertest.ts", ["server/src/__tests__/setup-supertest.ts"]));
  for (const file of ["server/src/microvac/kernel/start.ts", "ui/src/App.tsx", "doc/DEVELOPING.md", "server/src/config.ts"]) {
    assert.equal(broadChangeReason(file), null, `${file} should not select the whole suite`);
  }
});

const files = new Set([
  "server/src/services/a.ts",
  "server/src/services/b/index.ts",
  "server/src/services/c.tsx",
  "server/src/__tests__/a.test.ts",
  "ui/src/lib/util.ts",
  "packages/shared/package.json",
  "packages/shared/src/index.ts",
  "packages/shared/src/telemetry/index.ts",
  "packages/shared/src/constants.ts",
  "packages/legacy/package.json",
  "packages/legacy/src/index.ts",
  "packages/built/package.json",
  "packages/built/src/main.ts",
]);
const packages = new Map([
  ["@paperclipai/shared", { dir: "packages/shared", manifest: { exports: {
    ".": "./src/index.ts", "./telemetry": "./src/telemetry/index.ts", "./*": "./src/*.ts" } } }],
  ["@paperclipai/legacy", { dir: "packages/legacy", manifest: {} }],
  ["@paperclipai/built", { dir: "packages/built", manifest: { exports: { ".": { types: "./dist/main.d.ts", import: "./dist/main.js" } } } }],
]);
const context = { files, packages, aliases: [{ find: "@", replacement: "ui/src" }, { find: /^runner$/, replacement: "server/src/services/a.ts" }] };

test("resolves relative imports the way TypeScript ESM writes them", () => {
  const importer = "server/src/__tests__/a.test.ts";
  assert.equal(resolveImport("../services/a.js", importer, context), "server/src/services/a.ts");
  assert.equal(resolveImport("../services/a", importer, context), "server/src/services/a.ts");
  assert.equal(resolveImport("../services/b", importer, context), "server/src/services/b/index.ts");
  assert.equal(resolveImport("../services/c.js", importer, context), "server/src/services/c.tsx");
  assert.equal(resolveImport("../services/a.ts?raw", importer, context), "server/src/services/a.ts");
  assert.equal(resolveImport("../services/missing", importer, context), null);
});

test("resolves vite aliases and workspace package exports", () => {
  const importer = "ui/src/pages/x.test.tsx";
  assert.equal(resolveImport("@/lib/util", importer, context), "ui/src/lib/util.ts");
  assert.equal(resolveImport("runner", importer, context), "server/src/services/a.ts");
  assert.equal(resolveImport("@paperclipai/shared", importer, context), "packages/shared/src/index.ts");
  assert.equal(resolveImport("@paperclipai/shared/telemetry", importer, context), "packages/shared/src/telemetry/index.ts");
  assert.equal(resolveImport("@paperclipai/shared/constants", importer, context), "packages/shared/src/constants.ts");
  assert.equal(resolveImport("@paperclipai/legacy", importer, context), "packages/legacy/src/index.ts");
  assert.equal(resolveImport("@paperclipai/built", importer, context), "packages/built/src/main.ts");
  assert.equal(resolveImport("react", importer, context), null);
  assert.equal(resolveImport("node:fs", importer, context), null);
});

test("selects changed tests and tests that directly import a changed file, not the transitive closure", () => {
  const imports = new Map([
    ["server/src/__tests__/direct.test.ts", ["server/src/services/core.ts"]],
    ["server/src/__tests__/transitive.test.ts", ["server/src/services/uses-core.ts"]],
    ["server/src/__tests__/changed.test.ts", []],
    ["ui/src/other.test.tsx", ["ui/src/other.ts"]],
  ]);
  const selected = selectDirectTests({
    tests: [...imports.keys()],
    changed: ["server/src/services/core.ts", "server/src/__tests__/changed.test.ts", "server/src/__tests__/deleted.test.ts"],
    resolvedImportsOf: (file) => imports.get(file),
  });
  assert.deepEqual(selected, ["server/src/__tests__/changed.test.ts", "server/src/__tests__/direct.test.ts"]);
});

test("a source change also selects the tests that read the source files as text", () => {
  const listed = ["ui/src/lib/clipboard-usage.test.ts"];
  const tests = ["ui/src/lib/clipboard-usage.test.ts", "ui/src/other.test.tsx"];
  assert.deepEqual(sourceScanTests({ listed, tests, changed: ["ui/src/pages/Planning.manualPublication.tsx"] }), listed);
  assert.deepEqual(sourceScanTests({ listed, tests, changed: ["packages/microvac-home-overview/src/desk.js"] }), listed);
  assert.deepEqual(sourceScanTests({ listed, tests, changed: ["docs/microvac/GLOSSARY.md"] }), []);
  assert.throws(() => sourceScanTests({ listed: ["ui/src/gone.test.ts"], tests, changed: ["ui/src/a.ts"] }), /ui\/src\/gone\.test\.ts/);
});

test("every listed source scan test exists", () => {
  const root = fileURLToPath(new URL("../../", import.meta.url));
  const listed = parseExclusions(readFileSync(new URL("./ci-source-scan-tests.txt", import.meta.url), "utf8"));
  assert.ok(listed.length > 0);
  assert.deepEqual(listed.filter((file) => !existsSync(root + file)), []);
});

const owners = {
  serialized: new Set(["server/src/__tests__/issues-routes.test.ts"]),
  chat: new Set(["server/src/__tests__/chat-channels/slack.integration.test.ts"]),
  nativeRunner: new Set(["server/src/__tests__/dot-runner.test.ts"]),
  general: new Set(["server/src/services/a.test.ts", "server/scripts/x.test.mjs", "server/src/__tests__/dot-runner.test.ts"]),
};

test("assigns each test to the upstream lane that owns it", () => {
  assert.equal(laneOf({ project: "@paperclipai/server", file: "server/src/__tests__/dot-runner.test.ts" }, owners), "native-runner");
  assert.equal(laneOf({ project: "@paperclipai/server", file: "server/src/__tests__/issues-routes.test.ts" }, owners), "serialized");
  assert.equal(laneOf({ project: "@paperclipai/server", file: "server/src/__tests__/chat-channels/slack.integration.test.ts" }, owners), "general-chat");
  assert.equal(laneOf({ project: "@paperclipai/server", file: "server/scripts/x.test.mjs" }, owners), "general-server-without-chat");
  assert.equal(laneOf({ project: "@paperclipai/ui", file: "ui/src/a.test.tsx" }, owners), "general-workspaces-a");
  assert.equal(laneOf({ project: "paperclipai", file: "cli/src/a.test.ts" }, owners), "general-workspaces-a");
  assert.equal(laneOf({ project: "@paperclipai/db", file: "packages/db/src/a.test.ts" }, owners), "general-workspaces-c");
  assert.equal(laneOf({ project: "@microvac/plugin-blocked", file: "packages/microvac-blocked/src/a.test.ts" }, owners), "general-workspaces-b");
  assert.equal(laneOf({ project: "@microvac/plugin-pr-ci-monitor", file: "packages/microvac-pr-ci-monitor/test/agent-ci-guard.test.ts" }, owners), "general-workspaces-b");
  assert.throws(() => laneOf({ project: "@paperclipai/server", file: "server/src/orphan.test.ts" }, owners), /lane/);
  assert.throws(() => laneOf({ project: "@unknown/pkg", file: "packages/unknown/a.test.ts" }, owners), /project/);
});

function items(spec) {
  return spec.map(([file, lane, weight]) => ({ file, project: lane.startsWith("general-workspaces") ? "@paperclipai/ui" : "@paperclipai/server", lane, weight }));
}

test("splits tests into a deterministic, complete, non-overlapping cover balanced by duration", () => {
  const all = items([
    ["server/src/a.test.ts", "general-server-without-chat", 300],
    ["server/src/b.test.ts", "general-server-without-chat", 200],
    ["server/src/c.test.ts", "general-server-without-chat", 100],
    ["server/src/d.test.ts", "general-server-without-chat", 100],
  ]);
  const shards = partitionShards(all, 2, { weightOf: (item) => item.weight, laneStartup: 0 });
  assert.deepEqual(shards.map((shard) => shard.map((item) => item.file)), [
    ["server/src/a.test.ts", "server/src/d.test.ts"],
    ["server/src/b.test.ts", "server/src/c.test.ts"],
  ]);
  assert.deepEqual(partitionShards([...all].reverse(), 2, { weightOf: (item) => item.weight, laneStartup: 0 }), shards);
  assert.deepEqual(partitionShards([], 3, { weightOf: () => 1 }), [[], [], []]);
});

test("puts each lane's weights in the general server lane's unit", () => {
  const weightOf = scaleByLane((item) => item.weight, { "general-workspaces-a": 7.5, "general-server-without-chat": 1 });
  assert.equal(weightOf({ file: "ui/src/x.test.tsx", lane: "general-workspaces-a", weight: 100 }), 750);
  assert.equal(weightOf({ file: "server/src/a.test.ts", lane: "general-server-without-chat", weight: 100 }), 100);
  assert.equal(weightOf({ file: "server/src/s.test.ts", lane: "serialized", weight: 100 }), 100);
});

test("splits an underweighted lane once its scale shows its real cost", () => {
  const all = items([
    ["server/src/a.test.ts", "general-server-without-chat", 1000],
    ["server/src/b.test.ts", "general-server-without-chat", 1000],
    ...Array.from({ length: 20 }, (_, index) => [`ui/src/${String(index).padStart(2, "0")}.test.tsx`, "general-workspaces-a", 10]),
  ]);
  const uiShardCount = (scales) => partitionShards(all, 2, { weightOf: scaleByLane((item) => item.weight, scales), laneStartup: 0 })
    .filter((shard) => shard.some((item) => item.lane === "general-workspaces-a")).length;
  assert.equal(uiShardCount({}), 1);
  assert.equal(uiShardCount({ "general-workspaces-a": 10 }), 2);
});

test("keeps the small files of a lane together instead of starting that lane on every shard", () => {
  const all = items([
    ["server/src/a.test.ts", "general-server-without-chat", 1000],
    ["server/src/b.test.ts", "general-server-without-chat", 900],
    ["ui/src/x.test.tsx", "general-workspaces-a", 10],
    ["ui/src/y.test.tsx", "general-workspaces-a", 10],
    ["ui/src/z.test.tsx", "general-workspaces-a", 10],
  ]);
  const shards = partitionShards(all, 2, { weightOf: (item) => item.weight, laneStartup: 500 });
  const uiShards = shards.filter((shard) => shard.some((item) => item.lane === "general-workspaces-a"));
  assert.equal(uiShards.length, 1);
});

test("moves the files of a chunked lane in contiguous chunks", () => {
  const ui = items([1, 2, 3, 4, 5, 6].map((n) => [`ui/src/${n}.test.tsx`, "general-workspaces-a", 10]));
  const options = { weightOf: (item) => item.weight, laneStartup: 0, chunkedLanes: new Set(["general-workspaces-a"]) };
  assert.deepEqual(partitionShards(ui, 3, { ...options, chunkWeight: 25 }).map((shard) => shard.map((item) => item.file)), [
    ["ui/src/1.test.tsx", "ui/src/2.test.tsx"],
    ["ui/src/3.test.tsx", "ui/src/4.test.tsx"],
    ["ui/src/5.test.tsx", "ui/src/6.test.tsx"],
  ]);
  const all = [...ui, ...items([
    ["server/src/a.test.ts", "general-server-without-chat", 50],
    ["server/src/b.test.ts", "general-server-without-chat", 40],
    ["server/src/c.test.ts", "general-server-without-chat", 5],
    ["server/src/d.test.ts", "general-server-without-chat", 5],
  ])];
  const shards = partitionShards(all, 2, { ...options, chunkWeight: 100 });
  assert.equal(shards.filter((shard) => shard.some((item) => item.lane === "general-workspaces-a")).length, 1);
  assert.deepEqual(shards.flat().map((item) => item.file).sort(), all.map((item) => item.file).sort());
});

test("keeps a whole lane on one shard and charges its own startup cost", () => {
  const all = items([
    ["server/src/n1.test.ts", "native-runner", 40],
    ["server/src/n2.test.ts", "native-runner", 40],
    ["server/src/a.test.ts", "general-server-without-chat", 60],
    ["server/src/b.test.ts", "general-server-without-chat", 60],
  ]);
  const shards = partitionShards(all, 2, {
    weightOf: (item) => item.weight, laneStartup: (lane) => (lane === "native-runner" ? 100 : 0),
    wholeLanes: new Set(["native-runner"]),
  });
  assert.deepEqual(shards.map((shard) => shard.map((item) => item.file)), [
    ["server/src/n1.test.ts", "server/src/n2.test.ts"],
    ["server/src/a.test.ts", "server/src/b.test.ts"],
  ]);
});

test("spreads native Runner suites over shards once their build is cached", () => {
  const all = items([
    ["server/src/n1.test.ts", "native-runner", 200],
    ["server/src/n2.test.ts", "native-runner", 150],
    ["server/src/n3.test.ts", "native-runner", 40],
    ["server/src/a.test.ts", "general-server-without-chat", 60],
  ]);
  const shards = partitionShards(all, 3, { weightOf: (item) => item.weight });
  assert.deepEqual(shards.map((shard) => shard.map((item) => item.file)), [
    ["server/src/n1.test.ts"],
    ["server/src/n2.test.ts", "server/src/n3.test.ts"],
    ["server/src/a.test.ts"],
  ]);
});

test("runs native Runner suites in their own invocation of the general server group", () => {
  const head = "b".repeat(40);
  const runs = laneRuns([
    { file: "server/src/a.test.ts", project: "@paperclipai/server", lane: "general-server-without-chat" },
    { file: "server/src/__tests__/dot-runner.test.ts", project: "@paperclipai/server", lane: "native-runner" },
  ], head);
  assert.deepEqual(runs.map((run) => [run.lane, run.args, run.buildsRunner]), [
    ["general-server-without-chat", ["--mode", "general", "--group", "general-server-without-chat"], false],
    ["native-runner", ["--mode", "general", "--group", "general-server-without-chat"], true],
  ]);
  for (const run of runs) validateSelection(run.manifest, { head });
  assert.deepEqual(runs[1].manifest.lanes["general-server-without-chat"].shards, [{
    "@paperclipai/server": ["server/src/__tests__/dot-runner.test.ts"],
  }]);
});

test("builds one valid single-shard upstream selection per lane of a shard", () => {
  const head = "a".repeat(40);
  const runs = laneRuns([
    { file: "ui/src/x.test.tsx", project: "@paperclipai/ui", lane: "general-workspaces-a" },
    { file: "server/src/__tests__/issues-routes.test.ts", project: "@paperclipai/server", lane: "serialized" },
    { file: "cli/src/a.test.ts", project: "paperclipai", lane: "general-workspaces-a" },
    { file: "server/src/services/a.test.ts", project: "@paperclipai/server", lane: "general-server-without-chat" },
  ], head);
  assert.deepEqual(runs.map((run) => run.args), [
    ["--mode", "general", "--group", "general-server-without-chat"],
    ["--mode", "serialized"],
    ["--mode", "general", "--group", "general-workspaces-a"],
  ]);
  for (const run of runs) validateSelection(run.manifest, { head });
  assert.deepEqual(runs[2].manifest.lanes["general-workspaces-a"].shards, [{
    "@paperclipai/ui": ["ui/src/x.test.tsx"], paperclipai: ["cli/src/a.test.ts"],
  }]);
});
