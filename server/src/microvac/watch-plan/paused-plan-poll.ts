// Watch plan paused-plan poller (ADR 0037 / MON-1785, MON-1787): the
// `pollPausedPlanHead` dependency `scheduler-hook.ts` uses to invalidate a
// paused plan, wired into production in `services/heartbeat/scheduling.ts`.
// Read-only (`GET /repos/{o}/{r}/pulls/{n}`), the same lightweight PR
// snapshot `pr_merge` and the DB test harness already use.
import { parseGitHubPullRequestUrl } from "@paperclipai/shared";
import { fetchPullRequestSnapshot, type PrCiFetch } from "../pr-ci-monitor/github.js";
import type { PrCiCredential } from "../pr-ci-monitor/decide.js";
import type { PausedPlanHeadPoll } from "./scheduler-hook.js";

export interface PausedPlanHeadPollerDeps {
  resolveCredential: (companyId: string, issueId: string) => Promise<PrCiCredential | null>;
  fetch?: PrCiFetch;
}

export type PausedPlanHeadPoller = (input: {
  companyId: string;
  issueId: string;
  planId: string;
  prUrl: string;
}) => Promise<PausedPlanHeadPoll>;

/**
 * Builds the poller a paused watch plan uses to notice a new commit or an
 * external merge/close on its pull request (MON-1785). `unavailable` on any
 * missing credential or GitHub read failure, so the caller just reschedules:
 * a paused plan without working GitHub access stays paused, it never fails
 * loudly from this poll alone.
 */
export function createPausedPlanHeadPoller(deps: PausedPlanHeadPollerDeps): PausedPlanHeadPoller {
  return async function pollPausedPlanHead(input): Promise<PausedPlanHeadPoll> {
    const ref = parseGitHubPullRequestUrl(input.prUrl);
    if (!ref) return { kind: "unavailable" };
    const credential = await deps.resolveCredential(input.companyId, input.issueId).catch(() => null);
    if (!credential) return { kind: "unavailable" };
    const snapshot = await fetchPullRequestSnapshot({ ref, token: credential.token, fetch: deps.fetch });
    if (!snapshot.ok) return { kind: "unavailable" };
    if (snapshot.snapshot.merged) {
      return { kind: "closed_externally", reason: `The pull request ${ref.url} was merged outside the watch plan.` };
    }
    if (snapshot.snapshot.state === "closed") {
      return { kind: "closed_externally", reason: `The pull request ${ref.url} was closed without a merge, outside the watch plan.` };
    }
    const headSha = snapshot.snapshot.headSha;
    if (!headSha) return { kind: "unavailable" };
    return { kind: "head", headSha };
  };
}
