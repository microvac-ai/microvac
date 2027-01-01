// Shows a behaviour before and after a change (ADR 0046). See README.md.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { argumentsOf, parseAnnouncement, parseCaseFile } from "./cases.mjs";
import { compareBehaviour, summarize } from "./compare.mjs";
import { drawEvidence } from "./draw.mjs";
import { commitOf, extract, runBehaviour } from "./versions.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");

/** Runs the same cases on both commits. `repository` has the history and the installed packages. */
export async function collectEvidence({ repository = root, base, head, caseFile, announcement }) {
  const started = performance.now();
  const { title, now, behaviours } = parseCaseFile(caseFile);
  const announced = parseAnnouncement(announcement, behaviours);
  const commits = { base: commitOf(repository, base), head: commitOf(repository, head) };
  const directory = mkdtempSync(join(tmpdir(), "microvac-evidence-"));
  try {
    const trees = { base: join(directory, "base"), head: join(directory, "head") };
    extract(repository, commits.base, trees.base);
    extract(repository, commits.head, trees.head);
    const compared = [];
    for (const behaviour of behaviours) {
      const cases = argumentsOf(behaviour);
      const before = await runBehaviour({ tree: trees.base, repository, behaviour, cases, now });
      const after = await runBehaviour({ tree: trees.head, repository, behaviour, cases, now });
      const { id, axes, draw, functions } = behaviour;
      compared.push({ id, title: behaviour.title, functions, axes, draw, before, after, ...compareBehaviour(behaviour, before, after, announced.changes) });
    }
    return {
      format: "microvac-evidence", version: 1, title, ...commits, announcement: announced,
      summary: summarize(compared, announced.changes), behaviours: compared, milliseconds: Math.round(performance.now() - started),
    };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

const json = (path) => JSON.parse(readFileSync(path, "utf8"));

async function main() {
  const { values } = parseArgs({
    options: { cases: { type: "string" }, announced: { type: "string" }, base: { type: "string" }, head: { type: "string", default: "HEAD" }, json: { type: "string" } },
  });
  if (!values.cases || !values.base) throw new Error("Usage: node tools/evidence/evidence.mjs --cases <file> --base <commit> [--head <commit>] [--announced <file>] [--json <output>]");
  const announcement = values.announced ? json(values.announced) : { version: 1, source: "nothing announced", changes: [] };
  const evidence = await collectEvidence({ base: values.base, head: values.head, caseFile: json(values.cases), announcement });
  if (values.json) writeFileSync(values.json, `${JSON.stringify(evidence, null, 2)}\n`);
  process.stdout.write(drawEvidence(evidence));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
