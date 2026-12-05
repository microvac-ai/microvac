import { t as T } from "@/i18n";
import {
  AlertTriangle,
  BookOpen,
  Bot,
  CircleCheck,
  CircleDashed,
  CircleX,
  Box,
  Clock3,
  Database,
  FileCheck2,
  FilePenLine,
  FileText,
  Globe,
  Info,
  ListChecks,
  PackageCheck,
  Search,
  TerminalSquare,
  Users,
} from "lucide-react";
import type {
  TaskChatMaterializedResourceItem,
  TaskChatProtocolItem,
  TaskChatProviderActivityItem,
  TaskChatWorkspaceChangeItem,
  TaskChatWorkspaceFileItem,
} from "./task-chat-model";
import {
  humanizeToolName,
  isGenericToolName,
  retriedLabel,
  sentenceRowLabel,
  SUBJECT_FAMILIES,
  subjectRowLabel,
  toolActivityPresentation,
  type ToolIcon,
} from "./tool-taxonomy";
import { governancePresentation, type GovernanceTone } from "./governance-presentation";

export interface TaskChatActivityPresentation {
  icon: ToolIcon;
  runningLabel: string;
  completedLabel: string;
  failedLabel?: string;
  interruptedLabel?: string;
  detail?: string;
  /** Governance rows tint a stopped action and carry its reason as a note. */
  tone?: GovernanceTone;
  note?: string;
}

export function providerNoticeSeverity(item: TaskChatProviderActivityItem): "info" | "warning" | "error" {
  const severity = item.details.find((entry) => entry.label === "Severity")?.value;
  if (item.status === "failed" || severity === "error") return "error";
  return severity === "info" ? "info" : "warning";
}

function providerDetail(item: TaskChatProviderActivityItem, ...labels: string[]): string | undefined {
  return item.details.find((entry) => labels.includes(entry.label))?.value;
}

function meaningfulToolDetail(value: string | undefined): string | undefined {
  if (!value || isGenericToolName(value) || /^tool(?:\s+|_)call\b/i.test(value)) return undefined;
  return value;
}

/** Host and path without scheme or query, for one-line web activity. */
export function compactUrl(href: string): string {
  try {
    const url = new URL(href);
    const path = url.pathname === "/" ? "" : url.pathname.replace(/\/$/, "");
    return `${url.hostname.replace(/^www\./, "")}${path}`;
  } catch {
    return href;
  }
}

/** Whole-second duration such as "30s" or "2m 5s" from a millisecond detail. */
export function durationLabel(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const ms = Number(value);
  if (!Number.isFinite(ms) || ms < 0) return undefined;
  const totalSeconds = Math.round(ms / 1000);
  if (totalSeconds < 60) return `${totalSeconds}s`;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return seconds === 0 ? `${minutes}m` : `${minutes}m ${seconds}s`;
}

function modelRouteDetail(item: TaskChatProviderActivityItem): string | undefined {
  const from = providerDetail(item, T("components.taskChat.taskChatActivityPresentation.fromModel")) ?? providerDetail(item, T("components.taskChat.taskChatActivityPresentation.requestedModel"));
  const to = providerDetail(item, T("components.taskChat.taskChatActivityPresentation.effectiveModel"));
  if (!to || to === "unknown") return undefined;
  const reason = providerDetail(item, "Reason");
  const route = from && from !== "unknown" && from !== to ? `${from} → ${to}` : to;
  return reason && reason !== "provider reroute" ? `${route} · ${reason}` : route;
}

