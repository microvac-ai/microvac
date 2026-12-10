import type { Project } from "@paperclipai/shared";
import { t } from "@/i18n";
import { formatDate } from "@/lib/utils";
import { manualPauseState } from "./state";

const shortDay = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });

/**
 * Sidebar badge of a manually paused or snoozed project (ADR 0030). Short so
 * the project name keeps the room; the full text is on hover.
 */
export function ProjectPauseSidebarMarker({ project }: { project: Pick<Project, "pausedAt" | "pauseReason" | "resumeAt" | "pauseNote"> }) {
  const state = manualPauseState(project);
  if (!state) return null;
  const label = state.kind === "snoozed"
    ? t("microvac.projectPause.badgeUntil", { date: shortDay.format(state.resumeAt) })
    : t("microvac.projectPause.badgePaused");
  const full = state.kind === "snoozed"
    ? t("microvac.projectPause.badgeSnoozed", { date: formatDate(state.resumeAt) })
    : t("microvac.projectPause.badgePaused");
  return (
    <span
      title={state.note ? `${full} — ${state.note}` : full}
      aria-label={full}
      data-project-pause={state.kind}
      className="ml-auto shrink-0 whitespace-nowrap rounded-full bg-muted px-1.5 py-0.5 text-(length:--text-micro) font-medium leading-none text-muted-foreground"
    >
      {label}
    </span>
  );
}
