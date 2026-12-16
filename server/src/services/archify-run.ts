/**
 * Archify as a thin plugin (MON-1762): run Archify's own documented CLI
 * (`archify code-analysis prepare <repo> --out <dir>`,
 * https://github.com/tt-a1i/archify) against a project workspace's local git
 * checkout, as-is, with no sandbox, no isolated executor and no per-company
 * trust gate. Antoine's 14/12 decision (skill `third-party-tool-integration`):
 * a thin integration trusts the tool to run like any other dependency; the
 * only isolation kept is a disposable git worktree so the run can never
 * leave anything in a commit of the real checkout.
 *
 * The verified release archive (sha256-pinned manifest in
 * `server/doc/archify-distribution/archive-files.json`, MON-1690) is
 * downloaded once per process and cached under the OS tmp dir; a corrupted
 * or mismatching download is refused rather than run.
 *
 * `server/doc/archify-distribution` (not a repo-root `doc/`) is deliberate:
 * `server/package.json`'s `files` ships it with the published
 * `@paperclipai/server` npm package, at the same two-levels-up path from
 * this module's own directory in both dev (`server/src/services/` ->
 * `server/`) and the installed package (`<pkg>/dist/services/` ->
 * `<pkg>/`). A repo-root `doc/` has no equivalent once published standalone
 * (MON-1762 follow-up: shipped without it, every production Archify run
 * refused with `distribution_fetch_failed`).
 */
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export const ARCHIFY_VERSION = "3.3.5";
const ARCHIFY_RELEASE_URL = `https://github.com/tt-a1i/archify/releases/download/v${ARCHIFY_VERSION}/archify.zip`;
const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const MANIFEST_PATH = path.join(PACKAGE_ROOT, "doc", "archify-distribution", "archive-files.json");
const INSTALL_ROOT = path.join(tmpdir(), "microvac-archify-runtime", ARCHIFY_VERSION);
const ARCHIFY_ENTRYPOINT = path.join(INSTALL_ROOT, "archify", "bin", "archify.mjs");

export type ArchifyRefusalReason =
  | "no_local_checkout"
  | "distribution_fetch_failed"
  | "distribution_hash_mismatch"
  | "worktree_failed"
  | "run_failed"
  | "html_missing";

export class ArchifyRunRefusalError extends Error {
  constructor(public readonly reason: ArchifyRefusalReason, public readonly detail: string) {
    super(`archify_run_${reason}: ${detail}`);
    this.name = "ArchifyRunRefusalError";
  }
}

interface ArchifyRunDeps {
  fetchImpl: typeof fetch;
  execFileImpl: typeof execFileAsync;
  /** Test-only: substitutes the installed `archify.mjs` path, skipping the
   * download+verify step entirely. Production never sets this. */
  archifyEntrypointOverride?: string;
}

const defaultDeps: ArchifyRunDeps = { fetchImpl: fetch, execFileImpl: execFileAsync };

async function sha256(filePath: string): Promise<string> {
  const content = await readFile(filePath);
  return createHash("sha256").update(content).digest("hex");
}

/** Downloads the pinned release archive once per process and verifies every
 * extracted file's hash against the manifest before trusting the binary. */