export function providerActivityPresentation(item: TaskChatProviderActivityItem): TaskChatActivityPresentation {
  const detail = item.summary
    ?? providerDetail(item, "Query", "URL", "Target", "Name", "Reference", "Reason", "Summary");
  switch (item.family) {
    case "research": {
      const action = providerDetail(item, "Action")?.toLowerCase();
      const query = providerDetail(item, "Query");
      const url = providerDetail(item, "Url");
      if (action === "open_page") {
        return { icon: Globe, runningLabel: T("components.taskChat.taskChatActivityPresentation.openingAWebPage"), completedLabel: T("components.taskChat.taskChatActivityPresentation.openedAWebPage"), failedLabel: T("components.taskChat.taskChatActivityPresentation.couldnTOpenThe"), interruptedLabel: T("components.taskChat.taskChatActivityPresentation.stoppedOpeningTheWeb"), detail: url ? compactUrl(url) : detail };
      }
      if (action === "find_in_page") {
        const pattern = providerDetail(item, "Pattern");
        return { icon: Search, runningLabel: T("components.taskChat.taskChatActivityPresentation.searchingThePage"), completedLabel: T("components.taskChat.taskChatActivityPresentation.searchedThePage"), failedLabel: T("components.taskChat.taskChatActivityPresentation.pageSearchFailed"), interruptedLabel: T("components.taskChat.taskChatActivityPresentation.pageSearchStopped"), detail: [pattern ? `“${pattern}”` : undefined, url ? compactUrl(url) : undefined].filter(Boolean).join(" in ") || detail };
      }
      return { icon: Search, runningLabel: T("components.taskChat.taskChatActivityPresentation.searchingTheWeb"), completedLabel: T("components.taskChat.taskChatActivityPresentation.searchedTheWeb"), failedLabel: T("components.taskChat.taskChatActivityPresentation.webSearchFailed"), interruptedLabel: T("components.taskChat.taskChatActivityPresentation.webSearchStopped"), detail: query ? `“${query}”` : detail };
    }
    case "tool_execution": {
      const name = providerDetail(item, "Name");
      const target = providerDetail(item, "Target");
      const progress = providerDetail(item, "Progress");
      const tool = toolActivityPresentation({
        name,
        transport: providerDetail(item, "Transport"),
        namespace: providerDetail(item, "Namespace"),
        operation: providerDetail(item, "Operation"),
        target,
        progress,
      });
      const subject = meaningfulToolDetail(providerDetail(item, "Subject"));
      // The tool's own name repeated as its activity says nothing new.
      const describes = (value: string | undefined) =>
        value && !(name && humanizeToolName(value) === humanizeToolName(name)) ? value : undefined;
      const boundedActivity = describes(subject)
        ?? describes(meaningfulToolDetail(item.summary))
        ?? describes(meaningfulToolDetail(progress))
        ?? describes(meaningfulToolDetail(target));
      // People read what a tool did, never its technical name; another
      // server's tools still say where they came from.
      const source = tool.sourceLabel && tool.sourceLabel !== "Paperclip" ? tool.sourceLabel : undefined;
      // With a concrete subject the row reads like a settled one: "Read u1.txt",
      // "$ npm test" (TaskChatRunnerActivityGroup's tool rows).
      // Settled rows classify by the name alone (TaskChatRunnerActivityGroup).
      const settled = toolActivityPresentation({ name, target });
      if (settled.sentenceSubject && subject && boundedActivity === subject) {
        return {
          icon: settled.icon,
          runningLabel: sentenceRowLabel(settled.runningLabel),
          completedLabel: sentenceRowLabel(settled.completedLabel),
          failedLabel: sentenceRowLabel(settled.failedLabel),
          interruptedLabel: sentenceRowLabel(settled.interruptedLabel),
          detail: [subject, source].filter(Boolean).join(" · "),
        };
      }
      const concrete = Boolean(boundedActivity && (boundedActivity === subject || boundedActivity === meaningfulToolDetail(target)))
        && SUBJECT_FAMILIES.has(settled.family);
      if (concrete) {
        const terminal = settled.family === "terminal";
        return {
          icon: settled.icon,
          runningLabel: subjectRowLabel(settled.runningLabel, false),
          completedLabel: subjectRowLabel(settled.completedLabel, terminal),
          failedLabel: subjectRowLabel(settled.failedLabel, false),
          interruptedLabel: subjectRowLabel(settled.interruptedLabel, false),
          detail: [terminal ? `$ ${boundedActivity}` : boundedActivity, source].filter(Boolean).join(" · "),
        };
      }
      return {
        icon: tool.icon,
        runningLabel: tool.runningLabel,
        completedLabel: tool.completedLabel,
        failedLabel: tool.failedLabel,
        interruptedLabel: tool.interruptedLabel,
        detail: [boundedActivity, source].filter(Boolean).join(" · ") || undefined,
      };
    }
    case "plan_proposal":
      return { icon: FileText, runningLabel: T("components.taskChat.taskChatActivityPresentation.writingAPlan"), completedLabel: T("components.taskChat.taskChatActivityPresentation.proposedAPlan"), failedLabel: T("components.taskChat.taskChatActivityPresentation.planProposalFailed"), interruptedLabel: T("components.taskChat.taskChatActivityPresentation.planProposalStopped"), detail };
    case "plan":
      return { icon: ListChecks, runningLabel: T("components.taskChat.taskChatActivityPresentation.updatingThePlan"), completedLabel: T("components.taskChat.taskChatActivityPresentation.updatedThePlan"), failedLabel: T("components.taskChat.taskChatActivityPresentation.planUpdateFailed"), interruptedLabel: T("components.taskChat.taskChatActivityPresentation.planUpdateStopped"), detail };
    case "delegation": {
      const action = providerDetail(item, "Action")?.toLowerCase();
      if (action === "message") return { icon: Users, runningLabel: T("components.taskChat.taskChatActivityPresentation.messagingASubagent"), completedLabel: T("components.taskChat.taskChatActivityPresentation.messagedASubagent"), failedLabel: T("components.taskChat.taskChatActivityPresentation.subagentMessageFailed"), interruptedLabel: T("components.taskChat.taskChatActivityPresentation.subagentMessageStopped"), detail };
      if (action === "resume") return { icon: Users, runningLabel: T("components.taskChat.taskChatActivityPresentation.resumingASubagent"), completedLabel: T("components.taskChat.taskChatActivityPresentation.resumedASubagent"), failedLabel: T("components.taskChat.taskChatActivityPresentation.couldnTResumeThe"), interruptedLabel: T("components.taskChat.taskChatActivityPresentation.subagentResumeStopped"), detail };
      if (action === "close") return { icon: Users, runningLabel: T("components.taskChat.taskChatActivityPresentation.closingASubagent"), completedLabel: T("components.taskChat.taskChatActivityPresentation.closedASubagent"), failedLabel: T("components.taskChat.taskChatActivityPresentation.couldnTCloseThe"), interruptedLabel: T("components.taskChat.taskChatActivityPresentation.subagentCloseStopped"), detail };
      if (action === "wait") return { icon: Users, runningLabel: T("components.taskChat.taskChatActivityPresentation.waitingForSubagents"), completedLabel: T("components.taskChat.taskChatActivityPresentation.finishedWaitingForSubagents"), failedLabel: T("components.taskChat.taskChatActivityPresentation.subagentWaitFailed"), interruptedLabel: T("components.taskChat.taskChatActivityPresentation.stoppedWaitingForSubagents"), detail };
      return { icon: Users, runningLabel: T("components.taskChat.taskChatActivityPresentation.startingASubagent"), completedLabel: T("components.taskChat.taskChatActivityPresentation.startedASubagent"), failedLabel: T("components.taskChat.taskChatActivityPresentation.subagentStartFailed"), interruptedLabel: T("components.taskChat.taskChatActivityPresentation.subagentStartStopped"), detail };
    }
    case "model_identity":
      return item.eventType === "model.route.changed"
        ? { icon: Bot, runningLabel: T("components.taskChat.taskChatActivityPresentation.switchingModels"), completedLabel: T("components.taskChat.taskChatActivityPresentation.switchedModels"), failedLabel: T("components.taskChat.taskChatActivityPresentation.modelSwitchFailed"), interruptedLabel: T("components.taskChat.taskChatActivityPresentation.modelSwitchStopped"), detail: modelRouteDetail(item) ?? detail }
        : { icon: Bot, runningLabel: T("components.taskChat.taskChatActivityPresentation.verifyingTheModel"), completedLabel: T("components.taskChat.taskChatActivityPresentation.verifiedTheModel"), failedLabel: T("components.taskChat.taskChatActivityPresentation.modelVerificationFailed"), interruptedLabel: T("components.taskChat.taskChatActivityPresentation.modelVerificationStopped"), detail };
    case "context":
      return { icon: Database, runningLabel: T("components.taskChat.taskChatActivityPresentation.compactingContext"), completedLabel: T("components.taskChat.taskChatActivityPresentation.compactedContext"), failedLabel: T("components.taskChat.taskChatActivityPresentation.contextCompactionFailed"), interruptedLabel: T("components.taskChat.taskChatActivityPresentation.contextCompactionStopped"), detail };
    case "artifact": {
      const viewed = item.eventType === "artifact.viewed";
      return viewed
        ? { icon: Box, runningLabel: T("components.taskChat.taskChatActivityPresentation.viewingAnArtifact"), completedLabel: T("components.taskChat.taskChatActivityPresentation.viewedAnArtifact"), failedLabel: T("components.taskChat.taskChatActivityPresentation.couldnTViewThe"), interruptedLabel: T("components.taskChat.taskChatActivityPresentation.artifactViewStopped"), detail }
        : { icon: Box, runningLabel: T("components.taskChat.taskChatActivityPresentation.generatingAnArtifact"), completedLabel: T("components.taskChat.taskChatActivityPresentation.generatedAnArtifact"), failedLabel: T("components.taskChat.taskChatActivityPresentation.artifactGenerationFailed"), interruptedLabel: T("components.taskChat.taskChatActivityPresentation.artifactGenerationStopped"), detail };
    }
    case "review": {
      const state = providerDetail(item, "State")?.toLowerCase();
      return state === "exited"
        ? { icon: FileCheck2, runningLabel: T("components.taskChat.taskChatActivityPresentation.leavingReviewMode"), completedLabel: T("components.taskChat.taskChatActivityPresentation.leftReviewMode"), failedLabel: T("components.taskChat.taskChatActivityPresentation.couldnTLeaveReview"), interruptedLabel: T("components.taskChat.taskChatActivityPresentation.reviewModeChangeStopped"), detail }
        : { icon: FileCheck2, runningLabel: T("components.taskChat.taskChatActivityPresentation.enteringReviewMode"), completedLabel: T("components.taskChat.taskChatActivityPresentation.enteredReviewMode"), failedLabel: T("components.taskChat.taskChatActivityPresentation.couldnTEnterReview"), interruptedLabel: T("components.taskChat.taskChatActivityPresentation.reviewModeChangeStopped"), detail };
    }
    case "hook":
    case "safety": {
      const governance = governancePresentation(item)!;
      return {
        icon: governance.icon,
        runningLabel: governance.label,
        completedLabel: governance.label,
        failedLabel: governance.label,
        interruptedLabel: governance.label,
        detail: governance.detail,
        tone: governance.tone,
        note: governance.note,
      };
    }
    case "memory":
      return { icon: BookOpen, runningLabel: T("components.taskChat.taskChatActivityPresentation.checkingMemory"), completedLabel: T("components.taskChat.taskChatActivityPresentation.referencedMemory"), failedLabel: T("components.taskChat.taskChatActivityPresentation.memoryLookupFailed"), interruptedLabel: T("components.taskChat.taskChatActivityPresentation.memoryLookupStopped"), detail };
    case "terminal":
      return { icon: TerminalSquare, runningLabel: T("components.taskChat.taskChatActivityPresentation.sendingTerminalInput"), completedLabel: T("components.taskChat.taskChatActivityPresentation.sentTerminalInput"), failedLabel: T("components.taskChat.taskChatActivityPresentation.terminalInputFailed"), interruptedLabel: T("components.taskChat.taskChatActivityPresentation.terminalInputStopped"), detail };
    case "wait": {
      const planned = durationLabel(providerDetail(item, T("components.taskChat.taskChatActivityPresentation.plannedDurationMs")));
      const elapsed = durationLabel(providerDetail(item, T("components.taskChat.taskChatActivityPresentation.elapsedDurationMs")));
      return {
        icon: Clock3,
        runningLabel: planned ? T("components.taskChat.taskChatActivityPresentation.waitingPlanned", { planned }) : "Waiting",
        completedLabel: elapsed ?? planned ? T("components.taskChat.taskChatActivityPresentation.waitedValue", { value: elapsed ?? planned }) : T("components.taskChat.taskChatActivityPresentation.finishedWaiting"),
        failedLabel: T("components.taskChat.taskChatActivityPresentation.waitFailed"),
        interruptedLabel: elapsed ? T("components.taskChat.taskChatActivityPresentation.stoppedWaitingAfterElapsed", { elapsed }) : T("components.taskChat.taskChatActivityPresentation.waitStopped"),
      };
    }
    case "verification": {
      const status = providerDetail(item, "Status");
      return {
        icon: status === "passed" ? CircleCheck : status === "failed" ? CircleX : CircleDashed,
        runningLabel: T("components.taskChat.taskChatActivityPresentation.runningACheck"),
        completedLabel: status === "not_run" ? T("components.taskChat.taskChatActivityPresentation.checkNotRun") : T("components.taskChat.taskChatActivityPresentation.checkPassed"),
        failedLabel: T("components.taskChat.taskChatActivityPresentation.checkFailed"),
        interruptedLabel: T("components.taskChat.taskChatActivityPresentation.checkNotRun"),
        detail: item.summary,
      };
    }
    case "provider_notice":
      return { icon: providerNoticeSeverity(item) === "info" ? Info : AlertTriangle, runningLabel: T("components.taskChat.taskChatActivityPresentation.providerNotice"), completedLabel: T("components.taskChat.taskChatActivityPresentation.providerNotice"), failedLabel: T("components.taskChat.taskChatActivityPresentation.providerError"), interruptedLabel: T("components.taskChat.taskChatActivityPresentation.providerNotice"), detail };
  }
}

