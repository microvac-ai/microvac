import { t as T } from "@/i18n";
import { Brain, CirclePause, Gauge, Layers3 } from "lucide-react";
import type { TaskChatActivityPhaseItem } from "./task-chat-model";
import {
  toolActivityPresentation,
  type ToolFamily,
  type ToolIcon,
} from "./tool-taxonomy";
import { protocolActivityPresentation, providerNoticeSeverity } from "./task-chat-activity-presentation";

type Activity = TaskChatActivityPhaseItem["items"][number];
const labels: Record<ToolFamily, string> = {
  get terminal() { return T("components.taskChat.completedActivitySummary.ranCommands"); },
  get grep() { return T("components.taskChat.completedActivitySummary.searchedFiles"); },
  get search() { return T("components.taskChat.completedActivitySummary.searchedFiles"); },
  get read() { return T("components.taskChat.completedActivitySummary.readFiles"); },
  get edit() { return T("components.taskChat.completedActivitySummary.editedFiles"); },
  get web() { return T("components.taskChat.completedActivitySummary.searchedTheWeb"); },
  get plan() { return T("components.taskChat.completedActivitySummary.workedOnAPlan"); },
  get question() { return T("components.taskChat.completedActivitySummary.requestedInput"); },
  get agent() { return T("components.taskChat.completedActivitySummary.workedWithAgents"); },
  get safety() { return T("components.taskChat.completedActivitySummary.reviewedSafety"); },
  get image() { return T("components.taskChat.completedActivitySummary.workedWithImages"); },
  wait: "Waited",
  get mcp() { return T("components.taskChat.completedActivitySummary.usedConnectedTools"); },
  get other() { return T("components.taskChat.completedActivitySummary.usedTools"); },
};