async function ensureArchifyInstalled(deps: ArchifyRunDeps): Promise<string> {
  if (deps.archifyEntrypointOverride) return deps.archifyEntrypointOverride;
  if (await stat(ARCHIFY_ENTRYPOINT).then(() => true).catch(() => false)) {
    return ARCHIFY_ENTRYPOINT;
  }

  const manifestRaw = await readFile(MANIFEST_PATH, "utf8").catch((err) => {
    throw new ArchifyRunRefusalError("distribution_fetch_failed", `manifest unreadable: ${(err as Error).message}`);
  });
  const manifest = JSON.parse(manifestRaw) as {
    source: string;
    sha256: string;
    files: Array<{ path: string; sha256: string; size: number }>;
  };
  if (manifest.source !== ARCHIFY_RELEASE_URL) {
    throw new ArchifyRunRefusalError(
      "distribution_hash_mismatch",
      `manifest pinned to ${manifest.source}, expected ${ARCHIFY_RELEASE_URL}`,
    );
  }

  const downloadDir = await mkdtemp(path.join(tmpdir(), "archify-download-"));
  const zipPath = path.join(downloadDir, "archify.zip");
  try {
    const response = await deps.fetchImpl(ARCHIFY_RELEASE_URL);
    if (!response.ok) {
      throw new ArchifyRunRefusalError(
        "distribution_fetch_failed",
        `GET ${ARCHIFY_RELEASE_URL} -> ${response.status}`,
      );
    }
    const bytes = Buffer.from(await response.arrayBuffer());
    const { writeFile } = await import("node:fs/promises");
    await writeFile(zipPath, bytes);

    const zipHash = await sha256(zipPath);
    if (zipHash !== manifest.sha256) {
      throw new ArchifyRunRefusalError(
        "distribution_hash_mismatch",
        `downloaded archive.zip hash ${zipHash} does not match pinned ${manifest.sha256}`,
      );
    }

    await mkdir(INSTALL_ROOT, { recursive: true });
    await deps.execFileImpl("unzip", ["-q", "-o", zipPath, "-d", INSTALL_ROOT], { encoding: "utf8" });

    for (const { path: relativePath, sha256: expectedHash } of manifest.files) {
      const absolutePath = path.join(INSTALL_ROOT, relativePath);
      const actualHash = await sha256(absolutePath).catch((err) => {
        throw new ArchifyRunRefusalError(
          "distribution_hash_mismatch",
          `${relativePath} unreadable after extraction: ${(err as Error).message}`,
        );
      });
      if (actualHash !== expectedHash) {
        throw new ArchifyRunRefusalError(
          "distribution_hash_mismatch",
          `${relativePath} hash ${actualHash} does not match pinned ${expectedHash}`,
        );
      }
    }
  } finally {
    await rm(downloadDir, { recursive: true, force: true });
  }

  return ARCHIFY_ENTRYPOINT;
}

/** Compiler options only TypeScript 7 (the native compiler) knows. Archify
 * 3.3.5 parses tsconfig files with its own TypeScript 5.6–6.0 SDK and refuses
 * the whole run on any unknown option (`extract/tsconfig-invalid`), so a
 * repository on TypeScript 7 (Microvac itself: `"checkers": 2`) could never
 * be analysed. They only tune the type checker's parallelism and have no
 * bearing on module resolution, so dropping them from the disposable
 * worktree's copies leaves the analysis unchanged. */
const TYPESCRIPT7_ONLY_COMPILER_OPTIONS = ["checkers", "builders", "singleThreaded"];
const TS7_ONLY_OPTION_LINE = new RegExp(
  `^[ \\t]*"(?:${TYPESCRIPT7_ONLY_COMPILER_OPTIONS.join("|")})"[ \\t]*:[^\\n]*\\n?`,
  "gm",
);

/** Removes TypeScript-7-only compiler options from the tracked tsconfig
 * files of the disposable worktree (never the real checkout). */
export async function stripTypeScript7OnlyCompilerOptions(
  worktreeDir: string,
  deps: Pick<ArchifyRunDeps, "execFileImpl">,
): Promise<string[]> {
  const { stdout } = await deps.execFileImpl(
    "git",
    ["-C", worktreeDir, "ls-files", "-z", "--", "tsconfig*.json", "**/tsconfig*.json", "jsconfig*.json", "**/jsconfig*.json"],
    { encoding: "utf8" },
  );
  const changed: string[] = [];
  for (const relativePath of String(stdout ?? "").split("\0").filter(Boolean)) {
    const absolutePath = path.join(worktreeDir, relativePath);
    const original = await readFile(absolutePath, "utf8").catch(() => null);
    if (original === null) continue;
    const stripped = original.replace(TS7_ONLY_OPTION_LINE, "");
    if (stripped !== original) {
      await writeFile(absolutePath, stripped, "utf8");
      changed.push(relativePath);
    }
  }
  return changed;
}

/** Archify reports why it refused as JSON diagnostics on stdout; the bare
 * `Command failed: …` message alone says nothing actionable. */
