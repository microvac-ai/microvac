import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Moon, Pause, Play } from "lucide-react";
import {
  DEFAULT_PROJECT_RESUME_BEHAVIOUR,
  PROJECT_RESUME_BEHAVIOURS,
  type Project,
  type ProjectResumeBehaviour,
} from "@paperclipai/shared";
import { useTranslation } from "@/i18n";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useToastActions } from "@/context/ToastContext";
import { queryKeys } from "@/lib/queryKeys";
import { formatDate } from "@/lib/utils";
import { projectPauseApi } from "./api";
import { resumeBehaviourLabel, snoozeShortcutLabel } from "./labels";
import { localDay, manualPauseState, resumeAtFromDay, SNOOZE_SHORTCUTS, snoozeShortcutDay } from "./state";

type Mode = "pause" | "snooze";

function useInvalidateProject(project: Pick<Project, "id" | "companyId" | "urlKey">) {
  const queryClient = useQueryClient();
  return () => {
    queryClient.invalidateQueries({ queryKey: queryKeys.projects.detail(project.id) });
    if (project.urlKey) queryClient.invalidateQueries({ queryKey: queryKeys.projects.detail(project.urlKey) });
    queryClient.invalidateQueries({ queryKey: queryKeys.projects.all(project.companyId) });
  };
}

