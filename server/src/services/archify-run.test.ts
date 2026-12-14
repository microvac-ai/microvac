import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { ArchifyRunRefusalError, runArchifyOnWorkspace } from "./archify-run.js";

const FAKE_COMMIT = "f".repeat(40);

describe("runArchifyOnWorkspace (MON-1762: thin plugin, no sandbox)", () => {
  it("runs Archify's documented CLI against a disposable detached worktree and returns its HTML diagram", async () => {
    const execFileImpl = vi.fn(async (file: string, args: string[]) => {
      if (file === "git" && args.includes("rev-parse")) return { stdout: `${FAKE_COMMIT}\n`, stderr: "" };
      if (file === "node") {
        const outIdx = args.indexOf("--out");
        const outDir = args[outIdx + 1];
        await mkdir(path.join(outDir, "analysis"), { recursive: true });
        await writeFile(path.join(outDir, "analysis", "repo.analysis.html"), "<html>diagram</html>", "utf8");
      }
      return { stdout: "", stderr: "" };
    });

    const result = await runArchifyOnWorkspace("/repos/fixture", {
      fetchImpl: vi.fn() as unknown as typeof fetch,
      execFileImpl: execFileImpl as never,
      archifyEntrypointOverride: "/fake/archify/bin/archify.mjs",
    });

    expect(result.commitSha).toBe(FAKE_COMMIT);
    expect(result.html).toBe("<html>diagram</html>");

    const worktreeAddCall = execFileImpl.mock.calls.find((c) => c[1]?.includes("add"));
    expect(worktreeAddCall?.[1]).toEqual(expect.arrayContaining(["--detach"]));
    const worktreeRemoveCall = execFileImpl.mock.calls.find((c) => c[1]?.includes("remove"));
    expect(worktreeRemoveCall?.[1]).toEqual(expect.arrayContaining(["--force"]));
  });

  it("removes the disposable worktree even when the Archify run itself fails", async () => {
    const execFileImpl = vi.fn(async (file: string, args: string[]) => {
      if (file === "git" && args.includes("rev-parse")) return { stdout: `${FAKE_COMMIT}\n`, stderr: "" };
      if (file === "node") throw new Error("archify exited 1");
      return { stdout: "", stderr: "" };
    });

    await expect(
      runArchifyOnWorkspace("/repos/fixture", {
        fetchImpl: vi.fn() as unknown as typeof fetch,
        execFileImpl: execFileImpl as never,
        archifyEntrypointOverride: "/fake/archify/bin/archify.mjs",
      }),
    ).rejects.toBeInstanceOf(ArchifyRunRefusalError);

    const worktreeRemoveCall = execFileImpl.mock.calls.find((c) => c[1]?.includes("remove"));
    expect(worktreeRemoveCall).toBeTruthy();
  });

  it("refuses when the worktree cannot be created, never running Archify at all", async () => {
    const execFileImpl = vi.fn(async (file: string, args: string[]) => {
      if (file === "git" && args.includes("add")) throw new Error("fatal: not a git repository");
      return { stdout: "", stderr: "" };
    });

    await expect(
      runArchifyOnWorkspace("/not/a/repo", {
        fetchImpl: vi.fn() as unknown as typeof fetch,
        execFileImpl: execFileImpl as never,
        archifyEntrypointOverride: "/fake/archify/bin/archify.mjs",
      }),
    ).rejects.toMatchObject({ reason: "worktree_failed" });

    expect(execFileImpl.mock.calls.some((c) => c[0] === "node")).toBe(false);
  });

  it("refuses when Archify's documented output HTML file is missing, never fabricating a diagram", async () => {
    const execFileImpl = vi.fn(async (file: string, args: string[]) => {
      if (file === "git" && args.includes("rev-parse")) return { stdout: `${FAKE_COMMIT}\n`, stderr: "" };
      // "node" (the Archify run) succeeds but writes nothing, as if the CLI changed its output layout.
      return { stdout: "", stderr: "" };
    });

    await expect(
      runArchifyOnWorkspace("/repos/fixture", {
        fetchImpl: vi.fn() as unknown as typeof fetch,
        execFileImpl: execFileImpl as never,
        archifyEntrypointOverride: "/fake/archify/bin/archify.mjs",
      }),
    ).rejects.toMatchObject({ reason: "html_missing" });
  });
});