function describeRunFailure(err: unknown): string {
  const error = err as Error & { stdout?: string; stderr?: string };
  const messages: string[] = [];
  try {
    const parsed = JSON.parse(String(error.stdout ?? "")) as {
      diagnostics?: Array<{ code?: string; message?: string }>;
    };
    for (const diagnostic of parsed.diagnostics ?? []) {
      messages.push([diagnostic.code, diagnostic.message].filter(Boolean).join(": "));
    }
  } catch {
    // Not Archify's JSON output: fall back to the raw streams below.
  }
  if (!messages.length) {
    const raw = [error.stderr, error.stdout].map((s) => String(s ?? "").trim()).filter(Boolean).join("\n");
    if (raw) messages.push(raw.slice(0, 2000));
  }
  return [error.message.trim(), ...messages].join("\n");
}

/** Analysis scope Microvac passes to every run (`--config`). Archify embeds
 * every finding, task and snippet in one JSON string inside the HTML; on a
 * repository Microvac's size the defaults exceed V8's maximum string length
 * and the run dies with `internal/unclassified: Invalid string length`.
 * Leaving out tests/generated code and the per-function complexity rule (about
 * 2,500 of Microvac's findings) keeps the architecture view (module graph,
 * coupling, cycles) and brings the report to ~100 MB. */
export const MICROVAC_ARCHIFY_CONFIG = {
  schema_version: 1,
  exclude: [
    "**/node_modules/**", "**/dist/**", "**/build/**", "**/coverage/**", "**/.git/**",
    "**/*.d.ts", "**/test/**", "**/tests/**", "**/__tests__/**", "**/fixtures/**",
    "**/*.test.*", "**/*.spec.*", "**/*.stories.*", "**/storybook/**",
  ],
  ignore: ["complexity/function"],
};

export interface ArchifyRunResult {
  commitSha: string;
  html: string;
}

/** Runs Archify's code-analysis CLI, as documented, against a disposable git
 * worktree of `repoCwd` (its HEAD, detached) so the run can never leave
 * anything in a commit of the real checkout; the worktree is always removed. */
export async function runArchifyOnWorkspace(
  repoCwd: string,
  deps: ArchifyRunDeps = defaultDeps,
): Promise<ArchifyRunResult> {
  const archifyBin = await ensureArchifyInstalled(deps);

  const runRoot = await mkdtemp(path.join(tmpdir(), "archify-run-"));
  const worktreeDir = path.join(runRoot, "worktree");
  const outDir = path.join(runRoot, "out");
  try {
    try {
      await deps.execFileImpl(
        "git",
        ["-C", repoCwd, "worktree", "add", "--detach", worktreeDir, "HEAD"],
        { encoding: "utf8" },
      );
    } catch (err) {
      throw new ArchifyRunRefusalError("worktree_failed", (err as Error).message);
    }

    const { stdout: commitSha } = await deps.execFileImpl(
      "git",
      ["-C", worktreeDir, "rev-parse", "HEAD"],
      { encoding: "utf8" },
    );

    await stripTypeScript7OnlyCompilerOptions(worktreeDir, deps);
    const configPath = path.join(runRoot, "archify-config.json");
    await writeFile(configPath, `${JSON.stringify(MICROVAC_ARCHIFY_CONFIG, null, 2)}\n`, "utf8");

    try {
      await deps.execFileImpl(
        "node",
        [
          archifyBin, "code-analysis", "prepare", worktreeDir,
          "--out", outDir, "--language", "ts", "--config", configPath,
        ],
        { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
      );
    } catch (err) {
      throw new ArchifyRunRefusalError("run_failed", describeRunFailure(err));
    }

    const htmlPath = path.join(outDir, "analysis", "repo.analysis.html");
    const html = await readFile(htmlPath, "utf8").catch((err) => {
      throw new ArchifyRunRefusalError("html_missing", `${htmlPath}: ${(err as Error).message}`);
    });

    return { commitSha: commitSha.trim(), html };
  } finally {
    await deps.execFileImpl(
      "git",
      ["-C", repoCwd, "worktree", "remove", "--force", worktreeDir],
      { encoding: "utf8" },
    ).catch(() => undefined);
    await rm(runRoot, { recursive: true, force: true });
  }
}
