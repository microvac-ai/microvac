// Extracts one version of the repository and runs its functions, without an install and without a build.
import { execFile, execFileSync } from "node:child_process";
import { existsSync, globSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { isBuiltin } from "node:module";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { build } from "esbuild";

const here = dirname(fileURLToPath(import.meta.url));
const TIMEOUT_MS = 60_000;
const ENTRY = "__evidence_";
const MISSING = "EVIDENCE_MISSING_PACKAGE"; // runner.mjs reads this code.
const ASSETS = Object.fromEntries([".d.ts", ".map", ".css", ".svg", ".png", ".jpg", ".webp", ".woff2", ".md", ".glb"].map((extension) => [extension, "empty"]));

export function commitOf(repository, ref) {
  return execFileSync("git", ["rev-parse", "--verify", `${ref}^{commit}`], { cwd: repository, encoding: "utf8" }).trim();
}

/** The files of a commit in a folder. The working tree and the branches do not move. */
export function extract(repository, commit, directory) {
  mkdirSync(directory, { recursive: true });
  const archive = `${directory}.tar`;
  execFileSync("git", ["archive", "--format=tar", "-o", archive, commit], { cwd: repository });
  execFileSync("tar", ["-xf", archive, "-C", directory]);
  rmSync(archive);
}

/** The workspace packages of an extracted version: name -> { directory, exports }. */
function packagesOf(tree) {
  const packages = new Map();
  const visit = (directory, depth) => {
    const entries = readdirSync(directory, { withFileTypes: true });
    if (entries.some((entry) => entry.name === "package.json")) {
      const { name, exports, main } = JSON.parse(readFileSync(join(directory, "package.json"), "utf8"));
      if (name) packages.set(name, { directory, exports: exports ?? { ".": main ?? "./src/index.ts" } });
    }
    if (depth === 0) return;
    for (const entry of entries) if (entry.isDirectory() && entry.name !== "node_modules") visit(join(directory, entry.name), depth - 1);
  };
  visit(tree, 4);
  return packages;
}

const target = (entry) => (typeof entry === "string" ? entry : entry && target(entry.import ?? entry.default ?? entry.types));

/** The source file of a workspace import, also when the package exports its build. */
function workspaceFile({ directory, exports }, subpath) {
  const entries = typeof exports === "string" || !Object.keys(exports).some((key) => key.startsWith(".")) ? { ".": exports } : exports;
  const key = subpath ? `./${subpath}` : ".";
  const star = Object.keys(entries).find((candidate) => candidate.endsWith("/*") && key.startsWith(candidate.slice(0, -1)));
  const path = entries[key] ? target(entries[key]) : star && target(entries[star])?.replaceAll("*", key.slice(star.length - 1));
  if (!path) return null;
  const source = path.replace("./dist/", "./src/").replace(/(\.d\.ts|\.js)$/, "");
  return [path, `${source}.ts`, `${source}.tsx`].map((candidate) => join(directory, candidate)).find((candidate) => existsSync(candidate)) ?? null;
}

/** Many files import an optional package that the cases never use. It fails only when it is used. */
const missingPackage = (path) => `
  const fail = () => { throw Object.assign(new Error(${JSON.stringify(`the package "${path} is not installed.`)}), { code: "${MISSING}" }); };
  const get = (_, key) => (key === "__esModule" ? false : fail());
  // esbuild reads a named import from the prototype.
  const names = new Proxy({}, { get });
  module.exports = new Proxy(function () {}, { get, apply: fail, construct: fail, getPrototypeOf: () => names });`;

/** Vite replaces import.meta.glob("./x/*.json", { eager: true, import: "default" }) with the files. So do we. */
function withFiles(source, directory) {
  const imports = [];
  const body = source.replace(/import\.meta\.glob(?:<[^(]*>)?\(\s*"([^"]+)"\s*(?:,\s*(\{[^}]*\})\s*,?\s*)?\)/g, (_call, pattern, options = "") => {
    const entries = globSync(pattern, { cwd: directory }).sort().map((file) => {
      const path = JSON.stringify(`./${file}`);
      if (!/eager:\s*true/.test(options)) return `${path}: () => import(${path})`;
      const name = `__evidenceFile${imports.length}`;
      imports.push(`import * as ${name} from ${path};`);
      return `${path}: ${name}${/import:\s*"default"/.test(options) ? ".default" : ""}`;
    });
    return `({ ${entries.join(", ")} })`;
  });
  return `${imports.join("\n")}\n${body}`;
}

const DECLARATION = /^(?:export )?(?:async )?(?:function\*?|const|let) ([\w$]+)/gm;
const declares = (source, name) => [...source.matchAll(DECLARATION)].some((match) => match[1] === name);

/** A rule can be private in its file. The entry needs a name for it. */
const withNames = (source, functions) =>
  `${source}\nexport { ${functions.filter((name) => declares(source, name)).map((name) => `${name} as ${ENTRY}${name}`).join(", ")} };`;

/** Every import that the functions do not use is dropped, even if the import alone has an effect. */
function onlyUsedImports(bundle) {
  bundle.onResolve({ filter: /.*/ }, async ({ path, pluginData, ...args }) => {
    if (pluginData || args.kind !== "import-statement") return undefined;
    const found = await bundle.resolve(path, { ...args, pluginData: "used" });
    return found.errors.length > 0 ? undefined : { path: found.path, namespace: found.namespace, external: found.external, sideEffects: false };
  });
}

/** Workspace imports come from the extracted version. Other packages come from the installed repository. */
function resolver({ tree, repository, entry, functions, onlyUsed }) {
  const packages = packagesOf(tree);
  return {
    name: "version",
    setup(bundle) {
      if (onlyUsed) onlyUsedImports(bundle);
      const packageIn = async (places, args) => {
        for (const resolveDir of places) {
          const found = await bundle.resolve(args.path, { resolveDir, kind: args.kind, pluginData: "installed" });
          if (found.errors.length === 0) return found;
        }
        return { path: `${args.path}" (imported by ${relative(tree, args.importer)})`, namespace: MISSING };
      };
      bundle.onResolve({ filter: /^[^./]/ }, (args) => {
        const { path, resolveDir, pluginData } = args;
        // "@/" is a path alias of tsconfig.json.
        if (pluginData === "installed" || isBuiltin(path) || path.startsWith("@/")) return undefined;
        if (!resolveDir.startsWith(tree)) return packageIn([resolveDir], args);
        const [, name, subpath] = /^((?:@[^/]+\/)?[^/]+)(?:\/(.+))?$/.exec(path) ?? [];
        const workspace = packages.get(name);
        if (workspace) {
          const file = workspaceFile(workspace, subpath);
          return file ? { path: file } : { errors: [{ text: `the workspace package has no source for "${path}"` }] };
        }
        const installed = join(repository, relative(tree, resolveDir).split(sep).slice(0, 3).join(sep));
        // From "node_modules", esbuild ignores the "paths" of a tsconfig.json: they can name a file of types.
        const places = [installed, dirname(installed), dirname(dirname(installed)), repository].map((place) => join(place, "node_modules"));
        return packageIn(places.filter((place) => existsSync(place)), args);
      });
      bundle.onLoad({ filter: /.*/, namespace: MISSING }, ({ path }) => ({ contents: missingPackage(path) }));
      bundle.onLoad({ filter: /\.tsx?$/ }, ({ path }) => {
        if (!path.startsWith(tree)) return undefined;
        const source = readFileSync(path, "utf8");
        const contents = withFiles(path === entry ? withNames(source, functions) : source, dirname(path));
        return { contents, loader: path.endsWith("x") ? "tsx" : "ts" };
      });
    },
  };
}

