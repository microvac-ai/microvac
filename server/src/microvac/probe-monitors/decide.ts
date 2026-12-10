// Microvac probe monitors (docs/microvac/probe-monitors.md): decide what a due
// `http_content_match` or `github_workflow_run` monitor does. Pure apart from the
// injected probe, credential resolver and fetch, so the rule is unit-tested.

import {
  GITHUB_WORKFLOW_RUN_MONITOR_KIND,
  HTTP_CONTENT_MATCH_MONITOR_KIND,
  parseGitHubWorkflowRunUrl,
  parseHttpProbeUrl,
  probeMatchPatternProblem,
  probeTextMatches,
  PROBE_MONITOR_DEFAULT_MAX_ATTEMPTS,
  type ProbeMonitorKind,
  type ProbeMonitorMatch,
} from "@paperclipai/shared";
import type { PrCiCredentialResolver, PrCiCredentialSource } from "../pr-ci-monitor/decide.js";
import type { PrCiFetch } from "../pr-ci-monitor/github.js";
import { fetchHttpProbe, type HttpProbeFailureReason, type HttpProbeResult } from "./http-probe.js";
import { fetchWorkflowRun } from "./github-workflow.js";

export type ProbeStatus = "matched" | "completed" | "pending" | "unchecked";

export type ProbeReason =
  // Final, without a result: the agent must look itself.
  | "invalid_url"
  | "invalid_match"
  | "blocked_address"
  | "no_credential"
  | "company_token_required"
  | "github_not_found"
  | "github_unauthorized"
  // Not met yet (pending): retried at the next interval.
  | "no_match"
  | "http_status"
  | Exclude<HttpProbeFailureReason, "blocked_address">
  | "github_rate_limited"
  | "github_error"
  | "github_unreachable"
  // Why a pending monitor woke anyway.
  | "attempts_exhausted"
  | "timeout"
  | "manual_check";

/** Wake context added to the wake payload and run context as `probe`. */
export interface ProbeWakeContext {
  kind: ProbeMonitorKind;
  status: ProbeStatus;
  /** Canonical URL that was checked (the run URL for a workflow run). */
  target: string | null;
  /** `http_content_match`: HTTP status of the last response. */
  httpStatus: number | null;
  /** `github_workflow_run`: run status and, when completed, its conclusion. */
  runStatus: string | null;
  conclusion: string | null;
  workflowName: string | null;
  headSha: string | null;
  attempt: number;
  maxAttempts: number;
  checkedAt: string;
  credentialSource: PrCiCredentialSource | null;
  reason: ProbeReason | null;
  summary: string;
}

export type ProbeMonitorDecision =
  | { action: "reschedule"; nextCheckAt: Date; context: ProbeWakeContext }
  | { action: "wake"; context: ProbeWakeContext };

export type HttpProbe = (url: string) => Promise<HttpProbeResult>;

export interface ProbeDecisionInput {
  kind: ProbeMonitorKind;
  externalRef: string | null | undefined;
  match: ProbeMonitorMatch | null | undefined;
  nextAttemptCount: number;
  maxAttempts: number | null | undefined;
  timeoutAt: string | null | undefined;
  now: Date;
  manual: boolean;
  /** `http_content_match` only. Default: `fetchHttpProbe` (SSRF guard, 10 s, 1 MiB). */
  httpProbe?: HttpProbe;
  /** `github_workflow_run` only. */
  resolveCredential?: PrCiCredentialResolver;
  fetch?: PrCiFetch;
}

const WORKFLOW_TRANSIENT = new Set(["github_rate_limited", "github_error", "github_unreachable"]);

function limits(input: ProbeDecisionInput) {
  const maxAttempts = input.maxAttempts ?? PROBE_MONITOR_DEFAULT_MAX_ATTEMPTS;
  const timeoutAt = input.timeoutAt ? new Date(input.timeoutAt) : null;
  const validTimeout = timeoutAt && !Number.isNaN(timeoutAt.getTime()) ? timeoutAt : null;
  const timedOut = Boolean(validTimeout && input.now.getTime() >= validTimeout.getTime());
  const budgetSpent = input.nextAttemptCount >= maxAttempts;
  const finalCheck = input.manual || timedOut || budgetSpent;
  const limitReason: ProbeReason = input.manual ? "manual_check" : timedOut ? "timeout" : "attempts_exhausted";
  return { maxAttempts, timeoutAt: validTimeout, finalCheck, limitReason };
}