/** The Pause / Snooze / Resume controls of a project page (ADR 0030). */
export function ProjectPauseControls({
  project,
  defaultResumeBehaviour = DEFAULT_PROJECT_RESUME_BEHAVIOUR,
}: {
  project: Project;
  defaultResumeBehaviour?: ProjectResumeBehaviour;
}) {
  const { t } = useTranslation();
  const { pushToast } = useToastActions();
  const invalidate = useInvalidateProject(project);
  const [mode, setMode] = useState<Mode | null>(null);
  const state = manualPauseState(project);
  const resume = useMutation({
    mutationFn: () => projectPauseApi.resume(project.id),
    onSuccess: invalidate,
    onError: (error) => pushToast({ title: error instanceof Error ? error.message : String(error), tone: "error" }),
  });
  // A budget hold is lifted by raising the budget, not from here.
  if (project.pauseReason === "budget" && project.pausedAt) return null;

  if (state) {
    return (
      <div className="flex flex-wrap items-center gap-2" data-testid="project-pause-banner">
        <span className="inline-flex items-center gap-2 rounded-full border border-border bg-muted px-3 py-1 text-(length:--text-micro) font-medium text-muted-foreground">
          {state.kind === "snoozed" ? <Moon className="h-3 w-3" /> : <Pause className="h-3 w-3" />}
          {state.kind === "snoozed"
            ? t("microvac.projectPause.bannerSnoozed", { date: formatDate(state.resumeAt) })
            : t("microvac.projectPause.bannerPaused")}
        </span>
        <span className="text-xs text-muted-foreground">{state.note ?? t("microvac.projectPause.bannerHint")}</span>
        <Button size="sm" variant="outline" disabled={resume.isPending} onClick={() => resume.mutate()}>
          <Play className="h-3.5 w-3.5" />
          {resume.isPending ? t("microvac.projectPause.resuming") : t("microvac.projectPause.resume")}
        </Button>
      </div>
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button size="sm" variant="outline" onClick={() => setMode("pause")}>
        <Pause className="h-3.5 w-3.5" />
        {t("microvac.projectPause.pause")}
      </Button>
      <Button size="sm" variant="outline" onClick={() => setMode("snooze")}>
        <Moon className="h-3.5 w-3.5" />
        {t("microvac.projectPause.snooze")}
      </Button>
      {mode ? (
        <PauseProjectDialog
          mode={mode}
          project={project}
          defaultResumeBehaviour={defaultResumeBehaviour}
          onClose={() => setMode(null)}
          onDone={invalidate}
        />
      ) : null}
    </div>
  );
}

export function PauseProjectDialog({
  mode,
  project,
  defaultResumeBehaviour,
  onClose,
  onDone,
  now = new Date(),
}: {
  mode: Mode;
  project: Pick<Project, "id" | "name">;
  defaultResumeBehaviour: ProjectResumeBehaviour;
  onClose: () => void;
  onDone: () => void;
  now?: Date;
}) {
  const { t } = useTranslation();
  const { pushToast } = useToastActions();
  const [note, setNote] = useState("");
  const [stopActiveRuns, setStopActiveRuns] = useState(false);
  const [day, setDay] = useState(() => snoozeShortcutDay("1m", now));
  const [behaviour, setBehaviour] = useState<ProjectResumeBehaviour>(defaultResumeBehaviour);
  const today = localDay(now);
  const dayValid = mode === "pause" || (/^\d{4}-\d{2}-\d{2}$/.test(day) && day > today);
  const submit = useMutation({
    mutationFn: () => {
      const trimmed = note.trim() || undefined;
      return mode === "pause"
        ? projectPauseApi.pause(project.id, { note: trimmed, stopActiveRuns })
        : projectPauseApi.snooze(project.id, {
          resumeAt: resumeAtFromDay(day).toISOString(),
          resumeBehaviour: behaviour,
          note: trimmed,
          stopActiveRuns,
        });
    },
    onSuccess: () => {
      onDone();
      onClose();
    },
    onError: (error) => pushToast({ title: error instanceof Error ? error.message : String(error), tone: "error" }),
  });

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {mode === "pause"
              ? t("microvac.projectPause.pauseTitle", { name: project.name })
              : t("microvac.projectPause.snoozeTitle", { name: project.name })}
          </DialogTitle>
          <DialogDescription>
            {mode === "pause" ? t("microvac.projectPause.pauseDescription") : t("microvac.projectPause.snoozeDescription")}
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (dayValid) submit.mutate();
          }}
        >
          {mode === "snooze" ? (
            <div className="space-y-2">
              <Label htmlFor="project-snooze-day">{t("microvac.projectPause.resumeOn")}</Label>
              <div className="flex flex-wrap gap-2">
                {SNOOZE_SHORTCUTS.map((shortcut) => {
                  const value = snoozeShortcutDay(shortcut, now);
                  return (
                    <Button
                      key={shortcut}
                      type="button"
                      size="sm"
                      variant={value === day ? "secondary" : "outline"}
                      aria-pressed={value === day}
                      onClick={() => setDay(value)}
                    >
                      {snoozeShortcutLabel(shortcut)}
                    </Button>
                  );
                })}
              </div>
              <Input
                id="project-snooze-day"
                type="date"
                min={localDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1))}
                value={day}
                aria-invalid={!dayValid}
                onChange={(event) => setDay(event.target.value)}
              />
              {!dayValid ? <p className="text-xs text-destructive">{t("microvac.projectPause.pickFutureDate")}</p> : null}
              <Label htmlFor="project-snooze-behaviour">{t("microvac.projectPause.resumeBehaviour")}</Label>
              <NativeSelect
                id="project-snooze-behaviour"
                value={behaviour}
                onChange={(event) => setBehaviour(event.target.value as ProjectResumeBehaviour)}
              >
                {PROJECT_RESUME_BEHAVIOURS.map((value) => (
                  <option key={value} value={value}>{resumeBehaviourLabel(value)}</option>
                ))}
              </NativeSelect>
            </div>
          ) : null}
          <div className="space-y-2">
            <Label htmlFor="project-pause-note">{t("microvac.projectPause.note")}</Label>
            <Textarea
              id="project-pause-note"
              value={note}
              maxLength={2000}
              placeholder={t("microvac.projectPause.notePlaceholder")}
              onChange={(event) => setNote(event.target.value)}
            />
          </div>
          <label className="flex items-start gap-2 text-sm">
            <Checkbox
              checked={stopActiveRuns}
              onCheckedChange={(checked) => setStopActiveRuns(checked === true)}
              aria-describedby="project-pause-stop-hint"
            />
            <span>
              {t("microvac.projectPause.stopActiveRuns")}
              <span id="project-pause-stop-hint" className="block text-xs text-muted-foreground">
                {t("microvac.projectPause.stopActiveRunsHint")}
              </span>
            </span>
          </label>
          <DialogFooter className="items-center">
            <Button type="button" variant="ghost" onClick={onClose}>{t("microvac.projectPause.cancel")}</Button>
            <Button type="submit" disabled={!dayValid || submit.isPending}>
              {mode === "pause" ? t("microvac.projectPause.confirmPause") : t("microvac.projectPause.confirmSnooze")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
