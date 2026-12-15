import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { ArchifyRunRefusalError, MICROVAC_ARCHIFY_CONFIG, runArchifyOnWorkspace } from "./archify-run.js";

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

  it("strips TypeScript-7-only compiler options from the disposable worktree's tsconfig files before running Archify", async () => {
    let worktreeDir = "";
    let seenAtRun = "";
    const tsconfig = '{\n  "compilerOptions": {\n    "checkers": 2,\n    "target": "ES2023",\n    "module": "NodeNext",\n  }\n}\n';
    const execFileImpl = vi.fn(async (file: string, args: string[]) => {
      if (file === "git" && args.includes("add")) {
        worktreeDir = args[args.indexOf("--detach") + 1]!;
        await mkdir(path.join(worktreeDir, "packages", "a"), { recursive: true });
        await writeFile(path.join(worktreeDir, "tsconfig.base.json"), tsconfig, "utf8");
        await writeFile(path.join(worktreeDir, "packages", "a", "tsconfig.json"), '{ "extends": "../../tsconfig.base.json" }\n', "utf8");
      }
      if (file === "git" && args.includes("rev-parse")) return { stdout: `${FAKE_COMMIT}\n`, stderr: "" };
      if (file === "git" && args.includes("ls-files")) {
        return { stdout: "tsconfig.base.json\0packages/a/tsconfig.json\0", stderr: "" };
      }
      if (file === "node") {
        seenAtRun = await readFile(path.join(worktreeDir, "tsconfig.base.json"), "utf8");
        const outDir = args[args.indexOf("--out") + 1]!;
        await mkdir(path.join(outDir, "analysis"), { recursive: true });
        await writeFile(path.join(outDir, "analysis", "repo.analysis.html"), "<html/>", "utf8");
      }
      return { stdout: "", stderr: "" };
    });

    await runArchifyOnWorkspace("/repos/fixture", {
      fetchImpl: vi.fn() as unknown as typeof fetch,
      execFileImpl: execFileImpl as never,
      archifyEntrypointOverride: "/fake/archify/bin/archify.mjs",
    });

    expect(seenAtRun).not.toContain("checkers");
    expect(seenAtRun).toContain('"target": "ES2023"');
    const nodeArgs = execFileImpl.mock.calls.find((c) => c[0] === "node")?.[1] as string[];
    const configPath = nodeArgs[nodeArgs.indexOf("--config") + 1]!;
    expect(path.basename(configPath)).toBe("archify-config.json");
    expect(MICROVAC_ARCHIFY_CONFIG.ignore).toContain("complexity/function");
    const lsFilesCall = execFileImpl.mock.calls.find((c) => c[1]?.includes("ls-files"));
    expect(lsFilesCall?.[1]).toEqual(expect.arrayContaining(["-C", worktreeDir]));
  });

  it("puts Archify's stdout diagnostics into the run_failed detail", async () => {
    const execFileImpl = vi.fn(async (file: string, args: string[]) => {
      if (file === "git" && args.includes("rev-parse")) return { stdout: `${FAKE_COMMIT}\n`, stderr: "" };
      if (file === "node") {
        throw Object.assign(new Error("Command failed: node archify.mjs code-analysis prepare"), {
          stdout: JSON.stringify({
            status: "error",
            diagnostics: [{ code: "extract/tsconfig-invalid", message: "Unknown compiler option 'foo'." }],
          }),
          stderr: "",
        });
      }
      return { stdout: "", stderr: "" };
    });

    await expect(
      runArchifyOnWorkspace("/repos/fixture", {
        fetchImpl: vi.fn() as unknown as typeof fetch,
        execFileImpl: execFileImpl as never,
        archifyEntrypointOverride: "/fake/archify/bin/archify.mjs",
      }),
    ).rejects.toMatchObject({
      reason: "run_failed",
      detail: expect.stringContaining("extract/tsconfig-invalid: Unknown compiler option 'foo'."),
    });
  });
});
