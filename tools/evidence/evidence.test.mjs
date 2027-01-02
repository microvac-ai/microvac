// Shows that the evidence finds every surprise, in both directions, and that a missing result is never "no change".
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test, { after, describe } from "node:test";
import { argumentsOf, parseAnnouncement, parseCaseFile, positionsOf } from "./cases.mjs";
import { compareBehaviour, differences, summarize } from "./compare.mjs";
import { drawEvidence } from "./draw.mjs";
import { collectEvidence } from "./evidence.mjs";
import { read, write } from "./values.mjs";

const axis = (name, ...labels) => ({ name, values: labels.map((label, value) => ({ label, value })) });
const grid = { id: "stop", axes: [axis("hard stop", "on", "off"), axis("spend", "0 %", "50 %", "80 %", "90 %", "100 %")], draw: { as: "symbols", along: "spend" } };
const run = (results) => ({ status: "run", results });
const before = "....S" + ".....";
const compare = (next, announced) => compareBehaviour(grid, run([...before]), run([...next]), announced);
const change = (where, id = "a") => ({ id, text: id, behaviour: "stop", where });

describe("the comparison", () => {
  test("gives no line when nothing changes", () => {
    const result = compare(before);
    assert.deepEqual([result.status, result.changedCases, result.groups, result.surprises], ["compared", 0, [], []]);
  });

  test("gives one line for neighbours that change together", () => {
    const result = compare("..SSS" + ".....");
    assert.equal(result.groups.length, 1);
    assert.deepEqual(result.groups[0].cells, { "hard stop": ["on"], spend: ["80 %", "90 %"] });
    assert.deepEqual(result.groups[0].change, [{ path: "", before: ".", after: "S" }]);
  });

  test("gives one line when the same change is in every configuration", () => {
    assert.deepEqual(compare(".S..S" + ".S...").groups.map(({ cells, size }) => [cells, size]), [[{ "hard stop": ["on", "off"], spend: ["50 %"] }, 2]]);
  });

  test("keeps two different changes apart, the larger one first", () => {
    assert.deepEqual(compare("W.SSS" + ".....").groups.map(({ size }) => size), [2, 1]);
  });

  test("calls a change that nobody announced a surprise", () => {
    assert.deepEqual(compare("...SS" + ".....").surprises, [{ kind: "not_announced", group: 0, cases: 1 }]);
  });

  test("calls an announced change that does not appear a surprise", () => {
    assert.deepEqual(compare(before, [change({})]).surprises, [{ kind: "announced_without_effect", change: "a" }]);
  });

  test("has no surprise when the announced change appears", () => {
    assert.deepEqual(compare("...SS" + ".....", [change({ "hard stop": ["on"] })]).surprises, []);
  });

  test("separates the announced part of a change from the rest", () => {
    const result = compare("...SS" + "...S.", [change({ "hard stop": ["on"] })]);
    assert.deepEqual(result.groups.map(({ announcedBy }) => announcedBy), [["a"], []]);
    assert.deepEqual(result.surprises, [{ kind: "not_announced", group: 1, cases: 1 }]);
  });

  test("never says that a version that did not run has no change", () => {
    const result = compareBehaviour(grid, { status: "not_run", reason: "no file." }, run([...before]), [change({})]);
    assert.deepEqual([result.status, result.reason, result.surprises, result.notChecked], ["not_compared", "before: no file.", [], ["a"]]);
    assert.equal(result.changedCases, undefined);
    const summary = summarize([result], [change({}), { id: "b", behaviour: null }]);
    assert.deepEqual([summary.notCompared, summary.comparedCases, summary.notChecked], [1, 0, ["b", "a"]]);
  });

  test("refuses an incomplete list of results", () => {
    assert.throws(() => compareBehaviour(grid, run(["."]), run(["."])), /number of results/);
  });

  test("counts the cases that give an error in both versions", () => {
    const error = run(Array(10).fill({ $threw: "bad input" }));
    assert.equal(compareBehaviour(grid, error, error).threwInBoth, 10);
  });

  test("does not compare a version where every case gives an error: the inputs do not fit it", () => {
    const error = run(Array(10).fill({ $threw: "items.filter is not a function" }));
    const result = compareBehaviour(grid, error, run([...before]), [change({})]);
    assert.deepEqual([result.status, result.groups, result.surprises, result.notChecked], ["not_compared", [], [], ["a"]]);
    assert.match(result.reason, /^before: every case gives an error \(items\.filter is not a function\)/);
  });

  test("on a curve, points that move together are one line", () => {
    const curve = { ...grid, draw: { as: "curve", along: "spend" } };
    const result = compareBehaviour(curve, run([1, 2, 3, 4, 5, 1, 2, 3, 4, 5]), run([1, 2, 4, 6, 8, 1, 2, 3, 4, 5]));
    assert.deepEqual(result.groups.map(({ size }) => size), [3]);
  });

  test("names only the part of a result that changes", () => {
    assert.deepEqual(differences({ a: 1, b: { c: [1, 2] } }, { a: 1, b: { c: [1, 3] } }), [{ path: "b.c[1]", before: 2, after: 3 }]);
    assert.deepEqual(differences({ a: 1 }, {}), [{ path: "a", before: 1 }]);
    assert.deepEqual(differences({ $date: "x" }, { $date: "y" }), [{ path: "", before: { $date: "x" }, after: { $date: "y" } }]);
  });
});

