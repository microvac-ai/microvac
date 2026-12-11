/**
 * Probe monitors (`docs/microvac/probe-monitors.md`). Two server-evaluated issue
 * monitor kinds, modeled on the PR CI monitor (`github_pr_checks`):
 *
 * - `http_content_match`: the server fetches a public http(s) URL and wakes the
 *   assignee once the body (or one response header) matches `monitor.match`.
 * - `github_workflow_run`: the server reads one GitHub Actions run and wakes the
 *   assignee once the run is completed, with its conclusion.
 *
 * While the condition is not met, the server moves the monitor forward without a
 * wake (no LLM run). This module has no imports from `../constants.js`, because
 * the constants module imports the monitor kinds from here.
 */

export const HTTP_CONTENT_MATCH_MONITOR_KIND = "http_content_match" as const;
export const GITHUB_WORKFLOW_RUN_MONITOR_KIND = "github_workflow_run" as const;
export const PROBE_MONITOR_KINDS = [HTTP_CONTENT_MATCH_MONITOR_KIND, GITHUB_WORKFLOW_RUN_MONITOR_KIND] as const;
export type ProbeMonitorKind = (typeof PROBE_MONITOR_KINDS)[number];

export const HTTP_CONTENT_MATCH_SERVICE_NAME = "HTTP content match";
export const GITHUB_WORKFLOW_RUN_SERVICE_NAME = "GitHub workflow run";

export const PROBE_MONITOR_DEFAULT_INTERVAL_MS = 5 * 60_000;
export const PROBE_MONITOR_MIN_INTERVAL_MS = 60_000;
export const PROBE_MONITOR_MAX_INTERVAL_MS = 6 * 60 * 60_000;
/** Applies when the monitor sets no `maxAttempts` (24 checks = 2 h at the default interval). */
export const PROBE_MONITOR_DEFAULT_MAX_ATTEMPTS = 24;

export const HTTP_PROBE_TIMEOUT_MS = 10_000;
export const HTTP_PROBE_MAX_BODY_BYTES = 1024 * 1024;
export const HTTP_PROBE_MAX_REDIRECTS = 3;
export const PROBE_MATCH_PATTERN_MAX_LENGTH = 300;

export function isProbeMonitorKind(value: unknown): value is ProbeMonitorKind {
  return value === HTTP_CONTENT_MATCH_MONITOR_KIND || value === GITHUB_WORKFLOW_RUN_MONITOR_KIND;
}

/** The `monitor.match` spec of an `http_content_match` monitor. */
export interface ProbeMonitorMatch {
  /** `literal`: substring test. `regex`: JavaScript regular expression, no flags. */
  type: "literal" | "regex";
  pattern: string;
  /** Match this response header (case-insensitive name) instead of the body. */
  header?: string | null;
  /** Match when the pattern is NOT found (for example "staging no longer serves rc.57"). */
  negate?: boolean | null;
}

const EVERY_FRAGMENT_PATTERN = /^every=(\d{1,6})$/;
/** Query parameter names that usually carry a secret. The URL is stored and shown in clear. */
const SECRET_QUERY_KEY_PATTERN = /token|secret|key|pass|auth|sig|cred|session|code/i;

function parseEveryFragment(hash: string): number | null | undefined {
  const match = EVERY_FRAGMENT_PATTERN.exec(hash.replace(/^#/, ""));
  if (!match) return undefined;
  const ms = Number(match[1]) * 1000;
  if (ms < PROBE_MONITOR_MIN_INTERVAL_MS || ms > PROBE_MONITOR_MAX_INTERVAL_MS) return null;
  return ms;
}

export interface HttpProbeRef {
  /** Canonical URL without fragment. */
  url: string;
  intervalMs: number;
}

/**
 * Parse the `externalRef` of an `http_content_match` monitor: an http or https URL
 * without credentials and without secret-looking query parameters (the value is
 * stored and displayed in clear). A `#every=<seconds>` fragment sets the re-check
 * interval; other fragments are dropped. Address checks (private, loopback,
 * metadata) happen at fetch time, after DNS resolution.
 */
export function parseHttpProbeUrl(value: unknown): HttpProbeRef | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 500) return null;
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (url.username || url.password || !url.hostname) return null;
  for (const key of url.searchParams.keys()) {
    if (SECRET_QUERY_KEY_PATTERN.test(key)) return null;
  }
  const every = parseEveryFragment(url.hash);
  if (every === null) return null;
  url.hash = "";
  return { url: url.href, intervalMs: every ?? PROBE_MONITOR_DEFAULT_INTERVAL_MS };
}

export interface GitHubWorkflowRunRef {
  owner: string;
  repo: string;
  runId: number;
  /** Canonical `https://github.com/<owner>/<repo>/actions/runs/<id>` URL. */
  url: string;
  intervalMs: number;
}

const OWNER_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const REPO_PATTERN = /^[A-Za-z0-9._-]{1,100}$/;