async function bundleOf({ tree, repository, module, functions, outfile, onlyUsed }) {
  const entry = join(tree, module);
  const source = readFileSync(entry, "utf8");
  const names = functions.map((name) => (declares(source, name) ? `${ENTRY}${name} as ${name}` : name));
  await build({
    stdin: { contents: `export { ${names.join(", ")} } from ${JSON.stringify(`./${module}`)};`, resolveDir: tree, sourcefile: "evidence-entry.ts" },
    outfile, bundle: true, format: "esm", platform: "node", target: "node24", logLevel: "silent", jsx: "automatic", loader: ASSETS,
    define: { "import.meta.env": "{}" },
    banner: { js: 'import { createRequire as __evidenceRequire } from "node:module"; const require = __evidenceRequire(import.meta.url);' },
    plugins: [resolver({ tree, repository, entry, functions, onlyUsed })],
  });
}

async function runOnce({ tree, repository, module, functions, cases, now, onlyUsed }) {
  const work = mkdtempSync(`${tree}-run-`);
  const [bundle, request, result] = ["bundle.mjs", "request.json", "result.json"].map((name) => join(work, name));
  try {
    await bundleOf({ tree, repository, module, functions, outfile: bundle, onlyUsed });
  } catch (error) {
    const first = error.errors?.[0];
    const text = `${first?.text ?? error.message}${first?.location ? ` (${first.location.file})` : ""}`;
    return { status: "not_run", reason: `${module} does not compile alone: ${text.replaceAll(`${tree}/`, "")}.` };
  }
  writeFileSync(request, JSON.stringify({ functions, cases, now }));
  // The code of a version gets no secret, and it can write only its result.
  const permissions = ["--permission", `--allow-fs-read=${work}`, `--allow-fs-read=${here}`, `--allow-fs-write=${result}`];
  const failure = await promisify(execFile)(process.execPath, [...permissions, join(here, "runner.mjs"), bundle, request, result], {
    cwd: work, env: { PATH: process.env.PATH, TZ: "UTC" }, timeout: TIMEOUT_MS, maxBuffer: 50_000_000,
  }).then(() => null, (error) => (error.killed ? `no answer after ${TIMEOUT_MS / 1000} seconds.` : error.stderr?.trim().split("\n").at(-1) || error.message));
  if (!existsSync(result)) return { status: "not_run", reason: failure ?? "the process stopped without a result." };
  return JSON.parse(readFileSync(result, "utf8"));
}

/** Runs the cases of one behaviour on one extracted version. It always answers: results, or the reason why there are none. */
export async function runBehaviour({ tree, repository, behaviour, cases, now }) {
  const module = behaviour.modules.find((candidate) => existsSync(join(tree, candidate)));
  if (!module) return { status: "not_run", reason: `no file ${behaviour.modules.join(" or ")} in this version.` };
  const options = { tree, repository, module, functions: behaviour.functions, cases, now };
  const whole = await runOnce({ ...options, onlyUsed: false });
  if (whole.status === "run") return { module, ...whole };
  // A service file starts a logger or a database client. Its rules can often run without them.
  const used = await runOnce({ ...options, onlyUsed: true });
  return used.status === "run" ? { module, onlyUsedImports: true, ...used } : { module, ...whole };
}