/** Describe observed activities, never infer success from a finished group. */
export function completedActivitySummary(items: Activity[]) {
  const categories = new Map<
    string,
    { label: string; icon: ToolIcon; order: number }
  >();
  const add = (label: string, icon: ToolIcon, order = 0) => {
    const existing = categories.get(label);
    if (!existing || order < existing.order)
      categories.set(label, { label, icon, order });
  };
  const tools: Array<{
    family: ToolFamily;
    icon: ToolIcon;
    completed: boolean;
    order: number;
  }> = [];
  const quietGovernance: Array<{ label: string; single: string; icon: ToolIcon; order: number }> = [];
  const notices: Array<{
    summary: string | undefined;
    severity: "info" | "warning" | "error";
    icon: ToolIcon;
    order: number;
  }> = [];
  for (const [order, item] of items.entries()) {
    if (item.kind === "tool") {
      const p = toolActivityPresentation({
        name: item.rawName ?? item.name,
        target: item.target,
      });
      tools.push({ ...p, order, completed: item.status === "completed" });
    } else if (item.kind === "protocol") {
      if (
        item.surface === "provider_activity" &&
        item.family === "tool_execution"
      ) {
        const value = (label: string) =>
          item.details.find((d) => d.label === label)?.value;
        const p = toolActivityPresentation({
          name: value("Name"),
          operation: value("Operation"),
          transport: value("Transport"),
          namespace: value("Namespace"),
          target: value("Target"),
        });
        tools.push({ ...p, order, completed: item.status === "completed" });
      } else {
        const p = protocolActivityPresentation(item);
        if (!p) continue;
        if (item.surface === "provider_activity" && item.family === "provider_notice") {
          // Reuse only the normalized notice text already available in the row.
          const summary = item.summary?.trim()
            || item.details.find((entry) => entry.label === "Summary")?.value.trim();
          notices.push({ summary, severity: providerNoticeSeverity(item), icon: p.icon, order });
          continue;
        }
        if (item.surface === "provider_activity" && (item.family === "hook" || item.family === "safety")) {
          // A hook or reviewer that stopped an action is the headline of the
          // group; routine passes only describe a group with nothing else.
          if (p.tone === "blocked" || p.tone === "failed") add(p.completedLabel, p.icon, -1);
          else quietGovernance.push({ label: item.family === "hook" ? T("components.taskChat.completedActivitySummary.ranHooks") : T("components.taskChat.completedActivitySummary.autoReviewedActions"), single: p.completedLabel, icon: p.icon, order });
          continue;
        }
        if (item.surface === "provider_activity" && item.family === "verification") {
          // A failed check stays visible even when the compact label truncates.
          if (item.status === "failed") add(T("components.taskChat.completedActivitySummary.checkFailed"), p.icon, -1);
          else if (item.details.find((entry) => entry.label === "Status")?.value === "not_run") {
            const check = item.summary?.trim();
            const named = check && !/^verification-\d+$/.test(check);
            const label = named ? T("components.taskChat.completedActivitySummary.checkNotRunCheck", { check }) : T("components.taskChat.completedActivitySummary.checkNotRun");
            const detail = item.details.find(entry => entry.label === "Detail")?.value.trim();
            const reason = item.details.find(entry => entry.label === "Reason Code")?.value;
            const why = detail || (reason && reason !== "other" ? reason.replaceAll("_", " ") : null);
            add(why ? `${label} — ${why}` : label, p.icon, order);
          } else add(T("components.taskChat.completedActivitySummary.ranChecks"), p.icon, order);
          continue;
        }
        if (item.surface === "provider_activity" && item.eventType === "model.route.changed") {
          add(T("components.taskChat.completedActivitySummary.switchedModels"), p.icon, order);
          continue;
        }
        const family =
          item.surface === "provider_activity" ? item.family : item.surface;
        const label =
          (
            {
              research: "Searched the web",
              plan: "Worked on a plan",
              delegation: "Worked with agents",
              artifact: "Worked with artifacts",
              context: "Managed context",
              memory: "Checked memory",
              model_identity: "Checked model settings",
              review: "Worked in review mode",
              hook: "Ran hooks",
              safety: "Reviewed safety",
              terminal: "Ran commands",
              wait: "Waited",
              verification: "Ran checks",
              workspace_change: "Worked on files",
              workspace_file: "Referenced files",
              resource: "Added resources",
            } as Record<string, string>
          )[family] ?? T("components.taskChat.completedActivitySummary.usedTools");
        add(label, p.icon, order);
      }
    }
  }
  if (notices.length) {
    const strongest = notices.find((notice) => notice.severity === "error")
      ?? notices.find((notice) => notice.severity === "warning")
      ?? notices[0]!;
    const label = notices.length === 1
      ? strongest.summary || T("components.taskChat.completedActivitySummary.receivedAProviderUpdate")
      : strongest.severity === "error"
        ? T("components.taskChat.completedActivitySummary.providerErrorReported")
        : strongest.severity === "warning"
          ? T("components.taskChat.completedActivitySummary.providerWarningReported")
          : T("components.taskChat.completedActivitySummary.receivedProviderUpdates");
    // One notice category leaves room for actual work. Keep warnings and errors
    // visible when the compact label truncates other activity categories.
    add(label, strongest.icon, strongest.severity === "info" ? notices[0]!.order : -1);
  }
  const completedFamilies = new Set(
    tools.filter((tool) => tool.completed).map((tool) => tool.family),
  );
  // Merge repeated families and retries. Terminal is an action, not an exit-status claim.
  for (const tool of tools) {
    const succeeded = completedFamilies.has(tool.family);
    const label =
      tool.family === "read" && !succeeded
        ? T("components.taskChat.completedActivitySummary.checkedFiles")
        : tool.family === "edit" && !succeeded
          ? T("components.taskChat.completedActivitySummary.workedOnFiles")
          : labels[tool.family];
    add(label, tool.icon, tool.order);
  }
  if (!categories.size) {
    // One quiet hook or review names itself; several share a category label.
    if (quietGovernance.length === 1) add(quietGovernance[0]!.single, quietGovernance[0]!.icon, quietGovernance[0]!.order);
    else for (const quiet of quietGovernance) add(quiet.label, quiet.icon, quiet.order);
  }
  if (!categories.size) {
    if (items.some((item) => item.kind === "thinking"))
      add(T("components.taskChat.completedActivitySummary.thoughtThroughTheTask"), Brain);
    else if (items.some((item) => item.kind === "marker"))
      add(T("components.taskChat.completedActivitySummary.activityStopped"), CirclePause);
    else add(T("components.taskChat.completedActivitySummary.recordedUsage"), Gauge);
  }
  const values = [...categories.values()].sort((a, b) => a.order - b.order);
  const join = (parts: string[]) =>
    parts
      .map((p, i) => (i ? p.charAt(0).toLowerCase() + p.slice(1) : p))
      .join(", ");
  const fullLabel = join(values.map((v) => v.label));
  return {
    label:
      values.length > 3
        ? T("components.taskChat.completedActivitySummary.valueAndMore", { value: join(values.slice(0, 2).map((v) => v.label)) })
        : fullLabel,
    fullLabel,
    icon: values.length === 1 ? values[0].icon : Layers3,
  };
}