function limitText(reason: ProbeReason, attempt: number, maxAttempts: number) {
  return reason === "manual_check"
    ? "A manual check"
    : reason === "timeout"
      ? "The monitor timeout is reached and the check"
      : `After ${attempt} of ${maxAttempts} checks, the check`;
}

function describeMatch(match: ProbeMonitorMatch) {
  const where = match.header ? `header ${match.header}` : "the body";
  const what = match.type === "regex" ? `/${match.pattern}/` : `"${match.pattern}"`;
  return match.negate ? `${where} no longer contains ${what}` : `${where} contains ${what}`;
}

function httpFailureText(reason: HttpProbeFailureReason) {
  switch (reason) {
    case "blocked_address": return "the URL resolves to a private, loopback, link-local or metadata address, which the server never fetches";
    case "dns_error": return "the host name did not resolve";
    case "timeout": return "the request timed out (10 s)";
    case "unreachable": return "the server could not connect";
    case "too_many_redirects": return "the URL redirected more than 3 times";
    case "invalid_redirect": return "the URL redirected to an unsupported location";
  }
}

/**
 * Decide the outcome of one due probe monitor check.
 *
 * Wake when the condition is met (content matched, run completed), when the check can
 * never succeed (invalid ref or match, blocked address, missing or refused GitHub
 * token), on a manual check, or when the attempt budget or `timeoutAt` is spent.
 * Otherwise reschedule for `now + interval` (clamped to `timeoutAt`) without a wake;
 * a no-match, an HTTP error status and a transient failure all count as pending.
 */
export async function decideProbeMonitor(input: ProbeDecisionInput): Promise<ProbeMonitorDecision> {
  return input.kind === HTTP_CONTENT_MATCH_MONITOR_KIND ? decideHttpContentMatch(input) : decideWorkflowRun(input);
}

function baseContext(input: ProbeDecisionInput, maxAttempts: number, target: string | null): Omit<ProbeWakeContext, "status" | "reason" | "summary"> {
  return {
    kind: input.kind,
    target,
    httpStatus: null,
    runStatus: null,
    conclusion: null,
    workflowName: null,
    headSha: null,
    attempt: input.nextAttemptCount,
    maxAttempts,
    checkedAt: input.now.toISOString(),
    credentialSource: null,
  };
}

function rescheduler(input: ProbeDecisionInput, intervalMs: number, timeoutAt: Date | null) {
  return (context: ProbeWakeContext): ProbeMonitorDecision => {
    let next = new Date(input.now.getTime() + intervalMs);
    if (timeoutAt && timeoutAt.getTime() < next.getTime()) next = timeoutAt;
    return { action: "reschedule", nextCheckAt: next, context };
  };
}

async function decideHttpContentMatch(input: ProbeDecisionInput): Promise<ProbeMonitorDecision> {
  const { maxAttempts, timeoutAt, finalCheck, limitReason } = limits(input);
  const ref = parseHttpProbeUrl(input.externalRef);
  const base = baseContext(input, maxAttempts, ref?.url ?? null);
  const wake = (status: ProbeStatus, reason: ProbeReason | null, summary: string, extra: Partial<ProbeWakeContext> = {}): ProbeMonitorDecision =>
    ({ action: "wake", context: { ...base, ...extra, status, reason, summary } });
  if (!ref) {
    return wake("unchecked", "invalid_url", "The monitor does not have a valid http(s) URL. The server did not check it. Examine the URL yourself.");
  }
  const match = input.match;
  if (!match || probeMatchPatternProblem(match)) {
    return wake("unchecked", "invalid_match", `The monitor has no usable match spec for ${ref.url}. The server did not check it. Examine the URL yourself.`);
  }

  const result = await (input.httpProbe ?? ((url: string) => fetchHttpProbe({ url })))(ref.url);
  if (!result.ok && result.reason === "blocked_address") {
    return wake("unchecked", "blocked_address", `The server did not check ${ref.url}: ${httpFailureText(result.reason)}. Examine it yourself.`);
  }

  const expectation = describeMatch(match);
  let pendingReason: ProbeReason;
  let pendingText: string;
  let httpStatus: number | null = null;
  if (result.ok) {
    httpStatus = result.status;
    const success = result.status >= 200 && result.status < 300;
    const target = match.header ? (result.headers[match.header.toLowerCase()] ?? "") : result.body;
    if (success && probeTextMatches(match, target)) {
      const cut = result.truncated && !match.header ? " (first 1 MiB of the body)" : "";
      return wake("matched", null, `The URL ${ref.url} now matches: ${expectation}${cut} (HTTP ${result.status}).`, { httpStatus });
    }
    pendingReason = success ? "no_match" : "http_status";
    pendingText = success
      ? `The URL ${ref.url} does not match yet: expected ${expectation} (HTTP ${result.status}).`
      : `The URL ${ref.url} answered HTTP ${result.status}; expected a 2xx response where ${expectation}.`;
  } else {
    pendingReason = result.reason as ProbeReason;
    pendingText = `The server could not check ${ref.url}: ${httpFailureText(result.reason)}.`;
  }
  if (!finalCheck) {
    return rescheduler(input, ref.intervalMs, timeoutAt)({ ...base, httpStatus, status: "pending", reason: pendingReason, summary: pendingText });
  }
  return wake(
    "pending",
    limitReason,
    `${limitText(limitReason, input.nextAttemptCount, maxAttempts)} found no match. ${pendingText}`,
    { httpStatus },
  );
}