function workspaceChangePresentation(item: TaskChatWorkspaceChangeItem): TaskChatActivityPresentation {
  const count = item.totals.files || item.files.length;
  const detail = count > 0 ? `${count} ${count === 1 ? "file" : "files"}` : undefined;
  return { icon: FilePenLine, runningLabel: T("components.taskChat.taskChatActivityPresentation.editingFiles"), completedLabel: T("components.taskChat.taskChatActivityPresentation.editedFiles"), detail };
}

function workspaceFilePresentation(item: TaskChatWorkspaceFileItem): TaskChatActivityPresentation {
  return {
    icon: FileText,
    runningLabel: T("components.taskChat.taskChatActivityPresentation.referencingAFile"),
    completedLabel: T("components.taskChat.taskChatActivityPresentation.referencedAFile"),
    detail: item.line == null ? item.path : `${item.path}:${item.line}`,
  };
}

function resourcePresentation(item: TaskChatMaterializedResourceItem): TaskChatActivityPresentation {
  return {
    icon: item.resourceKind === "document" ? FileText : PackageCheck,
    runningLabel: T("components.taskChat.taskChatActivityPresentation.savingAResource"),
    completedLabel: item.resourceKind === "document" ? T("components.taskChat.taskChatActivityPresentation.addedADocument") : T("components.taskChat.taskChatActivityPresentation.addedADeliverable"),
    detail: item.title,
  };
}

