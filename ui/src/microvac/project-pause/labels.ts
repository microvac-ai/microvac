import type { ProjectResumeBehaviour } from "@paperclipai/shared";
import { t } from "@/i18n";
import type { SnoozeShortcut } from "./state";

// Static keys so the locale-usage check sees every label.

export function resumeBehaviourLabel(value: ProjectResumeBehaviour): string {
  switch (value) {
    case "resume_notify": return t("microvac.projectPause.behaviours.resume_notify");
    case "ask": return t("microvac.projectPause.behaviours.ask");
    case "resume_silent": return t("microvac.projectPause.behaviours.resume_silent");
  }
}

export function snoozeShortcutLabel(value: SnoozeShortcut): string {
  switch (value) {
    case "1w": return t("microvac.projectPause.shortcuts.1w");
    case "1m": return t("microvac.projectPause.shortcuts.1m");
    case "3m": return t("microvac.projectPause.shortcuts.3m");
    case "6m": return t("microvac.projectPause.shortcuts.6m");
  }
}
