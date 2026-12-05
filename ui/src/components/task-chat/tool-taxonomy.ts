import { t as T } from "@/i18n";
/**
 * Provider-neutral tool vocabulary shared by live status, transcript rows,
 * and canonical provider activity. Exact semantic tools get purpose-specific
 * copy; ACP kinds and normalized name prefixes cover future adapters.
 */
import {
  BookOpen,
  Brain,
  ChevronsLeftRightEllipsis,
  CircleHelp,
  Clock3,
  FilePenLine,
  Image,
  ListChecks,
  MessageSquareReply,
  Network,
  Search,
  SearchCode,
  ShieldCheck,
  Terminal,
  Wrench,
} from "lucide-react";
import type { ComponentType, SVGProps } from "react";
import { McpIcon } from "./McpIcon";

/** Lucide icons and hand-rolled SVGs (the MCP logo) share this shape. */
export type ToolIcon = ComponentType<SVGProps<SVGSVGElement>>;

export type ToolFamily =
  | "terminal"
  | "grep"
  | "search"
  | "read"
  | "edit"
  | "web"
  | "plan"
  | "question"
  | "agent"
  | "safety"
  | "image"
  | "wait"
  | "mcp"
  | "other";

export interface ToolTaxonomyEntry {
  family: ToolFamily;
  icon: ToolIcon;
  /** Progressive verb for the status pill, without the trailing ellipsis. */
  verbLabel: string;
}

export type ToolClassificationConfidence = "exact" | "kind" | "inferred" | "fallback" | "unnamed";

export interface ToolActivityPresentationInput {
  name?: string | null;
  transport?: string | null;
  namespace?: string | null;
  /** ACP kind or canonical operation. */
  operation?: string | null;
  target?: string | null;
  progress?: string | null;
}

export interface ToolSummaryGroup {
  key: string;
  singular: string;
  plural: string;
}

export interface ToolActivityPresentation {
  icon: ToolIcon;
  family: ToolFamily;
  runningLabel: string;
  completedLabel: string;
  failedLabel: string;
  interruptedLabel: string;
  displayName: string;
  sourceLabel?: string;
  technicalName?: string;
  confidence: ToolClassificationConfidence;
  summaryGroup: ToolSummaryGroup;
  sentenceSubject?: boolean;
}

/** Families whose rows read as "<verb> <subject>", for example "Read README.md". */
export const SUBJECT_FAMILIES: ReadonlySet<ToolFamily> = new Set(["terminal", "read", "edit", "grep", "search", "web"]);

/**
 * The label of a row that shows a concrete subject, for live and settled rows
 * alike: only the verb and any outcome ("Read · failed" beside "u1.txt"), or
 * nothing for a settled command, whose "$ " subject says it ran.
 */
export function subjectRowLabel(label: string, settledCommand: boolean): string {
  if (settledCommand) return "";
  const [action, marker] = label.split(" · ");
  return `${action!.split(" ")[0]}${marker ? ` · ${marker}` : ""}`;
}

export function sentenceRowLabel(label: string): string {
  return label.includes(" · ") ? label : "";
}

/** "Read · failed" → "Read · retried", for a failure a later call of the same tool recovered. */
export function retriedLabel(failedLabel: string): string {
  return failedLabel.replace(/ · failed$/, " · retried");
}

/** ACPX's placeholder title must never displace real lifecycle identity. */
const GENERIC_TOOL_NAMES = new Set(["tool", "tool call", "tool_call", "acp_tool"]);

export function isGenericToolName(name: string | undefined | null): boolean {
  const raw = (name ?? "")
    .trim()
    .toLowerCase()
    .replace(/\s*\((?:pending|in[_ -]?progress|completed|failed|cancelled|canceled)\)$/, "");
  return !raw || GENERIC_TOOL_NAMES.has(raw);
}

interface McpIdentity {
  namespace: string;
  name: string;
}

