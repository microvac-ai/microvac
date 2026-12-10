// Microvac probe monitors (docs/microvac/probe-monitors.md): monitor policy rules
// that upstream `issue-execution-policy.ts` calls through one hook each.

import {
  formatProbeMonitorExternalRef,
  HTTP_CONTENT_MATCH_MONITOR_KIND,
  isProbeMonitorKind,
  parseProbeMonitorExternalRef,
  type ProbeMonitorMatch,
} from "@paperclipai/shared";
import { unprocessable } from "../../errors.js";

const REF_HINTS = {
  http_content_match: "A http_content_match monitor needs externalRef = an http(s) URL without credentials or secret query parameters",
  github_workflow_run: "A github_workflow_run monitor needs externalRef = https://github.com/<owner>/<repo>/actions/runs/<id>",
} as const;

/**
 * Normalize the `externalRef` of a probe monitor to its canonical URL. Returns
 * `undefined` for other kinds, so the caller keeps its default (redaction).
 * Throws 422 when a probe monitor has no valid URL.
 */
export function normalizeProbeMonitorExternalRef(
  kind: string | null | undefined,
  externalRef: string | null | undefined,
): string | undefined {
  if (!isProbeMonitorKind(kind)) return undefined;
  const ref = parseProbeMonitorExternalRef(kind, externalRef);
  if (!ref) throw unprocessable(REF_HINTS[kind]);
  return formatProbeMonitorExternalRef(ref);
}

/**
 * The `match` spec to store: required for `http_content_match`, refused for every
 * other kind (422). The shape itself is already validated by the zod schema.
 */
export function normalizeProbeMonitorMatch(
  kind: string | null | undefined,
  match: ProbeMonitorMatch | null | undefined,
): ProbeMonitorMatch | null {
  if (kind === HTTP_CONTENT_MATCH_MONITOR_KIND) {
    if (!match) throw unprocessable("A http_content_match monitor needs match = { type: \"literal\" | \"regex\", pattern, header?, negate? }");
    return {
      type: match.type,
      pattern: match.pattern,
      ...(match.header ? { header: match.header.toLowerCase() } : {}),
      ...(match.negate ? { negate: true } : {}),
    };
  }
  if (match) throw unprocessable("monitor.match only applies to kind http_content_match");
  return null;
}

/**
 * The canonical form of a probe ref of its own kind, or null. A canonical probe ref
 * carries no secret (no credentials, no secret-looking query parameter, fixed GitHub
 * host), so projections may show it instead of redacting it.
 */
export function displayableProbeMonitorExternalRef(
  kind: string | null | undefined,
  value: string | null | undefined,
): string | null {
  if (!isProbeMonitorKind(kind)) return null;
  const ref = parseProbeMonitorExternalRef(kind, value);
  return ref ? formatProbeMonitorExternalRef(ref) : null;
}
