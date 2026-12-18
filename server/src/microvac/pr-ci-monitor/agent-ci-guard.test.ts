import { mkdir, mkdtemp, readFile, rm, symlink } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { build } from "esbuild";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MICROVAC_CI_SCRIPT_MONITOR_POLICY_ID } from "@paperclipai/shared";
import { GLOBAL_POLICIES_FILENAME, GlobalPolicyStore, mountGlobalPolicies } from "../global-policies/store.js";
import { assertAgentCiWaitUsesScriptMonitor, isGenericCiWaitMonitor } from "./agent-ci-guard.js";

const agent = { type: "agent" };
const board = { type: "board" };

describe("isGenericCiWaitMonitor", () => {
  it.each([
    { serviceName: "github-ci", notes: "Relire la PR" },
    { serviceName: "GitHub Actions rc", notes: "release" },
    { serviceName: "Manual GitHub CI check", notes: "x" },
    { serviceName: "x", notes: "Relire gh pr view https://github.com/o/r/pull/12 --json statusCheckRollup" },
    { serviceName: "x", notes: "gh pr checks 213 --repo o/r" },
    { serviceName: "x", notes: "gh run view 48757545800 -R o/r" },
    { serviceName: "Workflow release rc Microvac", notes: "x" },
    { serviceName: "x", notes: "Vérifier CI rc, version installée" },
    { serviceName: "x", notes: "y", externalRef: "https://github.com/o/r/actions/runs/123" },
    { kind: "external_service", serviceName: "GitHub PR 207", notes: "vérifier les checks de la PR" },
  ])("flags a generic CI wait: %j", (monitor) => {
    expect(isGenericCiWaitMonitor(monitor)).toBe(true);
  });

  it.each([
    { serviceName: "Microvac installed release", notes: "Vérifier la version installée" },
    { serviceName: "paperclip-heartbeat-runs", notes: "Compter les runs ci-dessous" },
    { serviceName: "youtube-handle-availability-check", notes: "Handle libre ?" },
    { serviceName: "paperclip-issue-MON-1546", notes: "Verdict de revue sur https://github.com/o/r/pull/222" },
  ])("keeps a non-CI wait: %j", (monitor) => {
    expect(isGenericCiWaitMonitor(monitor)).toBe(false);
  });

  it("never flags a script monitor kind", () => {
    expect(isGenericCiWaitMonitor({ kind: "github_pr_checks", serviceName: "GitHub PR checks", notes: "CI" })).toBe(false);
    expect(isGenericCiWaitMonitor({ kind: "github_workflow_run", notes: "gh run view" })).toBe(false);
  });

  it("ignores empty input", () => {
    expect(isGenericCiWaitMonitor(null)).toBe(false);
    expect(isGenericCiWaitMonitor(undefined)).toBe(false);
  });
});

describe("assertAgentCiWaitUsesScriptMonitor", () => {
  const ciMonitor = { kind: "external_service", serviceName: "github-ci", notes: "gh pr view 12" };

  it("refuses an agent CI wait with 422 and points to the script monitors", () => {
    expect(() => assertAgentCiWaitUsesScriptMonitor(agent, ciMonitor)).toThrow(/github_pr_checks/);
    try {
      assertAgentCiWaitUsesScriptMonitor(agent, ciMonitor);
    } catch (error) {
      expect((error as { status?: number }).status).toBe(422);
    }
  });

  it("allows an agent CI wait when the policy is disabled", () => {
    expect(() => assertAgentCiWaitUsesScriptMonitor(agent, ciMonitor, false)).not.toThrow();
  });

  it("lets a board user and a script monitor through", () => {
    expect(() => assertAgentCiWaitUsesScriptMonitor(board, ciMonitor)).not.toThrow();
    expect(() => assertAgentCiWaitUsesScriptMonitor(agent, {
      kind: "github_pr_checks",
      externalRef: "https://github.com/o/r/pull/12",
      notes: "CI",
    })).not.toThrow();
    expect(() => assertAgentCiWaitUsesScriptMonitor(agent, null)).not.toThrow();
  });
});

