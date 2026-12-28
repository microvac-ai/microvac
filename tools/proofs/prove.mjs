// Proves the `//@ ensures` contracts of the pure business rules with LemmaScript and Dafny (ADR 0045).
import { execFile, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, delimiter, dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "../..");
const DAFNY = {
  version: "4.11.0",
  file: "dafny-4.11.0-x64-ubuntu-22.04.zip",
  sha256: "a46a9ff7cdd720f7955854c78e95df13f4cfe6b80691b05f8654fe19e8267179",
};
/** These annotations make the prover trust something that nobody proved. */
const TRUSTED = /^\s*\/\/@\s*(assume|havoc|autohavoc|extern|impure|skip)\b/;

/** Reasons why a passing proof of this file would mean less than it says. */
export function weakPoints(source) {
  const problems = [];
  const lines = source.split("\n");
  lines.forEach((line, index) => {
    if (TRUSTED.test(line)) problems.push(`line ${index + 1}: "${line.trim()}" is trusted, not proved. Prove it or remove it.`);
    if (/^\s*(import|export)\b.*\bfrom\s*["']/.test(line)) problems.push(`line ${index + 1}: the prover trusts imported code. Pass the value as an argument.`);
  });
  const functions = source.split(/^(?=(?:export )?(?:async )?function )/m).slice(1);
  for (const text of functions) {
    const name = /function (\w+)/.exec(text)[1];
    if (!/^\s*\/\/@ verify\s*$/m.test(text)) problems.push(`${name}: no "//@ verify", so the prover skips it.`);
    if (!/^\s*\/\/@ ensures /m.test(text)) problems.push(`${name}: no "//@ ensures", so nothing is proved about its result.`);
  }
  if (functions.length === 0) problems.push("no function declaration to prove.");
  return problems;
}

async function dafnyDirectory() {
  if (process.env.DAFNY_HOME) return process.env.DAFNY_HOME;
  if (process.platform !== "linux" || process.arch !== "x64") {
    throw new Error(`Install Dafny ${DAFNY.version} and set DAFNY_HOME to its folder. The automatic download supports Linux x64 only.`);
  }
  const target = join(process.env.XDG_CACHE_HOME ?? join(homedir(), ".cache"), "microvac", `dafny-${DAFNY.version}`);
  if (existsSync(join(target, "dafny/dafny"))) return join(target, "dafny");
  const response = await fetch(`https://github.com/dafny-lang/dafny/releases/download/v${DAFNY.version}/${DAFNY.file}`);
  if (!response.ok) throw new Error(`Dafny download failed: HTTP ${response.status}`);
  const archive = Buffer.from(await response.arrayBuffer());
  const sha256 = createHash("sha256").update(archive).digest("hex");
  if (sha256 !== DAFNY.sha256) throw new Error(`Dafny download has the wrong checksum: ${sha256}`);
  mkdirSync(dirname(target), { recursive: true });
  const partial = mkdtempSync(`${target}-`);
  writeFileSync(join(partial, DAFNY.file), archive);
  execFileSync("unzip", ["-q", DAFNY.file], { cwd: partial });
  rmSync(join(partial, DAFNY.file));
  // The archive does not keep the execution permission.
  const solvers = join(partial, "dafny/z3/bin");
  for (const program of [join(partial, "dafny/dafny"), ...readdirSync(solvers).map((name) => join(solvers, name))]) chmodSync(program, 0o755);
  // Another run can have installed it in the meantime: keep the first one.
  if (existsSync(target)) rmSync(partial, { recursive: true });
  else renameSync(partial, target);
  return join(target, "dafny");
}

/** Generates the Dafny program from the TypeScript in a temporary folder and verifies it. */
export async function prove(file) {
  const weak = weakPoints(readFileSync(file, "utf8"));
  if (weak.length > 0) return { ok: false, output: weak.join("\n") };
  const directory = mkdtempSync(join(tmpdir(), "microvac-proof-"));
  try {
    writeFileSync(join(directory, "lemmascript.json"), JSON.stringify({ "run-log": false, "unread-annotations": "error" }));
    copyFileSync(file, join(directory, basename(file)));
    const env = { ...process.env, PATH: `${await dafnyDirectory()}${delimiter}${process.env.PATH}` };
    const run = await promisify(execFile)(join(here, "node_modules/.bin/lsc"), ["check", "--backend=dafny", basename(file)], { cwd: directory, env })
      .then((result) => ({ ...result, passed: true }), (error) => ({ stdout: error.stdout, stderr: `${error.stderr ?? ""}${error.message}`, passed: false }));
    const output = `${run.stdout ?? ""}${run.stderr ?? ""}`;
    return { ok: run.passed && /finished with [1-9]\d* verified, 0 errors/.test(output), output };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

function provedFiles() {
  const modules = join(root, "server/src/modules");
  return readdirSync(modules, { recursive: true })
    .map((path) => join(modules, path))
    .filter((path) => /\/domain\/[^/]+\.ts$/.test(path) && !path.endsWith(".test.ts"))
    .filter((path) => /^\/\/@ /m.test(readFileSync(path, "utf8").replace(/^\s+(?=\/\/@ )/gm, "")));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const files = provedFiles();
  let failed = files.length === 0;
  if (failed) console.error("No file with a contract was found.");
  for (const file of files) {
    const { ok, output } = await prove(file);
    console.log(`${ok ? "proved" : "NOT PROVED"}  ${relative(root, file)}  ${ok ? /\d+ verified/.exec(output)[0] : ""}`);
    if (!ok) console.error(`${output}\nWhy: this rule promises something that is false for some input, or that Dafny cannot prove.\nFix: correct the code. Change a contract only if the business rule changed. See ADR 0045.`);
    failed ||= !ok;
  }
  process.exitCode = failed ? 1 : 0;
}
