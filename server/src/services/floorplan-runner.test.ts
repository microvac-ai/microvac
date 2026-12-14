import { describe, expect, it, vi } from "vitest";
import { runFloorplanGeneration, type FloorplanRunnerDeps } from "./floorplan-runner.js";

function makeDeps(overrides: Partial<FloorplanRunnerDeps> = {}): FloorplanRunnerDeps {
  return {
    execFile: vi.fn(async () => ({ stdout: "", stderr: "" })),
    readFile: vi.fn(async () => "<html>map</html>"),
    rm: vi.fn(async () => undefined),
    ...overrides,
  };
}

describe("floorplan runner (MON-1763)", () => {
  it("creates a disposable worktree, runs the plugin, reads its HTML output and cleans up", async () => {
    const calls: Array<{ command: string; args: string[]; cwd: string }> = [];
    const deps = makeDeps({
      execFile: vi.fn(async (command: string, args: string[], options: { cwd: string }) => {
        calls.push({ command, args, cwd: options.cwd });
        if (command === "git" && args[0] === "rev-parse") return { stdout: `${"a".repeat(40)}\n`, stderr: "" };
        return { stdout: "", stderr: "" };
      }),
    });

    const result = await runFloorplanGeneration({ repoPath: "/repos/naoki-card" }, deps);

    expect(result).toEqual({ ok: true, html: "<html>map</html>", commitSha: "a".repeat(40) });

    const worktreeAdd = calls.find(c => c.command === "git" && c.args[0] === "worktree" && c.args[1] === "add");
    expect(worktreeAdd?.cwd).toBe("/repos/naoki-card");
    const revParse = calls.find(c => c.command === "git" && c.args[0] === "rev-parse");
    const claudeRun = calls.find(c => c.command === "claude" && c.args[0] === "-p");
    expect(claudeRun?.args).toEqual(["-p", "Make me a floorplan of this app.", "--dangerously-skip-permissions"]);
    // Claude runs inside the disposable worktree, not the operator's base repo.
    expect(claudeRun?.cwd).toBe(revParse?.cwd);
    expect(claudeRun?.cwd).not.toBe("/repos/naoki-card");
    const worktreeRemove = calls.find(c => c.command === "git" && c.args[0] === "worktree" && c.args[1] === "remove");
    expect(worktreeRemove?.cwd).toBe("/repos/naoki-card");
    expect(deps.rm).toHaveBeenCalled();
  });

  it("refuses with worktree_unavailable when the git worktree cannot be created, without running claude", async () => {
    const deps = makeDeps({
      execFile: vi.fn(async (command: string, args: string[]) => {
        if (command === "git" && args[0] === "worktree" && args[1] === "add") throw new Error("fatal: not a git repository");
        return { stdout: "", stderr: "" };
      }),
    });

    const result = await runFloorplanGeneration({ repoPath: "/repos/not-a-repo" }, deps);
    expect(result).toEqual({ ok: false, reason: "worktree_unavailable", detail: expect.stringContaining("not a git repository") });
    expect(deps.readFile).not.toHaveBeenCalled();
  });

  it("refuses with claude_cli_failed when the plugin run itself errors, and still cleans up the worktree", async () => {
    const deps = makeDeps({
      execFile: vi.fn(async (command: string, args: string[]) => {
        if (command === "claude" && args[0] === "-p") throw new Error("claude: command exited with code 1");
        if (command === "git" && args[0] === "rev-parse") return { stdout: `${"b".repeat(40)}\n`, stderr: "" };
        return { stdout: "", stderr: "" };
      }),
    });

    const result = await runFloorplanGeneration({ repoPath: "/repos/naoki-card" }, deps);
    expect(result).toEqual({ ok: false, reason: "claude_cli_failed", detail: expect.stringContaining("exited with code 1") });
    expect(deps.execFile).toHaveBeenCalledWith("git", expect.arrayContaining(["remove"]), expect.anything());
  });

  it("refuses with floorplan_output_missing when the plugin ran but produced no floorplan/index.html", async () => {
    const deps = makeDeps({
      execFile: vi.fn(async (command: string, args: string[]) => {
        if (command === "git" && args[0] === "rev-parse") return { stdout: `${"c".repeat(40)}\n`, stderr: "" };
        return { stdout: "", stderr: "" };
      }),
      readFile: vi.fn(async () => {
        throw new Error("ENOENT: no such file or directory");
      }),
    });

    const result = await runFloorplanGeneration({ repoPath: "/repos/naoki-card" }, deps);
    expect(result).toEqual({ ok: false, reason: "floorplan_output_missing", detail: expect.stringContaining("ENOENT") });
  });

  it("tolerates a plugin install call that errors (already installed) and still runs the generation", async () => {
    const deps = makeDeps({
      execFile: vi.fn(async (command: string, args: string[]) => {
        if (command === "claude" && args[0] === "plugin") throw new Error("already installed");
        if (command === "git" && args[0] === "rev-parse") return { stdout: `${"d".repeat(40)}\n`, stderr: "" };
        return { stdout: "", stderr: "" };
      }),
    });

    const result = await runFloorplanGeneration({ repoPath: "/repos/naoki-card" }, deps);
    expect(result).toEqual({ ok: true, html: "<html>map</html>", commitSha: "d".repeat(40) });
  });
});
