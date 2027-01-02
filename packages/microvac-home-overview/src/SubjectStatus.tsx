/**
 * How the home page shows where a subject is. Each state has one icon, one
 * color and one word, and the colors are those of the task statuses.
 */
import type { ReactNode } from "react";
import { cn, i18n, icons, Link, StatusIcon } from "@microvac/ui";
import type { Progress, SubjectState } from "./home-model.js";
import { NAMESPACE } from "./messages.js";

const TINTS = {
  amber: "border-(--decision-card-tint-amber-border) bg-(--decision-card-tint-amber-bg)",
  red: "border-(--decision-card-tint-red-border) bg-(--decision-card-tint-red-bg)",
  blue: "border-(--decision-card-tint-blue-border) bg-(--decision-card-tint-blue-bg)",
  green: "border-(--decision-card-tint-green-border) bg-(--decision-card-tint-green-bg)",
  neutral: "border-(--decision-card-tint-neutral-border) bg-(--decision-card-tint-neutral-bg)",
};
const TINT_OF: Record<SubjectState, keyof typeof TINTS> = { waiting: "amber", blocked: "red", running: "blue", idle: "neutral", done: "green" };
/** The task status whose icon a state borrows; a decision that waits has its own icon. */
const STATUS_OF = { blocked: "blocked", running: "in_progress", idle: "backlog", done: "done" } as const;

/** Decorative: a word always comes with it. */
export function StateIcon({ state, size = "md" }: { state: SubjectState; size?: "sm" | "md" | "lg" }) {
  return (
    <span aria-hidden="true" className="inline-flex shrink-0">
      {state === "waiting" ? <icons.Hand className={cn("text-(--status-task-icon-todo)", size === "sm" ? "size-3.5" : size === "md" ? "size-4" : "size-5")} /> : <StatusIcon status={STATUS_OF[state]} size={size} />}
    </span>
  );
}

export function StateMark({ state }: { state: SubjectState }) {
  return <span className={cn("flex size-9 shrink-0 items-center justify-center rounded-md border", TINTS[TINT_OF[state]])}><StateIcon state={state} size="lg" /></span>;
}

export function StateBadge({ state }: { state: SubjectState }) {
  const { t } = i18n.useTranslation(NAMESPACE);
  return (
    <span data-subject-state={state} className={cn("inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium text-foreground", TINTS[TINT_OF[state]])}>
      <StateIcon state={state} size="sm" />
      {t(`home.state.${state}`)}
    </span>
  );
}

/** A number of the page, in the color of its state. Zero is good news or no news, so it stays neutral. */
export function Tile({ state, value, label, hint, to }: { state: SubjectState; value: number | undefined; label: string; hint?: ReactNode; to?: string }) {
  const content = (
    <>
      <span className="flex items-center gap-2">
        <StateIcon state={state} size="lg" />
        <span className="text-2xl font-semibold tabular-nums text-foreground">{value ?? "—"}</span>
      </span>
      <span className="text-xs font-medium text-foreground">{label}</span>
      {hint ? <span className="truncate text-xs text-muted-foreground">{hint}</span> : null}
    </>
  );
  const className = cn("flex min-w-0 flex-col gap-1 rounded-lg border p-3", TINTS[value ? TINT_OF[state] : "neutral"]);
  return to ? <Link to={to} data-tile={state} className={cn(className, "no-underline transition-opacity hover:opacity-80")}>{content}</Link> : <div data-tile={state} className={className}>{content}</div>;
}

const SEGMENTS = [
  { key: "done", status: "done", color: "var(--status-task-done)" },
  { key: "inReview", status: "in_review", color: "var(--status-task-in_review)" },
  { key: "inProgress", status: "in_progress", color: "var(--status-task-in_progress)" },
  { key: "blocked", status: "blocked", color: "var(--status-task-blocked)" },
] as const;

/** The part of the tasks in each status; what nobody started stays empty. */
export function ProgressBar({ progress, label }: { progress: Progress; label: string }) {
  const { t } = i18n.useTranslation(NAMESPACE);
  const { total, done } = progress;
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={total}
      aria-valuenow={done}
      aria-valuetext={t("home.progress", { done, total })}
      className="flex h-2 w-full overflow-hidden rounded-full bg-muted"
    >
      {SEGMENTS.map(({ key, color }) => (progress[key] > 0 ? <span key={key} data-segment={key} style={{ width: `${(100 * progress[key]) / total}%`, backgroundColor: color }} /> : null))}
    </div>
  );
}

/** The bar of a subject, then how many tasks are in each status. */
export function SubjectProgress({ progress, title }: { progress: Progress; title: string }) {
  const { t } = i18n.useTranslation(NAMESPACE);
  const { total, done, doneSince } = progress;
  if (total === 0) return <p className="text-xs text-muted-foreground">{t("home.noTask")}</p>;
  const todo = SEGMENTS.reduce((rest, { key }) => rest - progress[key], total);
  const counts = [...SEGMENTS.filter(({ key }) => key !== "done").map(({ key, status }) => ({ status, count: progress[key] })), { status: "todo", count: todo }];
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-baseline justify-between gap-2 text-xs text-muted-foreground">
        <span className="font-medium tabular-nums text-foreground">{t("home.progress", { done, total })}</span>
        {doneSince > 0 ? <span className="tabular-nums">{t("home.doneSince", { count: doneSince })}</span> : null}
      </div>
      <ProgressBar progress={progress} label={title} />
      <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs tabular-nums text-muted-foreground">
        {counts.map(({ status, count }) => (count > 0 ? <span key={status} className="inline-flex items-center gap-1"><StatusIcon status={status} size="sm" className="motion-safe:animate-none" />{count}</span> : null))}
      </div>
    </div>
  );
}