export function mcpToolIdentity(name: string): McpIdentity | null {
  const doubleUnderscore = name.match(/^mcp__(.+?)__(.+)$/i);
  if (doubleUnderscore) return { namespace: doubleUnderscore[1], name: doubleUnderscore[2] };
  const dotted = name.match(/^mcp\.([^.]+)\.(.+)$/i);
  return dotted ? { namespace: dotted[1], name: dotted[2] } : null;
}

function identifierWords(value: string): string[] {
  return value
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .replace(/[^A-Za-z0-9]+/g, " ")
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
}

function sentenceCase(words: readonly string[]): string {
  if (words.length === 0) return "";
  const text = words.map((word) => {
    if (["api", "id", "lsp", "mcp", "pr", "url"].includes(word)) return word.toUpperCase();
    return word;
  }).join(" ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function humanizeToolName(name: string | undefined | null): string {
  const raw = (name ?? "").trim();
  if (isGenericToolName(raw)) return T("components.taskChat.toolTaxonomy.unnamedTool");
  const mcp = mcpToolIdentity(raw);
  return sentenceCase(identifierWords(mcp?.name ?? raw));
}

/** Humanized MCP tool segment for both mcp__server__tool and mcp.server.tool. */
export function mcpToolSegment(name: string): string | null {
  const identity = mcpToolIdentity(name);
  return identity ? humanizeToolName(identity.name) : null;
}

type Action =
  | "read" | "list" | "search" | "fetch" | "open" | "update" | "create"
  | "delete" | "move" | "run" | "request" | "post" | "start" | "stop"
  | "wait" | "finish" | "block" | "think" | "switch" | "other";

interface ExactAction {
  action: Action;
  running?: string;
  completed?: string;
  group?: ToolSummaryGroup;
  family?: ToolFamily;
  sentence?: boolean;
}

const group =(key: string, singular: string, plural: string): ToolSummaryGroup => ({ key, singular, plural });

const EXACT_ACTIONS: Record<string, ExactAction> = {
  bash: { action: "run" },
  terminal: { action: "run" },
  shell: { action: "run" },
  command: { action: "run" },
  run: { action: "run" },
  execute: { action: "run" },
  exec_command: { action: "run" },
  apply_patch: { action: "update", get running() { return T("components.taskChat.toolTaxonomy.applyingAPatch"); }, get completed() { return T("components.taskChat.toolTaxonomy.appliedAPatch"); } },
  read: { action: "read", get running() { return T("components.taskChat.toolTaxonomy.readingAFile"); }, get completed() { return T("components.taskChat.toolTaxonomy.readAFile"); } },
  write: { action: "update", get running() { return T("components.taskChat.toolTaxonomy.writingAFile"); }, get completed() { return T("components.taskChat.toolTaxonomy.wroteAFile"); } },
  edit: { action: "update", get running() { return T("components.taskChat.toolTaxonomy.editingAFile"); }, get completed() { return T("components.taskChat.toolTaxonomy.editedAFile"); } },
  notebook_read: { action: "read", get running() { return T("components.taskChat.toolTaxonomy.readingANotebook"); }, get completed() { return T("components.taskChat.toolTaxonomy.readANotebook"); } },
  notebook_edit: { action: "update", get running() { return T("components.taskChat.toolTaxonomy.editingANotebook"); }, get completed() { return T("components.taskChat.toolTaxonomy.editedANotebook"); } },
  glob: { action: "search", get running() { return T("components.taskChat.toolTaxonomy.searchingFiles"); }, get completed() { return T("components.taskChat.toolTaxonomy.searchedFiles"); } },
  grep: { action: "search", get running() { return T("components.taskChat.toolTaxonomy.searchingFileContents"); }, get completed() { return T("components.taskChat.toolTaxonomy.searchedFileContents"); }, family: "grep" },
  tool_search: { action: "search", get running() { return T("components.taskChat.toolTaxonomy.searchingAvailableTools"); }, get completed() { return T("components.taskChat.toolTaxonomy.searchedAvailableTools"); }, group: group("tool_search", "tool search", "tool searches") },
  web_search: { action: "search", get running() { return T("components.taskChat.toolTaxonomy.searchingTheWeb"); }, get completed() { return T("components.taskChat.toolTaxonomy.searchedTheWeb"); }, family: "web" },
  web_fetch: { action: "fetch", get running() { return T("components.taskChat.toolTaxonomy.fetchingAWebPage"); }, get completed() { return T("components.taskChat.toolTaxonomy.fetchedAWebPage"); }, family: "web" },
  todo_write: { action: "update", get running() { return T("components.taskChat.toolTaxonomy.updatingTheTaskList"); }, get completed() { return T("components.taskChat.toolTaxonomy.updatedTheTaskList"); }, family: "plan", group: group("task_operation", "task operation", "task operations") },
  task_create: { action: "create", get running() { return T("components.taskChat.toolTaxonomy.creatingATask"); }, get completed() { return T("components.taskChat.toolTaxonomy.createdATask"); }, family: "plan", group: group("task_operation", "task operation", "task operations") },
  task_update: { action: "update", get running() { return T("components.taskChat.toolTaxonomy.updatingATask"); }, get completed() { return T("components.taskChat.toolTaxonomy.updatedATask"); }, family: "plan", group: group("task_operation", "task operation", "task operations") },
  task_list: { action: "list", get running() { return T("components.taskChat.toolTaxonomy.listingTasks"); }, get completed() { return T("components.taskChat.toolTaxonomy.listedTasks"); }, family: "plan", group: group("task_operation", "task operation", "task operations") },
  task_get: { action: "read", get running() { return T("components.taskChat.toolTaxonomy.readingATask"); }, get completed() { return T("components.taskChat.toolTaxonomy.readATask"); }, family: "plan", group: group("task_operation", "task operation", "task operations") },
  enter_plan_mode: { action: "switch", get running() { return T("components.taskChat.toolTaxonomy.enteringPlanMode"); }, get completed() { return T("components.taskChat.toolTaxonomy.enteredPlanMode"); }, family: "plan" },
  exit_plan_mode: { action: "switch", get running() { return T("components.taskChat.toolTaxonomy.leavingPlanMode"); }, get completed() { return T("components.taskChat.toolTaxonomy.leftPlanMode"); }, family: "plan" },
  skill: { action: "read", get running() { return T("components.taskChat.toolTaxonomy.loadingASkill"); }, get completed() { return T("components.taskChat.toolTaxonomy.loadedASkill"); } },
  ask_user_question: { action: "request", get running() { return T("components.taskChat.toolTaxonomy.requestingInput"); }, get completed() { return T("components.taskChat.toolTaxonomy.requestedInput"); }, family: "question" },
  request_human_input: { action: "request", get running() { return T("components.taskChat.toolTaxonomy.requestingInput"); }, get completed() { return T("components.taskChat.toolTaxonomy.requestedInput"); }, family: "question", group: group("task_operation", "task operation", "task operations") },
  agent: { action: "start", get running() { return T("components.taskChat.toolTaxonomy.startingASubagent"); }, get completed() { return T("components.taskChat.toolTaxonomy.startedASubagent"); }, family: "agent" },
  task: { action: "start", get running() { return T("components.taskChat.toolTaxonomy.startingASubagent"); }, get completed() { return T("components.taskChat.toolTaxonomy.startedASubagent"); }, family: "agent" },
  task_output: { action: "read", get running() { return T("components.taskChat.toolTaxonomy.checkingSubagentProgress"); }, get completed() { return T("components.taskChat.toolTaxonomy.checkedSubagentProgress"); }, family: "agent" },
  task_stop: { action: "stop", get running() { return T("components.taskChat.toolTaxonomy.stoppingASubagent"); }, get completed() { return T("components.taskChat.toolTaxonomy.stoppedASubagent"); }, family: "agent" },
  send_message: { action: "post", get running() { return T("components.taskChat.toolTaxonomy.messagingASubagent"); }, get completed() { return T("components.taskChat.toolTaxonomy.messagedASubagent"); }, family: "agent" },
  spawn_agent: { action: "start", get running() { return T("components.taskChat.toolTaxonomy.startingASubagent"); }, get completed() { return T("components.taskChat.toolTaxonomy.startedASubagent"); }, family: "agent" },
  wait_agent: { action: "wait", get running() { return T("components.taskChat.toolTaxonomy.checkingSubagentProgress"); }, get completed() { return T("components.taskChat.toolTaxonomy.checkedSubagentProgress"); }, family: "agent" },
  wait_threads: { action: "wait", get running() { return T("components.taskChat.toolTaxonomy.checkingTaskProgress"); }, get completed() { return T("components.taskChat.toolTaxonomy.checkedTaskProgress"); }, family: "agent" },
  interrupt_agent: { action: "stop", get running() { return T("components.taskChat.toolTaxonomy.interruptingASubagent"); }, get completed() { return T("components.taskChat.toolTaxonomy.interruptedASubagent"); }, family: "agent" },
  report_findings: { action: "post", get running() { return T("components.taskChat.toolTaxonomy.reportingFindings"); }, get completed() { return T("components.taskChat.toolTaxonomy.reportedFindings"); }, family: "safety" },
  guardian_review: { action: "think", get running() { return T("components.taskChat.toolTaxonomy.reviewingSafety"); }, get completed() { return T("components.taskChat.toolTaxonomy.reviewedSafety"); }, family: "safety" },
  lsp: { action: "read", get running() { return T("components.taskChat.toolTaxonomy.inspectingCodeIntelligence"); }, get completed() { return T("components.taskChat.toolTaxonomy.inspectedCodeIntelligence"); } },
  compact_conversation: { action: "think", get running() { return T("components.taskChat.toolTaxonomy.compactingContext"); }, get completed() { return T("components.taskChat.toolTaxonomy.compactedContext"); } },
  image_generation: { action: "create", get running() { return T("components.taskChat.toolTaxonomy.generatingAnImage"); }, get completed() { return T("components.taskChat.toolTaxonomy.generatedAnImage"); }, family: "image" },
  view_image: { action: "read", get running() { return T("components.taskChat.toolTaxonomy.viewingAnImage"); }, get completed() { return T("components.taskChat.toolTaxonomy.viewedAnImage"); }, family: "image" },
  multi_tool_use_parallel: { action: "run", get running() { return T("components.taskChat.toolTaxonomy.runningToolsInParallel"); }, get completed() { return T("components.taskChat.toolTaxonomy.ranToolsInParallel"); } },
  get_task_context: { action: "read", get running() { return T("components.taskChat.toolTaxonomy.readingTaskContext"); }, get completed() { return T("components.taskChat.toolTaxonomy.readTaskContext"); } },
  get_task_history: { action: "read", get running() { return T("components.taskChat.toolTaxonomy.readingTaskHistory"); }, get completed() { return T("components.taskChat.toolTaxonomy.readTaskHistory"); } },
  list_documents: { action: "list", get running() { return T("components.taskChat.toolTaxonomy.listingDocuments"); }, get completed() { return T("components.taskChat.toolTaxonomy.listedDocuments"); } },
  read_document: { action: "read", get running() { return T("components.taskChat.toolTaxonomy.readingADocument"); }, get completed() { return T("components.taskChat.toolTaxonomy.readADocument"); } },
  list_document_revisions: { action: "list", get running() { return T("components.taskChat.toolTaxonomy.listingDocumentRevisions"); }, get completed() { return T("components.taskChat.toolTaxonomy.listedDocumentRevisions"); } },
  report_progress: { action: "post", get running() { return T("components.taskChat.toolTaxonomy.reportingProgress"); }, get completed() { return T("components.taskChat.toolTaxonomy.reportedProgress"); } },
  answer_status_question: { action: "post", get running() { return T("components.taskChat.toolTaxonomy.answeringAStatusQuestion"); }, get completed() { return T("components.taskChat.toolTaxonomy.answeredAStatusQuestion"); } },
  write_document: { action: "update", get running() { return T("components.taskChat.toolTaxonomy.writingADocument"); }, get completed() { return T("components.taskChat.toolTaxonomy.wroteADocument"); } },
  // With the file as its subject the row reads "Attached u1.txt".
  register_deliverable: { action: "create", get running() { return T("components.taskChat.toolTaxonomy.attachingAFile"); }, get completed() { return T("components.taskChat.toolTaxonomy.attachedAFile"); } },
  // Antigravity's swarm progress lines; the subject is the whole plain sentence.
  swarm_update: { action: "other", running: "Swarm", completed: "Swarm", family: "agent", sentence: true, group: group("swarm_update", "swarm update", "swarm updates") },
  finish_task: { action: "finish", get running() { return T("components.taskChat.toolTaxonomy.reportingCompletion"); }, get completed() { return T("components.taskChat.toolTaxonomy.reportedCompletion"); } },
  paperclip_finish: { action: "finish", get running() { return T("components.taskChat.toolTaxonomy.reportingCompletion"); }, get completed() { return T("components.taskChat.toolTaxonomy.reportedCompletion"); } },
  block_task: { action: "block", get running() { return T("components.taskChat.toolTaxonomy.reportingABlocker"); }, get completed() { return T("components.taskChat.toolTaxonomy.reportedABlocker"); } },
  paperclip_block: { action: "block", get running() { return T("components.taskChat.toolTaxonomy.reportingABlocker"); }, get completed() { return T("components.taskChat.toolTaxonomy.reportedABlocker"); } },
  request_review: { action: "request", get running() { return T("components.taskChat.toolTaxonomy.requestingReview"); }, get completed() { return T("components.taskChat.toolTaxonomy.requestedReview"); } },
  list_agents: { action: "list", get running() { return T("components.taskChat.toolTaxonomy.listingAgents"); }, get completed() { return T("components.taskChat.toolTaxonomy.listedAgents"); } },
  get_agent: { action: "read", get running() { return T("components.taskChat.toolTaxonomy.readingAgentDetails"); }, get completed() { return T("components.taskChat.toolTaxonomy.readAgentDetails"); } },
  search_tasks: { action: "search", get running() { return T("components.taskChat.toolTaxonomy.searchingTasks"); }, get completed() { return T("components.taskChat.toolTaxonomy.searchedTasks"); } },
  list_approvals: { action: "list", get running() { return T("components.taskChat.toolTaxonomy.listingApprovals"); }, get completed() { return T("components.taskChat.toolTaxonomy.listedApprovals"); } },
  get_approval: { action: "read", get running() { return T("components.taskChat.toolTaxonomy.readingAnApproval"); }, get completed() { return T("components.taskChat.toolTaxonomy.readAnApproval"); } },
  get_approval_context: { action: "read", get running() { return T("components.taskChat.toolTaxonomy.readingApprovalContext"); }, get completed() { return T("components.taskChat.toolTaxonomy.readApprovalContext"); } },
  get_workspace_runtime: { action: "read", get running() { return T("components.taskChat.toolTaxonomy.readingWorkspaceStatus"); }, get completed() { return T("components.taskChat.toolTaxonomy.readWorkspaceStatus"); } },
  control_workspace_service: { action: "run", get running() { return T("components.taskChat.toolTaxonomy.controllingAWorkspaceService"); }, get completed() { return T("components.taskChat.toolTaxonomy.controlledAWorkspaceService"); } },
  set_dependencies: { action: "update", get running() { return T("components.taskChat.toolTaxonomy.updatingTaskDependencies"); }, get completed() { return T("components.taskChat.toolTaxonomy.updatedTaskDependencies"); } },
  set_task_title: { action: "update", get running() { return T("components.taskChat.toolTaxonomy.namingTheTask"); }, get completed() { return T("components.taskChat.toolTaxonomy.namedTheTask"); } },
  create_task: { action: "create", get running() { return T("components.taskChat.toolTaxonomy.creatingATask"); }, get completed() { return T("components.taskChat.toolTaxonomy.createdATask"); } },
  request_approval: { action: "request", get running() { return T("components.taskChat.toolTaxonomy.requestingApproval"); }, get completed() { return T("components.taskChat.toolTaxonomy.requestedApproval"); } },
  decide_approval: { action: "update", get running() { return T("components.taskChat.toolTaxonomy.decidingAnApproval"); }, get completed() { return T("components.taskChat.toolTaxonomy.decidedAnApproval"); } },
  comment_on_approval: { action: "post", get running() { return T("components.taskChat.toolTaxonomy.commentingOnAnApproval"); }, get completed() { return T("components.taskChat.toolTaxonomy.commentedOnAnApproval"); } },
  schedule_wake: { action: "create", get running() { return T("components.taskChat.toolTaxonomy.schedulingAWakeUp"); }, get completed() { return T("components.taskChat.toolTaxonomy.scheduledAWakeUp"); }, family: "wait" },
  generic_api_request: { action: "request", get running() { return T("components.taskChat.toolTaxonomy.callingTheProductApi", { product: "Paperclip" }); }, get completed() { return T("components.taskChat.toolTaxonomy.calledTheProductApi", { product: "Paperclip" }); } },
};

const ACTION_PREFIXES: Record<Action, readonly string[]> = {
  read: ["get", "read", "inspect", "view"],
  list: ["list", "glob"],
  search: ["find", "search", "grep", "query", "lookup"],
  fetch: ["fetch", "browse"],
  open: ["open"],
  update: ["write", "edit", "update", "set", "patch", "upsert", "sync"],
  create: ["create", "add", "register", "upload"],
  delete: ["delete", "remove"],
  move: ["move", "rename"],
  run: ["run", "execute", "bash", "shell", "command"],
  request: ["request", "ask", "prompt"],
  post: ["send", "message", "comment", "report", "answer"],
  start: ["start", "spawn", "delegate"],
  stop: ["stop", "cancel", "interrupt"],
  wait: ["wait", "sleep", "poll"],
  finish: ["finish", "complete"],
  block: ["block"],
  think: ["think", "reason", "compact", "review"],
  switch: ["switch", "enter", "exit"],
  other: [],
};

const OPERATION_ACTIONS: Record<string, Action> = {
  read: "read",
  edit: "update",
  delete: "delete",
  move: "move",
  search: "search",
  list: "list",
  execute: "run",
  think: "think",
  fetch: "fetch",
  switch_mode: "switch",
};

function normalizedKey(name: string): string {
  return identifierWords(name).join("_");
}

function inferredAction(words: readonly string[]): Action | null {
  const first = words[0];
  if (!first) return null;
  for (const [action, prefixes] of Object.entries(ACTION_PREFIXES) as Array<[Action, readonly string[]]>) {
    if (prefixes.includes(first)) return action;
  }
  return null;
}

function actionFamily(action: Action): ToolFamily {
  if (action === "run") return "terminal";
  if (action === "read" || action === "list") return "read";
  if (action === "search") return "search";
  if (action === "fetch" || action === "open") return "web";
  if (["update", "create", "delete", "move"].includes(action)) return "edit";
  if (action === "request") return "question";
  if (action === "start" || action === "stop") return "agent";
  if (action === "wait") return "wait";
  return "other";
}

const FAMILY_ICONS: Record<ToolFamily, ToolIcon> = {
  terminal: Terminal,
  grep: SearchCode,
  search: Search,
  read: BookOpen,
  edit: FilePenLine,
  web: ChevronsLeftRightEllipsis,
  plan: ListChecks,
  question: CircleHelp,
  agent: Network,
  safety: ShieldCheck,
  image: Image,
  wait: Clock3,
  mcp: McpIcon,
  other: Wrench,
};

function actionCopy(action: Action, object: string | undefined): { running: string; completed: string } {
  const suffix = object ? ` ${object}` : "";
  switch (action) {
    case "read": return { running: `Reading${suffix || " data"}`, completed: `Read${suffix || " data"}` };
    case "list": return { running: `Listing${suffix || " items"}`, completed: `Listed${suffix || " items"}` };
    case "search": return { running: `Searching${suffix || ""}`, completed: `Searched${suffix || ""}` };
    case "fetch": return { running: `Fetching${suffix || " data"}`, completed: `Fetched${suffix || " data"}` };
    case "open": return { running: `Opening${suffix || " an item"}`, completed: `Opened${suffix || " an item"}` };
    case "update": return { running: `Updating${suffix || " data"}`, completed: `Updated${suffix || " data"}` };
    case "create": return { running: `Creating${suffix || " an item"}`, completed: `Created${suffix || " an item"}` };
    case "delete": return { running: `Deleting${suffix || " an item"}`, completed: `Deleted${suffix || " an item"}` };
    case "move": return { running: `Moving${suffix || " an item"}`, completed: `Moved${suffix || " an item"}` };
    case "run": return { running: T("components.taskChat.toolTaxonomy.runningACommand"), completed: T("components.taskChat.toolTaxonomy.ranACommand") };
    case "request": return { running: `Requesting${suffix || " input"}`, completed: `Requested${suffix || " input"}` };
    case "post": return { running: `Posting${suffix || " an update"}`, completed: `Posted${suffix || " an update"}` };
    case "start": return { running: `Starting${suffix || " an operation"}`, completed: `Started${suffix || " an operation"}` };
    case "stop": return { running: `Stopping${suffix || " an operation"}`, completed: `Stopped${suffix || " an operation"}` };
    case "wait": return { running: "Waiting", completed: T("components.taskChat.toolTaxonomy.finishedWaiting") };
    case "finish": return { running: T("components.taskChat.toolTaxonomy.reportingCompletion"), completed: T("components.taskChat.toolTaxonomy.reportedCompletion") };
    case "block": return { running: T("components.taskChat.toolTaxonomy.reportingABlocker"), completed: T("components.taskChat.toolTaxonomy.reportedABlocker") };
    case "think": return { running: "Thinking", completed: T("components.taskChat.toolTaxonomy.finishedThinking") };
    case "switch": return { running: `Switching${suffix || " mode"}`, completed: `Switched${suffix || " mode"}` };
    case "other": return { running: "Running", completed: "Ran" };
  }
}

function defaultSummaryGroup(action: Action): ToolSummaryGroup {
  switch (action) {
    case "run": return group("command", "command", "commands");
    case "read":
    case "list": return group("read", "read", "reads");
    case "search": return group("search", "search", "searches");
    case "update":
    case "create":
    case "delete":
    case "move": return group("file_change", "file change", "file changes");
    case "start":
    case "stop": return group("delegation", "delegation", "delegations");
    case "wait": return group("wait", "wait", "waits");
    default: return group("tool_action", "tool action", "tool actions");
  }
}

function paperclipSummaryGroup(action: Action): ToolSummaryGroup {
  if (action === "read" || action === "list") return group("paperclip_read", T("components.taskChat.toolTaxonomy.productRead", { product: "Paperclip" }), T("components.taskChat.toolTaxonomy.productReads", { product: "Paperclip" }));
  return group("task_operation", "task operation", "task operations");
}

/**
 * Resolve one tool into status-specific copy and iconography. Precedence is:
 * exact aliases, canonical ACP operation/kind, normalized verb, then a named
 * fallback. MCP remains visible as the source icon without losing semantics.
 */
export function toolActivityPresentation(input: ToolActivityPresentationInput): ToolActivityPresentation {
  const rawName = (input.name ?? "").trim();
  const parsedMcp = mcpToolIdentity(rawName);
  const namespace = (input.namespace ?? parsedMcp?.namespace ?? "").trim();
  // The name itself is authoritative for historical ACPX records that were
  // persisted as builtin before MCP transport normalization existed.
  const transport = (parsedMcp ? "mcp" : input.transport ?? "builtin").toLowerCase();
  const semanticName = (parsedMcp?.name ?? rawName).trim();
  const words = identifierWords(semanticName);
  const key = normalizedKey(semanticName);
  const exact = EXACT_ACTIONS[key];
  const operationAction = OPERATION_ACTIONS[(input.operation ?? "").trim().toLowerCase()];
  const inferred = inferredAction(words);
  const action = exact?.action ?? operationAction ?? inferred ?? "other";
  const confidence: ToolClassificationConfidence = exact
    ? "exact"
    : operationAction
      ? "kind"
      : inferred
        ? "inferred"
        : isGenericToolName(semanticName)
          ? "unnamed"
          : "fallback";
  const displayName = isGenericToolName(semanticName) ? T("components.taskChat.toolTaxonomy.unnamedTool") : humanizeToolName(semanticName);
  const identifierLikeName = /^[A-Za-z][A-Za-z0-9_.:-]*$/.test(semanticName);
  const objectWords = inferred && identifierLikeName && words.length > 1 ? words.slice(1) : [];
  const object = objectWords.length ? sentenceCase(objectWords).replace(/^./, (letter) => letter.toLowerCase()) : undefined;
  const copy = exact?.running && exact.completed
    ? { running: exact.running, completed: exact.completed }
    : action === "other"
      ? isGenericToolName(semanticName)
        ? { running: T("components.taskChat.toolTaxonomy.runningAnUnnamedTool"), completed: T("components.taskChat.toolTaxonomy.ranAnUnnamedTool") }
        : { running: T("components.taskChat.toolTaxonomy.runningDisplayname", { displayName }), completed: T("components.taskChat.toolTaxonomy.ranDisplayname", { displayName }) }
      : actionCopy(action, exact ? undefined : object);
  const semanticFamily = exact?.family ?? actionFamily(action);
  const family = transport === "mcp" ? "mcp" : semanticFamily;
  const sourceLabel = namespace
    ? humanizeToolName(namespace)
    : transport === "mcp"
      ? "MCP"
      : undefined;
  const summaryGroup = namespace.toLowerCase() === "paperclip"
    ? paperclipSummaryGroup(action)
    : exact?.group ?? defaultSummaryGroup(action);

  return {
    icon: FAMILY_ICONS[family],
    family,
    runningLabel: copy.running,
    completedLabel: copy.completed,
    failedLabel: T("components.taskChat.toolTaxonomy.completedFailed", { completed: copy.completed }),
    interruptedLabel: T("components.taskChat.toolTaxonomy.runningStopped", { running: copy.running }),
    displayName,
    sourceLabel,
    technicalName: rawName || undefined,
    confidence,
    summaryGroup,
    ...(exact?.sentence ? { sentenceSubject: true } : {}),
  };
}

/** Compact compatibility mapping used by legacy tool rows and live pills. */
export function toolTaxonomy(name: string | undefined | null): ToolTaxonomyEntry {
  const presentation = toolActivityPresentation({ name });
  return {
    family: presentation.family,
    icon: presentation.icon,
    verbLabel: presentation.runningLabel,
  };
}

/** Icons for tool-free informative statuses. */
export function statusLabelIcon(label: string | undefined | null): ToolIcon | null {
  const raw = (label ?? "").trim().toLowerCase();
  if (raw === "thinking") return Brain;
  if (raw === "responding" || raw.startsWith("responding (")) return MessageSquareReply;
  return null;
}
