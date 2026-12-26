// Proves that each blocking rule fails on a violation and accepts the correct code.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test, { after } from "node:test";
import { ESLint } from "eslint";
import { measureFile } from "./debt.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = mkdtempSync(join(tmpdir(), "microvac-quality-"));
after(() => rmSync(root, { recursive: true, force: true }));

const M = "modules/watchdog";
const L = "modules/agent-lifecycle";
const TX = "services/agent-configuration-transaction.ts";
// [importing file, imported path, rule that must fail or null]
const imports = [
  [`${M}/domain/a.ts`, "drizzle-orm", "domain-no-database"],
  [`${M}/domain/b.ts`, "@paperclipai/db", "domain-no-database"],
  [`${M}/domain/c.ts`, "node:fs", "domain-no-node-runtime"],
  [`${M}/domain/d.ts`, "../../../services/example.js", "domain-no-outer-layer"],
  [`${M}/domain/e.ts`, "../application/run.js", "domain-no-outer-layer"],
  [`${M}/domain/f.ts`, "./policy.js", null],
  [`${M}/application/a.ts`, "@paperclipai/db", "application-no-database"],
  [`${M}/application/b.ts`, "../adapters/postgres.js", "application-no-outer-layer"],
  [`${M}/application/c.ts`, "../../../services/example.js", "application-no-outer-layer"],
  [`${M}/application/d.ts`, "../../../errors.js", "application-no-http-errors"],
  [`${M}/application/e.ts`, "../domain/policy.js", null],
  [`${M}/adapters/a.ts`, "drizzle-orm", null],
  [`${M}/adapters/b.ts`, "../../agent-lifecycle/adapters/records.js", "module-entry-point-between-modules"],
  ["services/a.ts", "../modules/watchdog/application/run.js", "module-entry-point-from-outside"],
  ["services/b.ts", "../modules/watchdog/index.js", null],
  ["routes/a.ts", "../modules/watchdog/company-deletion.js", "company-deletion-entry-point"],
  ["services/company-deletion.ts", "../modules/watchdog/company-deletion.js", null],
  ["routes/b.ts", "../modules/agent-lifecycle/configuration.js", "configuration-entry-point"],
  [TX, "../modules/agent-lifecycle/configuration.js", null],
  ["services/c.ts", "./agent-configuration-transaction.js", "configuration-transaction-callers"],
  ["services/secret-proposals.ts", "./agent-configuration-transaction.js", null],
  [`${L}/index.ts`, "../../services/example.js", "agent-lifecycle-uses-ports"],
  [`${L}/adapters/x.ts`, "../../../services/example.js", "agent-lifecycle-uses-ports"],
];