const behaviour = {
  id: "double", title: "Double", modules: ["src/rule.ts"], functions: ["double"], draw: { as: "curve", along: "n" },
  axes: [{ name: "n", values: [1, 2, 3].map((value) => ({ label: String(value), value })) }], args: [{ $axis: "n" }],
};
const caseFile = (over = {}) => ({ version: 1, title: "Rules", behaviours: [{ ...behaviour, ...over }] });

describe("a case file", () => {
  test("gives the arguments of every combination", () => {
    const [parsed] = parseCaseFile(caseFile({ axes: [...behaviour.axes, axis("m", "x", "y")], args: [{ n: { $axis: "n" } }, [{ $axis: "m" }]] })).behaviours;
    assert.equal(positionsOf(parsed.axes).length, 6);
    assert.deepEqual(argumentsOf(parsed)[1], [{ n: 1 }, [1]]);
  });

  test("cannot hold an expected result", () => {
    assert.throws(() => parseCaseFile(caseFile({ expected: 2 })), /unknown key "expected"/);
    assert.throws(() => parseCaseFile(caseFile({ axes: undefined, args: undefined, draw: { as: "table" }, cases: [{ label: "a", args: [1], result: 2 }] })), /unknown key "result"/);
  });

  test("names the mistake", () => {
    assert.throws(() => parseCaseFile(caseFile({ draw: { as: "curve", along: "m" } })), /"along" must name an axis/);
    assert.throws(() => argumentsOf(parseCaseFile(caseFile({ args: [{ $axis: "m" }] })).behaviours[0]), /axis "m", which does not exist/);
    const { behaviours } = parseCaseFile(caseFile());
    const announce = (over) => parseAnnouncement({ version: 1, source: "x", changes: [{ id: "a", text: "a", behaviour: "double", ...over }] }, behaviours);
    assert.throws(() => announce({ behaviour: "triple" }), /no behaviour "triple"/);
    assert.throws(() => announce({ where: { n: ["9"] } }), /no value "9"/);
  });

  test("in the repository is valid", () => {
    const directory = new URL("./cases/", import.meta.url);
    const files = readdirSync(directory);
    assert.ok(files.length > 0);
    for (const file of files) parseCaseFile(JSON.parse(readFileSync(new URL(file, directory), "utf8"))).behaviours.forEach(argumentsOf);
  });
});

test("values that JSON cannot hold are kept", () => {
  const stored = { at: { $date: "2026-01-01T00:00:00.000Z" }, cents: { $bigint: "12" }, ids: { $set: [1] }, byId: { $map: [["a", 1]] }, rate: { $number: "NaN" }, none: { $undefined: true } };
  assert.deepEqual(write(read(stored)), stored);
  const cycle = {};
  cycle.self = cycle;
  assert.deepEqual(write(cycle), { self: { $unreadable: "cycle" } });
});