async function decideWorkflowRun(input: ProbeDecisionInput): Promise<ProbeMonitorDecision> {
  const { maxAttempts, timeoutAt, finalCheck, limitReason } = limits(input);
  const ref = parseGitHubWorkflowRunUrl(input.externalRef);
  const base = baseContext(input, maxAttempts, ref?.url ?? null);
  const target = ref?.url ?? "the workflow run";
  const unchecked = (reason: ProbeReason, summary: string): ProbeMonitorDecision =>
    ({ action: "wake", context: { ...base, status: "unchecked", reason, summary } });
  if (!ref || input.kind !== GITHUB_WORKFLOW_RUN_MONITOR_KIND) {
    return unchecked("invalid_url", "The monitor does not have a valid GitHub Actions run URL. The server did not check it. Examine the run yourself.");
  }
  const credential = input.resolveCredential ? await input.resolveCredential().catch(() => null) : null;
  if (!credential) {
    return unchecked("no_credential", `No GitHub token is set for this company or for the server. The server did not check ${target}. Examine the run yourself, or add a GITHUB_TOKEN company secret.`);
  }
  base.credentialSource = credential.source;
  const instanceToken = credential.source === "server_env";
  const companyTokenRequired = () => unchecked("company_token_required",
    `The server GitHub token cannot report on ${target}. Add a GITHUB_TOKEN secret for this company, then examine the run yourself.`);

  const result = await fetchWorkflowRun({ ref, token: credential.token, fetch: input.fetch });
  if (!result.ok) {
    // An instance-wide token must not reveal whether a private repository exists.
    if (instanceToken && result.reason === "github_not_found") return companyTokenRequired();
    const text = result.reason === "github_not_found"
      ? `GitHub did not find ${target}, or the token cannot see it. Examine the URL and the token access.`
      : result.reason === "github_unauthorized"
        ? `GitHub refused the token for ${target}. Examine the token and its repository access.`
        : `The server could not read ${target} from GitHub.`;
    if (WORKFLOW_TRANSIENT.has(result.reason) && !finalCheck) {
      return rescheduler(input, ref.intervalMs, timeoutAt)({ ...base, status: "pending", reason: result.reason, summary: text });
    }
    if (WORKFLOW_TRANSIENT.has(result.reason)) {
      return { action: "wake", context: { ...base, status: "pending", reason: limitReason,
        summary: `${limitText(limitReason, input.nextAttemptCount, maxAttempts)} could not read the run. ${text} Examine the run yourself.` } };
    }
    return unchecked(result.reason, text);
  }
  if (instanceToken && result.isPrivate !== false) return companyTokenRequired();

  const name = result.workflowName ? `"${result.workflowName}" ` : "";
  const head = result.headSha ? ` (head ${result.headSha.slice(0, 7)})` : "";
  const context = {
    ...base,
    runStatus: result.runStatus,
    conclusion: result.conclusion,
    workflowName: result.workflowName,
    headSha: result.headSha,
  };
  if (result.completed) {
    return { action: "wake", context: { ...context, status: "completed", reason: null,
      summary: `The workflow run ${name}${ref.url} completed with conclusion ${result.conclusion}${head}.` } };
  }
  const pendingText = `The workflow run ${name}${ref.url} is ${result.runStatus}${head}.`;
  if (!finalCheck) return rescheduler(input, ref.intervalMs, timeoutAt)({ ...context, status: "pending", reason: null, summary: pendingText });
  return { action: "wake", context: { ...context, status: "pending", reason: limitReason,
    summary: `${limitText(limitReason, input.nextAttemptCount, maxAttempts)} found the run not completed. ${pendingText}` } };
}
