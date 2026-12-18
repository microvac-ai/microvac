/**
 * Client face of the `watch-plan-checklist` plugin (MON-1818, ADR 0037,
 * sub-brique E of MON-1769): a per-check status list for the issue's active
 * watch plan (`watch_plan` monitor, MON-1768/1785/1787) in the task detail
 * view (`paperclip.taskDetailView`). Works on any watch plan — ad-hoc or
 * expanded from a project template — since it only reads
 * `GET /api/issues/:id/watch-plan` through the host's own API client and
 * query cache (same polling convention as `useAgentRunWatch`'s host-provided
 * subscription, but over a plain polled GET since the plan has no live
 * channel). Nothing renders when the issue has no watch plan.
 */
import { api, Badge, cn, useQuery } from "@microvac/ui";
import { useT } from "./i18n.js";
import type { GetWatchPlanResponse, WatchPlanView, WatchPlanViewCheck } from "./types.js";

export const name = "@microvac/plugin-watch-plan";
export const inject = ["slots"];

/** `paperclipSlotKey("taskDetailView")` in `ui/src/microvac/kernel/paperclip-slots.tsx`. */
export const TASK_DETAIL_VIEW_SLOT = "paperclip.taskDetailView";

export interface SlotContext {
  companyId?: string | null;
  entityId?: string | null;
  entityType?: string | null;
}

interface SlotOwner {
  context?: SlotContext;
}

interface WatchPlanChecklistClientContext {
  slots: { register(options: { name: string; id: string }, component: (props: SlotOwner) => unknown): () => void };
  effect(start: () => () => void, label?: string): unknown;
}

/** While the plan is still walking its checks, poll for the next status (no live channel for watch plans). */
const POLL_INTERVAL_MS = 15_000;

function isNotFound(error: unknown): boolean {
  return typeof error === "object" && error !== null && "status" in error && error.status === 404;
}

/** Only an actively progressing plan still changes server-side; an absent or finished one never will again. */
function isLivePlan(plan: WatchPlanView | null | undefined): boolean {
  return plan?.status === "running" || plan?.status === "paused";
}

function useWatchPlan(issueId: string | null) {
  return useQuery<GetWatchPlanResponse>({
    queryKey: ["microvac-watch-plan-checklist", issueId ?? ""],
    queryFn: () => api.get<GetWatchPlanResponse>(`/issues/${encodeURIComponent(issueId!)}/watch-plan`),
    enabled: issueId !== null,
    refetchInterval: (query) =>
      isNotFound(query.state.error) || !isLivePlan(query.state.data?.plan) ? false : POLL_INTERVAL_MS,
    refetchOnWindowFocus: false,
    retry: false,
  });
}

function formattedDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(date);
}

const KNOWN_CHECK_TYPES = ["pr_ci", "pr_merge", "workflow_on_sha", "npm_version", "http_content_match", "external_service"] as const;

function checkTypeLabel(t: ReturnType<typeof useT>, type: string): string {
  return (KNOWN_CHECK_TYPES as readonly string[]).includes(type) ? t(`check.${type}`) : type;
}

function CheckRow({ check, current, t }: { check: WatchPlanViewCheck; current: boolean; t: ReturnType<typeof useT> }) {
  return (
    <li
      className={cn("flex items-center gap-2 py-1", current && "font-medium")}
      data-check-type={check.type}
      data-check-status={check.status}
      aria-current={current ? "step" : undefined}
    >
      <Badge data-check-status={check.status}>{t(`status.${check.status}`)}</Badge>
      <span>{checkTypeLabel(t, check.type)}</span>
    </li>
  );
}

function ChecklistBody({ plan, t }: { plan: WatchPlanView; t: ReturnType<typeof useT> }) {
  return (
    <div className="watch-plan-checklist" data-watch-plan-status={plan.status}>
      <h3 className="text-sm font-semibold">{t("title")}</h3>
      <ul className="mt-1">
        {plan.checks.map((check, index) => (
          <CheckRow key={`${check.type}-${index}`} check={check} current={index === plan.currentCheckIndex} t={t} />
        ))}
      </ul>
      {plan.status === "running" && plan.nextCheckAt ? (
        <p className="mt-1 text-xs text-muted-foreground">
          <time dateTime={plan.nextCheckAt}>{t("nextCheck", { date: formattedDate(plan.nextCheckAt) })}</time>
        </p>
      ) : null}
      {plan.status === "paused" && plan.pausedReason ? (
        <p className="mt-1 text-xs text-destructive" role="alert">
          {t("pausedReason", { reason: plan.pausedReason })}
        </p>
      ) : null}
      {plan.headSha ? <p className="mt-1 text-xs text-muted-foreground">{t("restartedAt", { sha: plan.headSha.slice(0, 7) })}</p> : null}
    </div>
  );
}

export function WatchPlanChecklistOccupant(props: SlotOwner) {
  const t = useT();
  const context = props.context;
  const issueId = context?.entityType === "issue" ? (context.entityId ?? null) : null;
  const query = useWatchPlan(issueId);
  const plan = query.data?.plan ?? null;

  if (!issueId || isNotFound(query.error)) return null;
  if (query.error) return <p role="alert" className="text-xs text-destructive">{t("loadError")}</p>;
  if (!plan) return null;
  return <ChecklistBody plan={plan} t={t} />;
}

export function apply(ctx: WatchPlanChecklistClientContext) {
  ctx.effect(
    () => ctx.slots.register({ name: TASK_DETAIL_VIEW_SLOT, id: name }, WatchPlanChecklistOccupant),
    "watch-plan-checklist: task detail checklist",
  );
}
