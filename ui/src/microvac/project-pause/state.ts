import type { Project } from "@paperclipai/shared";

/**
 * Microvac ADR 0030: what a person sees of a manual pause. A budget hold is
 * not a manual pause and keeps its own marker.
 */
export type ManualPauseState =
  | { kind: "paused"; note: string | null }
  | { kind: "snoozed"; resumeAt: Date; note: string | null };

type PauseFields = Pick<Project, "pausedAt" | "pauseReason"> &
  Partial<Pick<Project, "resumeAt" | "pauseNote">>;

export function manualPauseState(project: PauseFields | null | undefined): ManualPauseState | null {
  if (!project?.pausedAt || project.pauseReason !== "manual") return null;
  const note = project.pauseNote ?? null;
  if (project.resumeAt) return { kind: "snoozed", resumeAt: new Date(project.resumeAt), note };
  return { kind: "paused", note };
}

export function isManuallyPaused(project: PauseFields | null | undefined): boolean {
  return manualPauseState(project) !== null;
}

/**
 * Moves manually paused projects to the end of a sidebar list and keeps the
 * order of both groups. One pass, no copy when nothing is paused.
 */
export function pausedProjectsLast<T extends PauseFields>(projects: T[]): T[] {
  const active: T[] = [];
  const paused: T[] = [];
  for (const project of projects) (isManuallyPaused(project) ? paused : active).push(project);
  return paused.length === 0 ? projects : [...active, ...paused];
}

export const SNOOZE_SHORTCUTS = ["1w", "1m", "3m", "6m"] as const;
export type SnoozeShortcut = (typeof SNOOZE_SHORTCUTS)[number];

/** The resume date of a shortcut, as a local `YYYY-MM-DD` day. */
export function snoozeShortcutDay(shortcut: SnoozeShortcut, now: Date = new Date()): string {
  const day = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (shortcut === "1w") day.setDate(day.getDate() + 7);
  else {
    const months = Number(shortcut.slice(0, -1));
    const wanted = day.getMonth() + months;
    day.setMonth(wanted);
    // 31 Jan + 1 month is the last day of February, not 3 March.
    if (day.getMonth() !== ((wanted % 12) + 12) % 12) day.setDate(0);
  }
  return localDay(day);
}

export function localDay(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** A `YYYY-MM-DD` day resumes at the start of that local day. */
export function resumeAtFromDay(day: string): Date {
  const [year, month, date] = day.split("-").map(Number);
  return new Date(year, month - 1, date);
}