describe("two commits", () => {
  const repository = mkdtempSync(join(tmpdir(), "microvac-evidence-test-"));
  after(() => rmSync(repository, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...args], { cwd: repository, encoding: "utf8" });
  const commit = (files) => {
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(repository, path)), { recursive: true });
      writeFileSync(join(repository, path), text);
    }
    git("add", "-A");
    git("commit", "-q", "-m", "x");
    return git("rev-parse", "HEAD").trim();
  };
  git("init", "-q");
  const shared = (factor) => ({
    "packages/shared/package.json": JSON.stringify({ name: "@t/shared", exports: { ".": { import: "./dist/index.js" } } }),
    "packages/shared/src/index.ts": `export const factor: number = ${factor};`,
  });
  const rule = (body, head = 'import { factor } from "@t/shared";') => ({ "src/rule.ts": `${head}\nexport function double(n: number) { ${body} }` });
  const empty = commit({ "README.md": "x" });
  const first = commit({ ...shared(2), ...rule("return n * factor;") });
  const collect = (base, head, over, changes = []) =>
    collectEvidence({ repository, base, head, caseFile: caseFile(over), announcement: { version: 1, source: "test", changes } });

  test("each version uses its own workspace packages", async () => {
    const evidence = await collect(first, commit(shared(3)));
    assert.deepEqual(evidence.behaviours[0].before.results, [2, 4, 6]);
    assert.deepEqual(evidence.behaviours[0].after.results, [3, 6, 9]);
    assert.equal(evidence.summary.surprises, 1);
    assert.match(drawEvidence(evidence), /SURPRISE, not announced\. 3 case\(s\): every case/);
  });

  test("a version without the file is not run, and the other one is drawn", async () => {
    const evidence = await collect(empty, first, {}, [{ id: "new", text: "A new rule.", behaviour: "double" }]);
    assert.equal(evidence.behaviours[0].before.status, "not_run");
    assert.deepEqual(evidence.summary.notChecked, ["new"]);
    const text = drawEvidence(evidence);
    assert.match(text, /NOT COMPARED\. before: no file src\/rule\.ts/);
    assert.match(text, /NOT CHECKED, no case shows it: A new rule\./);
    assert.match(text, /x = after/);
  });

  for (const [name, files, reason] of [
    ["a missing function", { "src/rule.ts": "export const other = 1;" }, /No matching export/],
    ["a package that is not installed", rule("return missing(n);", 'import missing from "not-installed";'), /"not-installed" \(imported by src\/rule\.ts\) is not installed/],
    ["an error at the import", rule("return n;", 'throw new Error("no database");'), /does not load: no database/],
    ["a result that is not stable", rule("return Math.random();", ""), /other results the second time/],
    ["a write outside its result", rule("return n;", 'import { writeFileSync } from "node:fs"; writeFileSync("x", "x");'), /does not load: .*restricted/],
  ]) {
    test(`${name} gives "not run" with the reason`, async () => {
      const { behaviours: [result] } = await collect(first, commit(files));
      assert.equal(result.status, "not_compared");
      assert.match(result.after.reason, reason);
    });
  }

  test("a package that is not installed does not matter when the cases do not use it", async () => {
    const head = commit(rule("return n;", 'import missing, { other } from "not-installed";\nexport const unused = () => [missing(), other()];'));
    assert.deepEqual((await collect(head, head)).behaviours[0].after.results, [1, 2, 3]);
  });

  test("a private function can run, and a service file without its imports that have an effect", async () => {
    const head = commit({
      "src/logger.ts": 'throw new Error("no logger"); export const logger = { info: (_: string) => {} };',
      "src/rule.ts": 'import { logger } from "./logger.js";\nfunction double(n: number) { return n * 2; }\nexport const service = () => logger.info("x");',
    });
    const { behaviours: [result] } = await collect(head, head);
    assert.deepEqual([result.after.results, result.after.onlyUsedImports], [[2, 4, 6], true]);
  });

  test("an exception is a result, and the clock is the same for both versions", async () => {
    const head = commit(rule('if (n === 2) throw new Error("no"); return Date.now();', ""));
    const { behaviours: [result] } = await collect(head, head);
    assert.deepEqual(result.after.results, [Date.parse("2026-01-15T12:00:00Z"), { $threw: "no" }, Date.parse("2026-01-15T12:00:00Z")]);
    assert.equal(result.threwInBoth, 1);
  });
});

// The first replay, done by hand on 2027-01-01: 400 cases, 4 changed, one configuration.
test("the replay of 22ce445e14 shows one line for its four cases", async () => {
  const cases = JSON.parse(readFileSync(new URL("./cases/budget-rules.json", import.meta.url), "utf8"));
  const announcement = {
    version: 1, source: "fix(budgets): do not warn when unpriced usage already stops the work",
    changes: [{
      id: "one-alert", text: "No warning when unpriced usage already stops the work.", behaviour: "stop-and-warning",
      where: { "hard stop": ["on"], "usage without a price": ["blocked"], "costs without a price": ["one"] },
    }],
  };
  const evidence = await collectEvidence({ base: "22ce445e14^", head: "22ce445e14", caseFile: cases, announcement });
  const [result] = evidence.behaviours;
  assert.deepEqual([result.cases, result.changedCases, result.groups.length, result.surprises], [400, 4, 1, []]);
  assert.deepEqual(result.groups[0].cells, {
    "hard stop": ["on"], "usage without a price": ["blocked"], "costs without a price": ["one"], warnings: ["on"], spend: ["80 %", "85 %", "90 %", "95 %"],
  });
  const text = drawEvidence(evidence);
  assert.match(text, /before {2}S{16}B{4}S{5}\n\s+after {3}S{25}\n/);
  assert.match(text, /spend: 80 % to 95 %: softIncidentDue true -> false/);
});