test("dependency-cruiser enforces the module boundaries", () => {
  const write = (path, text = "export const x = 1;\n") => {
    const file = join(root, "server/src", path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
  };
  for (const path of ["services/example.ts", "errors.ts", `${M}/index.ts`, `${M}/company-deletion.ts`, `${M}/domain/policy.ts`,
    `${M}/application/run.ts`, `${M}/adapters/postgres.ts`, `${L}/configuration.ts`, `${L}/adapters/records.ts`]) write(path);
  for (const [file, target] of imports) write(file, `import { x } from "${target}";\nexport type T = typeof x;\n`);

  const run = spawnSync(join(here, "node_modules/.bin/depcruise"),
    ["--config", join(here, "dependency-cruiser.cjs"), "--output-type", "json", "server/src"], { cwd: root, encoding: "utf8" });
  assert.ok(run.stdout, run.stderr);
  const found = JSON.parse(run.stdout).summary.violations.map((v) => [v.from.replace("server/src/", ""), v.rule.name]);
  const expected = imports.filter(([, , rule]) => rule).map(([file, , rule]) => [file, rule]);
  assert.deepEqual(found.sort(), expected.sort());
});

test("dependency-cruiser reports the plugin boundaries in analysis", () => {
  const dir = mkdtempSync(join(tmpdir(), "microvac-plugins-"));
  try {
    const cases = [
      ["packages/microvac-a/src/a.ts", "drizzle-orm", "plugin-no-core-internals"],
      ["packages/microvac-a/src/b.ts", "@paperclipai/db", "plugin-no-core-internals"],
      ["packages/microvac-a/src/c.ts", "../../../server/src/services/example.js", "plugin-no-core-internals"],
      ["packages/microvac-a/src/d.ts", "../../microvac-b/src/index.js", "plugin-no-undeclared-plugin"],
      ["packages/microvac-a/src/e.ts", "./rules.js", null],
      ["packages/microvac-a/src/f.ts", "@paperclipai/shared", null],
      ["server/src/services/a.ts", "@microvac/plugin-a", "core-no-plugin"],
      ["server/src/microvac/kernel/a.ts", "@microvac/plugin-a", null],
      ["server/src/app.ts", "./microvac/publications/routes.js", "plugin-code-in-server"],
      ["server/src/microvac/publications/b.ts", "./routes.js", null],
    ];
    const write = (path, text) => {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), text);
    };
    for (const path of ["server/src/services/example.ts", "server/src/microvac/publications/routes.ts", "packages/microvac-a/src/rules.ts", "packages/microvac-b/src/index.ts"])
      write(path, "export const x = 1;\n");
    for (const [file, target] of cases) write(file, `import { x } from "${target}";\nexport const y = x;\n`);
    const run = spawnSync(join(here, "node_modules/.bin/depcruise"),
      ["--config", join(here, "dependency-cruiser.analysis.cjs"), "--output-type", "json", "server/src", "packages/microvac-a", "packages/microvac-b"],
      { cwd: dir, encoding: "utf8" });
    assert.ok(run.stdout, run.stderr);
    const found = JSON.parse(run.stdout).summary.violations.map((v) => [v.from, v.rule.name]);
    assert.deepEqual(found.sort(), cases.filter(([, , rule]) => rule).map(([file, , rule]) => [file, rule]).sort());
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

const eslint = new ESLint({ cwd: join(here, "../.."), overrideConfigFile: join(here, "eslint.config.mjs"), allowInlineConfig: false });
async function lifecycleErrors(body, filePath = "server/src/services/example.ts", name = "agents") {
  const [result] = await eslint.lintText(`import { ${name} } from "@paperclipai/db";\n${body}\n`, { filePath });
  return result.messages.filter((m) => m.severity === 2 && m.ruleId === "no-restricted-syntax").length;
}

test("only agent-lifecycle creates, deletes or reconfigures an agent", async () => {
  for (const body of [
    "db.insert(agents).values(input)",
    "db.delete(agents).where(eq(agents.id, id))",
    "db.update(agents).set({ pauseReason })",
    'db.update(agents).set({ lifecycleState: "ready" }).where(eq(agents.id, id))',
    "db.update(agents).set({ ...(x ? { adapterConfig: y } : {}) })",
    "// eslint-disable-next-line no-restricted-syntax\ndb.delete(agents)",
  ]) assert.equal(await lifecycleErrors(body), 1, body);
  for (const field of ["adapterType", "adapterConfig", "runtimeConfig", "defaultEnvironmentId"])
    assert.equal(await lifecycleErrors(`db.update(agents).set({ ${field}: value })`), 1, field);
  assert.equal(await lifecycleErrors("db.update(agents).set({ name })"), 0);
  assert.equal(await lifecycleErrors("db.delete(agents)", "server/src/modules/agent-lifecycle/adapters/records.ts"), 0);
});

test("the agents table keeps a name that the rules recognize", async () => {
  assert.equal(await lifecycleErrors("db.select().from(records)", undefined, "agents as records"), 1);
  assert.equal(await lifecycleErrors("db.delete(agentsTable)", undefined, "agents as agentsTable"), 1);
});

test("an execution status write requires a ready agent", async () => {
  assert.equal(await lifecycleErrors('db.update(agents).set({ status: "idle" })'), 1);
  assert.equal(await lifecycleErrors('db.update(agents).set({ status: "idle" }).where(eq(agents.id, id))'), 1);
  assert.equal(await lifecycleErrors('db.update(agents).set({ status: "idle" }).where(and(eq(agents.id, id), eq(agents.lifecycleState, "ready"))).returning()'), 0);
});

test("the offline seed copy can disable timers only", async () => {
  const file = "cli/src/commands/worktree.ts";
  assert.equal(await lifecycleErrors("db.update(agents).set({ runtimeConfig })", file), 0);
  assert.equal(await lifecycleErrors('db.update(agents).set({ lifecycleState: "ready" })', file), 1);
});

// The frozen problems are counted per file: a new file has none, so its first problem fails.
const lines = (count) => Array.from({ length: count }, (_, i) => `  use(${i});`).join("\n");
const branches = (count) => Array.from({ length: count }, (_, i) => `  if (x === ${i}) use(${i});`).join("\n");
for (const { rule, bad, good } of [
  {
    rule: "sonarjs/cognitive-complexity",
    bad: { code: `export function f(x) {\n${branches(16)}\n}` },
    good: { code: `export function f(x) {\n${branches(15)}\n}` },
  },
  {
    rule: "max-lines-per-function",
    bad: { code: `export function f() {\n${lines(99)}\n}` },
    good: { code: `export function f() {\n${lines(98)}\n}` },
  },
  { rule: "max-lines", bad: { code: lines(501) }, good: { code: lines(500) } },
  {
    rule: "check-file/filename-blocklist",
    bad: { code: "export const x = 1;", filePath: "server/src/services/new-example.ts" },
    good: { code: "export const x = 1;", filePath: "server/src/modules/example/index.ts" },
  },
]) {
  test(`${rule} blocks a new problem`, async () => {
    const errors = async ({ code, filePath = "server/src/modules/example/new-example.ts" }) => {
      const [result] = await eslint.lintText(`${code}\n`, { filePath });
      return result.messages.filter((m) => m.severity === 2).map((m) => m.ruleId);
    };
    assert.deepEqual(await errors(bad), [rule]);
    assert.deepEqual(await errors(good), []);
  });
}

test("the debt counts the lines of the reported functions, once each", async () => {
  const measure = async (code, filePath = "server/src/modules/example/new-example.ts") => {
    const [result] = await eslint.lintText(code, { filePath });
    return measureFile(code, filePath, result.messages);
  };
  const nested = `export function outer() {\n  // comment\n\n  const inner = () => {\n${lines(120)}\n  };\n  inner();\n}\n`;
  assert.deepEqual(await measure(nested), { long: { count: 2, lines: 125 }, complex: { count: 0, lines: 0 }, code: 125 });

  const method = `export class A {\n  run(x) {\n${branches(16)}\n  }\n  other() {\n    use(1);\n  }\n}\n`;
  assert.deepEqual(await measure(method), { long: { count: 0, lines: 0 }, complex: { count: 1, lines: 18 }, code: 23 });

  assert.deepEqual(await measure("export const x = 1;\n"), { long: { count: 0, lines: 0 }, complex: { count: 0, lines: 0 }, code: 1 });
});
