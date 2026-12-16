/**
 * Monitor kind validation registry (ADR 0037, MON-1767).
 *
 * `ISSUE_EXECUTION_MONITOR_KINDS` (`../constants.js`) lists the kinds known at
 * build time. A trusted, in-process Microvac plugin can also register a kind
 * at runtime through the server's monitor registry
 * (`server/src/microvac/monitor-registry.ts`), which calls `registerMonitorKind`
 * here so `executionPolicy.monitor.kind` validation accepts it too. This
 * module only tracks acceptance; the server registry owns dispatch, redaction
 * and disposition-guard behavior for a kind.
 */

const dynamicMonitorKinds = new Set<string>();

/** Opens `executionPolicy.monitor.kind` validation to a runtime-registered kind. */
export function registerMonitorKind(kind: string): void {
  if (typeof kind !== "string" || kind.trim().length === 0) {
    throw new Error("Monitor kind must be a non-empty string");
  }
  dynamicMonitorKinds.add(kind);
}

/** True for a build-time kind (`ISSUE_EXECUTION_MONITOR_KINDS`) or a registered one. */
export function isKnownMonitorKind(kind: string, builtinKinds: readonly string[]): boolean {
  return builtinKinds.includes(kind) || dynamicMonitorKinds.has(kind);
}

/**
 * Closes `executionPolicy.monitor.kind` validation for a kind no longer
 * backed by a registered definition (the server registry's disposer calls
 * this). Production-safe: unlike the test-only helper below, a caller only
 * reaches this through `registerMonitorKind`'s own disposer, which already
 * guards against closing a kind a later registration took over.
 */
export function closeMonitorKindValidation(kind: string): void {
  dynamicMonitorKinds.delete(kind);
}

/** Test-only: drop a dynamically registered kind so suites do not leak state. */
export function __unregisterMonitorKindForTests(kind: string): void {
  closeMonitorKindValidation(kind);
}
