// Floorplan generation runner (MON-1763): the thin integration itself.
//
// This runs the real, unmodified Floorplan Claude Code plugin
// (https://github.com/haydenschmitty/floorplan) against a disposable git
// worktree of the target project's repository, exactly as its own docs
// describe (marketplace add, plugin install, then ask for a floorplan).
// There is no sandbox, no isolated executor and no egress filtering: per
// Antoine's decision (14/12, skill `third-party-tool-integration`), a
// verified-reputable third-party tool on a mono-operator instance is trusted
// like any tool the operator would run themselves. The worktree is "jetable"
// hygiene only — Floorplan's own output (`floorplan/`) must never land in a
// commit — not a security boundary.
import { execFile as execFileCb } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";

const execFileAsync = promisify(execFileCb);

export interface FloorplanRunnerDeps {
  execFile: (command: string, args: string[], options: { cwd: string; timeout?: number; maxBuffer?: number }) => Promise<{ stdout: string; stderr: string }>;
  readFile: (filePath: string) => Promise<string>;
  rm: (targetPath: string) => Promise<void>;
}

function defaultDeps(): FloorplanRunnerDeps {
  return {
    execFile: (command, args, options) => execFileAsync(command, args, options),
    readFile: (filePath) => fs.readFile(filePath, "utf8"),
    rm: (targetPath) => fs.rm(targetPath, { recursive: true, force: true }),
  };
}

export type FloorplanRunResult =
  | { ok: true; html: string; commitSha: string }
  | { ok: false; reason: string; detail: string };

/** Overridable for tests and for an operator whose `claude` binary lives elsewhere. */
function resolveClaudeCommand(): string {
  return process.env.PAPERCLIP_FLOORPLAN_CLAUDE_COMMAND?.trim() || "claude";
}

/** 20 minutes: a small app maps in a few minutes per Floorplan's own docs; large apps longer. Overridable for tests. */
function resolveTimeoutMs(): number {
  const raw = Number(process.env.PAPERCLIP_FLOORPLAN_TIMEOUT_MS);
  return Number.isFinite(raw) && raw > 0 ? raw : 20 * 60 * 1000;
}

async function runIgnoringFailure(fn: () => Promise<unknown>): Promise<void> {
  try {
    await fn();
  } catch {
    // Best-effort: plugin marketplace add/install is idempotent and a repeat
    // call commonly errors ("already installed"); worktree cleanup must not
    // throw over an already-removed path either way.
  }
}

function errorDetail(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Runs Floorplan on `repoPath` (an existing local clone/checkout) and returns
 * the generated map's single self-contained HTML file. Exactly one attempt;
 * the caller decides how to store ok/refused outcomes.
 */
export async function runFloorplanGeneration(
  options: { repoPath: string },
  deps: FloorplanRunnerDeps = defaultDeps(),
): Promise<FloorplanRunResult> {
  const claude = resolveClaudeCommand();
  const worktreePath = path.join(os.tmpdir(), `floorplan-${randomUUID()}`);

  try {
    await deps.execFile("git", ["worktree", "add", "--detach", worktreePath, "HEAD"], { cwd: options.repoPath });
  } catch (error) {
    return { ok: false, reason: "worktree_unavailable", detail: errorDetail(error) };
  }

  try {
    let commitSha: string;
    try {
      const commit = await deps.execFile("git", ["rev-parse", "HEAD"], { cwd: worktreePath });
      commitSha = commit.stdout.trim();
    } catch (error) {
      return { ok: false, reason: "commit_unresolvable", detail: errorDetail(error) };
    }

    // Install the plugin as its own docs describe. Idempotent by design on
    // Floorplan's side; a repeat call erroring (e.g. "already installed") is
    // not fatal, so failures here are swallowed rather than refusing the run.
    await runIgnoringFailure(() =>
      deps.execFile(claude, ["plugin", "marketplace", "add", "haydenschmitty/floorplan"], { cwd: worktreePath }),
    );
    await runIgnoringFailure(() =>
      deps.execFile(claude, ["plugin", "install", "floorplan@floorplan"], { cwd: worktreePath }),
    );

    try {
      await deps.execFile(
        claude,
        ["-p", "Make me a floorplan of this app.", "--dangerously-skip-permissions"],
        { cwd: worktreePath, timeout: resolveTimeoutMs(), maxBuffer: 32 * 1024 * 1024 },
      );
    } catch (error) {
      return { ok: false, reason: "claude_cli_failed", detail: errorDetail(error) };
    }

    let html: string;
    try {
      html = await deps.readFile(path.join(worktreePath, "floorplan", "index.html"));
    } catch (error) {
      return { ok: false, reason: "floorplan_output_missing", detail: errorDetail(error) };
    }

    return { ok: true, html, commitSha };
  } finally {
    // Floorplan's own output never belongs in a commit (hygiene, not a
    // security boundary): the worktree is removed unconditionally.
    await runIgnoringFailure(() => deps.execFile("git", ["worktree", "remove", "--force", worktreePath], { cwd: options.repoPath }));
    await runIgnoringFailure(() => deps.rm(worktreePath));
  }
}