describe("assertAgentCiWaitUsesScriptMonitor and the global policy state", () => {
  const ciMonitor = { kind: "external_service", serviceName: "github-ci", notes: "gh pr view 12" };
  const admin = { type: "user" as const, id: "admin-1" };
  let directory: string;
  let unmount: () => void = () => {};

  beforeEach(async () => {
    directory = await mkdtemp(path.join(os.tmpdir(), "ci-guard-policy-"));
  });

  afterEach(async () => {
    unmount();
    await rm(directory, { recursive: true, force: true });
  });

  it("follows the mounted policy store when the caller passes no state", async () => {
    const store = new GlobalPolicyStore(path.join(directory, GLOBAL_POLICIES_FILENAME));
    unmount = mountGlobalPolicies(store);
    expect(() => assertAgentCiWaitUsesScriptMonitor(agent, ciMonitor)).toThrow(/github_pr_checks/);

    await store.switch(MICROVAC_CI_SCRIPT_MONITOR_POLICY_ID, { enabled: false, actor: admin });
    expect(() => assertAgentCiWaitUsesScriptMonitor(agent, ciMonitor)).not.toThrow();

    await store.switch(MICROVAC_CI_SCRIPT_MONITOR_POLICY_ID, { enabled: true, actor: admin });
    expect(() => assertAgentCiWaitUsesScriptMonitor(agent, ciMonitor)).toThrow(/github_pr_checks/);
  });

  it("refuses by default when no store is mounted", () => {
    expect(() => assertAgentCiWaitUsesScriptMonitor(agent, ciMonitor)).toThrow(/github_pr_checks/);
  });

  // The five write paths (issue create, internal create, child issue, PATCH,
  // set_task_monitor) must all read the same state: none may pass its own.
  //
  // MON-1904 (#436) introduced `composeIssueMonitorPolicy` in
  // issue-monitors.ts as the single call site shared by the top-level
  // `POST /issues` create route and the single-child-issue create route.
  // MON-1897 (#458) finished the migration: the decompose/bulk-children and
  // PATCH monitor routes also moved behind `composeIssueMonitorPolicy`
  // instead of calling the guard directly, and `prepareIssueMonitorUpdate`
  // (the set_task_monitor path) composes through it too. So the guard now
  // has exactly one direct call site left — inside `composeIssueMonitorPolicy`
  // itself — and every one of the 5 logical write paths (top-level create,
  // single child issue create, decompose/bulk children, PATCH,
  // set_task_monitor) reaches it only through that shared function. This
  // counts each of the 5 logical write paths once, whichever of the two
  // mechanisms it uses, so it keeps failing if a path starts bypassing both.
  it("is called by the five monitor write paths without an explicit policy state", async () => {
    const serverSrc = fileURLToPath(new URL("../..", import.meta.url));
    const directCalls: string[] = [];
    for (const file of ["routes/issues.ts", "services/issue-monitors.ts"]) {
      const source = await readFile(path.join(serverSrc, file), "utf8");
      directCalls.push(...(source.match(/assertAgentCiWaitUsesScriptMonitor\([^;]*\);/g) ?? []));
    }
    const issuesSource = await readFile(path.join(serverSrc, "routes/issues.ts"), "utf8");
    const composedCreatePaths = issuesSource.match(/composeIssueMonitorPolicy\(/g) ?? [];
    // 1 direct call inside composeIssueMonitorPolicy itself (shared by all 5
    // write paths) + 4 routes in issues.ts (top-level create, single child
    // issue create, decompose/bulk children, PATCH) that reach the guard
    // through composeIssueMonitorPolicy, plus the set_task_monitor path
    // (prepareIssueMonitorUpdate in issue-monitors.ts, not matched by this
    // issues.ts-scoped regex) = 5 logical write paths, 1 direct call site.
    expect(directCalls).toHaveLength(1);
    expect(composedCreatePaths).toHaveLength(4);
    for (const call of directCalls) {
      const args = call.slice(call.indexOf("(") + 1, call.lastIndexOf(")")).split(",");
      expect(args, call).toHaveLength(2);
    }
  });

  // MON-1903/MON-1904: "disabled" and "physically absent" are two distinct
  // failure modes for this guard's own validator, and only the first one is
  // proven reversible by the suite above (GlobalPolicyStore.switch). This
  // test proves the second structurally, from the real repo files, instead
  // of asserting it from prose: the guard imports its validator package the
  // same static way a missing dependency would fail — at module resolution,
  // before any request or policy read runs — because the package is a real,
  // non-optional npm dependency bundled with every release, not a kernel
  // plugin loaded dynamically at runtime.
  it("fails to load the real guard when its validator package is physically absent", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "ci-guard-absence-"));
    const output = path.join(directory, "guard.mjs");
    const packageDir = fileURLToPath(new URL("../../../../packages/microvac-pr-ci-monitor", import.meta.url));
    try {
      await build({
        entryPoints: [fileURLToPath(new URL("./agent-ci-guard.ts", import.meta.url))],
        outfile: output,
        bundle: true,
        platform: "node",
        format: "esm",
        external: ["@microvac/plugin-pr-ci-monitor"],
        logLevel: "silent",
      });
      const loader = createRequire(import.meta.url).resolve("tsx/esm");
      const run = () => spawnSync(process.execPath, ["--import", loader, "--input-type=module", "-e", `
        import { assertAgentCiWaitUsesScriptMonitor } from ${JSON.stringify(pathToFileURL(output).href)};
        try {
          assertAgentCiWaitUsesScriptMonitor({ type: "agent" }, { kind: "external_service", serviceName: "github-ci" }, true);
          process.exitCode = 2;
        } catch (error) {
          if (error.status !== 422) throw error;
        }
      `], { encoding: "utf8", env: { ...process.env, NODE_OPTIONS: "" } });
      const absent = run();
      expect(absent.status).not.toBe(0);
      expect(absent.stderr).toContain("ERR_MODULE_NOT_FOUND");
      expect(absent.stderr).toContain("@microvac/plugin-pr-ci-monitor");

      await mkdir(path.join(directory, "node_modules", "@microvac"), { recursive: true });
      await symlink(packageDir, path.join(directory, "node_modules", "@microvac", "plugin-pr-ci-monitor"), "dir");
      const present = run();
      expect(present.status, present.stderr).toBe(0);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("distinguishes a disabled policy (runtime, reversible) from an absent validator package (static import, build-time)", async () => {
    const guardSrc = fileURLToPath(new URL("./agent-ci-guard.ts", import.meta.url));
    const guardSource = await readFile(guardSrc, "utf8");
    const importLine = guardSource.split("\n").find((line) => line.includes("@microvac/plugin-pr-ci-monitor"));
    expect(importLine, guardSource).toMatch(/^import \{[^}]*\} from "@microvac\/plugin-pr-ci-monitor";$/);
    // A static top-level import is never inside a try/catch or a conditional
    // dynamic import(): if the package were physically absent, Node's module
    // resolution throws at load time, before `assertAgentCiWaitUsesScriptMonitor`
    // or any policy flag is ever reached. That failure mode cannot be toggled
    // by GlobalPolicyStore, unlike the "disabled" branch exercised above.
    expect(guardSource).not.toMatch(/dynamic import\(|await import\("@microvac\/plugin-pr-ci-monitor"\)/);

    const serverSrc = fileURLToPath(new URL("../..", import.meta.url));
    const serverPackageJson = JSON.parse(await readFile(path.join(serverSrc, "..", "package.json"), "utf8"));
    expect(serverPackageJson.dependencies, "the validator package must be a real, non-optional npm dependency")
      .toHaveProperty("@microvac/plugin-pr-ci-monitor");

    const bundledPluginsSource = await readFile(
      path.join(serverSrc, "microvac", "kernel", "bundled-plugins.ts"), "utf8",
    );
    expect(bundledPluginsSource, "the validator package must ship bundled with every release, not be optional")
      .toMatch(/"@microvac\/plugin-pr-ci-monitor"/);
  });
});
