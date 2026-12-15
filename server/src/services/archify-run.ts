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
import { mkdir, mkdtemp, readFile, rm, stat } from "node:fs/promises";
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

    try {
      await deps.execFileImpl(
        "node",
        [archifyBin, "code-analysis", "prepare", worktreeDir, "--out", outDir, "--language", "ts"],
        { encoding: "utf8" },
      );
    } catch (err) {
      throw new ArchifyRunRefusalError("run_failed", (err as Error).message);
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