/**
 * Parse a GitHub Actions run URL: `https://github.com/<o>/<r>/actions/runs/<id>`,
 * with an optional `/attempts/<n>` or `/job/<id>` suffix and an optional query
 * string, both dropped. A `#every=<seconds>` fragment sets the re-check interval.
 */
export function parseGitHubWorkflowRunUrl(value: unknown): GitHubWorkflowRunRef | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 500) return null;
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password || url.port) return null;
  const host = url.hostname.toLowerCase();
  if (host !== "github.com" && host !== "www.github.com") return null;
  const segments = url.pathname.split("/").slice(1);
  if (segments.at(-1) === "") segments.pop();
  if (segments.length !== 5 && segments.length !== 7) return null;
  const [owner, repo, actions, runs, rawId, suffix, suffixId] = segments;
  if (!owner || !repo || actions !== "actions" || runs !== "runs" || !rawId) return null;
  if (!OWNER_PATTERN.test(owner) || !REPO_PATTERN.test(repo) || repo === "." || repo === "..") return null;
  if (!/^[1-9]\d{0,15}$/.test(rawId)) return null;
  if (segments.length === 7 && (!["attempts", "job"].includes(suffix ?? "") || !/^[1-9]\d{0,15}$/.test(suffixId ?? ""))) return null;
  const runId = Number(rawId);
  if (!Number.isSafeInteger(runId)) return null;
  const every = parseEveryFragment(url.hash);
  if (every === null) return null;
  return {
    owner, repo, runId,
    url: `https://github.com/${owner}/${repo}/actions/runs/${runId}`,
    intervalMs: every ?? PROBE_MONITOR_DEFAULT_INTERVAL_MS,
  };
}

/** The stored `externalRef`: the canonical URL, plus `#every=<s>` for a non-default interval. */
export function formatProbeMonitorExternalRef(ref: { url: string; intervalMs: number }): string {
  return ref.intervalMs === PROBE_MONITOR_DEFAULT_INTERVAL_MS
    ? ref.url
    : `${ref.url}#every=${Math.round(ref.intervalMs / 1000)}`;
}

export function parseProbeMonitorExternalRef(kind: ProbeMonitorKind, value: unknown) {
  return kind === HTTP_CONTENT_MATCH_MONITOR_KIND ? parseHttpProbeUrl(value) : parseGitHubWorkflowRunUrl(value);
}

/** True when `value` is already the canonical ref of a probe monitor of `kind` (safe to show). */
export function isCanonicalProbeMonitorExternalRef(kind: unknown, value: unknown): value is string {
  if (!isProbeMonitorKind(kind)) return false;
  const parsed = parseProbeMonitorExternalRef(kind, value);
  return parsed !== null && formatProbeMonitorExternalRef(parsed) === value;
}

/**
 * Why a match pattern is refused, or null when it is usable. Regexes run on up to
 * 1 MiB of untrusted text, so nested quantifiers (`(a+)+`) and back-references,
 * the usual catastrophic-backtracking shapes, are refused.
 */
export function probeMatchPatternProblem(match: Pick<ProbeMonitorMatch, "type" | "pattern">): string | null {
  if (!match.pattern) return "match.pattern must not be empty";
  if (match.pattern.length > PROBE_MATCH_PATTERN_MAX_LENGTH) {
    return `match.pattern must be at most ${PROBE_MATCH_PATTERN_MAX_LENGTH} characters`;
  }
  if (match.type !== "regex") return null;
  try {
    // The pattern is only compiled here; it is never run before the checks below pass.
    new RegExp(match.pattern); // nosemgrep: javascript.lang.security.audit.detect-non-literal-regexp.detect-non-literal-regexp
  } catch {
    return "match.pattern is not a valid regular expression";
  }
  if (/\\[1-9]|\\k</.test(match.pattern)) return "match.pattern must not use back-references";
  if (/\((?:[^()\\]|\\.)*[+*}](?:[^()\\]|\\.)*\)\s*(?:[+*]|\{\d+,\d*\})/.test(match.pattern)) {
    return "match.pattern must not nest quantifiers (for example (a+)+)";
  }
  if (/\((?:[^()\\]|\\.)*\|(?:[^()\\]|\\.)*\)\s*(?:[+*?]|\{\d+,\d*\})/.test(match.pattern)) {
    return "match.pattern must not quantify an alternation (for example (a|aa)+)";
  }
  return null;
}

/** Test a match spec against a text. A refused pattern never matches. */
export function probeTextMatches(match: ProbeMonitorMatch, text: string): boolean {
  let found: boolean;
  if (match.type === "literal") {
    found = text.includes(match.pattern);
  } else {
    if (probeMatchPatternProblem(match)) return false;
    // Safe to build: probeMatchPatternProblem refused back-references, nested quantifiers
    // and quantified alternations (the ReDoS shapes); the pattern is at most 300
    // characters and the text at most 1 MiB.
    found = new RegExp(match.pattern).test(text); // nosemgrep: javascript.lang.security.audit.detect-non-literal-regexp.detect-non-literal-regexp
  }
  return match.negate ? !found : found;
}
