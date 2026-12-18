// Issue monitor policy-guard registry (MON-1893, follow-up to MON-1897 /
// ADR 0037): the core synchronous extension point a composer of an issue's
// monitor (`services/issue-monitors.ts`'s `composeIssueMonitorPolicy`) calls
// to refuse an invalid monitor before it is persisted.
//
// This is deliberately a *different* registry than `monitor-registry.ts`'s
// `registerMonitorKind`. That one dispatches a claimed monitor's async
// `evaluate` check by `kind`, and a kind's registration is tied to the
// heartbeat scheduler construction that supplies its hooks (so it can be torn
// down when, say, a watch-plan engine detaches). A policy guard here is a
// cross-cutting security invariant, not a monitor-kind feature: it must hold
// regardless of which monitor kinds are currently registered, regardless of
// whether heartbeat scheduling has been constructed yet (a route-only test
// fixture never builds it), and it must never be withdrawn by a bundled
// plugin's own enable/disable lifecycle. It is therefore seeded unconditionally
// below, as a module-load side effect: importing this file (transitively, the
// only thing `services/issue-monitors.ts` now does) is what "composes" it in,
// with no dependency on `app.ts`, `services/heartbeat/scheduling.ts`, or any
// particular test bootstrap running first.
//
// A guard is synchronous and throws to refuse; it must not mutate its inputs
// (the composer calls each with a fresh clone) and must return `undefined`.
import { assertAgentCiWaitUsesScriptMonitor } from "./pr-ci-monitor/agent-ci-guard.js";

export type IssueMonitorPolicyGuardActor = { type?: string | null } | null | undefined;

export type IssueMonitorPolicyGuard = (
  actor: IssueMonitorPolicyGuardActor,
  monitor: unknown,
) => void;

const guards = new Map<string, IssueMonitorPolicyGuard>();

/**
 * Register (or replace) a named policy guard. Returns a disposer, test-only:
 * production composition never withdraws a guard (see module doc above) —
 * only `__unregisterIssueMonitorPolicyGuardForTests` and test suites that
 * `vi.resetModules()` are expected to exercise removal.
 */
export function registerIssueMonitorPolicyGuard(
  id: string,
  guard: IssueMonitorPolicyGuard,
): () => void {
  guards.set(id, guard);
  return () => {
    if (guards.get(id) === guard) guards.delete(id);
  };
}

/**
 * Runs every registered guard against a fresh, isolated clone of `actor` and
 * `monitor`, synchronously. A guard throws (typically `unprocessable(...)`,
 * see `agent-ci-guard.ts`) to refuse; this function does not catch.
 */
export function runIssueMonitorPolicyGuards(
  actor: IssueMonitorPolicyGuardActor,
  monitor: unknown,
): void {
  for (const guard of guards.values()) {
    const result = guard(structuredClone(actor), structuredClone(monitor)) as unknown;
    if (result !== undefined) {
      if (result instanceof Promise) void result.catch(() => {});
      throw new Error("Issue monitor policy guards must be synchronous and return undefined");
    }
  }
}

export function listIssueMonitorPolicyGuardIds(): string[] {
  return [...guards.keys()];
}

/** Test-only: remove a registered guard so suites do not leak state across files. */
export function __unregisterIssueMonitorPolicyGuardForTests(id: string): void {
  guards.delete(id);
}

export const AGENT_CI_SCRIPT_MONITOR_GUARD_ID = "agent-ci-script-monitor";

// Unconditional built-in: the one guard every composition must run, regardless
// of plugin enable/disable state (MICROVAC_CI_SCRIPT_MONITOR_POLICY_ID, read
// dynamically inside `assertAgentCiWaitUsesScriptMonitor` itself at each
// call, is the intended on/off switch — not this registration).
registerIssueMonitorPolicyGuard(AGENT_CI_SCRIPT_MONITOR_GUARD_ID, assertAgentCiWaitUsesScriptMonitor);