export function protocolActivityPresentation(item: TaskChatProtocolItem): TaskChatActivityPresentation | null {
  switch (item.surface) {
    case "provider_activity": return providerActivityPresentation(item);
    case "workspace_change": return workspaceChangePresentation(item);
    case "workspace_file": return workspaceFilePresentation(item);
    case "resource": return resourcePresentation(item);
    case "runtime_request":
    case "run_result":
    case "run_terminal":
      return null;
  }
}

export function protocolActivityIsRunning(item: TaskChatProtocolItem): boolean {
  if (item.surface === "provider_activity") return item.status === "running";
  if (item.surface === "workspace_change") return !item.complete;
  return false;
}

export function protocolActivityLabel(item: TaskChatProtocolItem, presentation: TaskChatActivityPresentation): string {
  if (item.surface !== "provider_activity") {
    return protocolActivityIsRunning(item) ? presentation.runningLabel : presentation.completedLabel;
  }
  if (item.status === "failed") {
    const failed = presentation.failedLabel ?? T("components.taskChat.taskChatActivityPresentation.completedlabelFailed", { completedLabel: presentation.completedLabel });
    return item.retried ? retriedLabel(failed) : failed;
  }
  if (item.status === "interrupted") return presentation.interruptedLabel ?? T("components.taskChat.taskChatActivityPresentation.completedlabelInterrupted", { completedLabel: presentation.completedLabel });
  return item.status === "running" ? presentation.runningLabel : presentation.completedLabel;
}
