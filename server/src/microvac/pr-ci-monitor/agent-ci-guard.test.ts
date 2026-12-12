import { describe, expect, it } from "vitest";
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
