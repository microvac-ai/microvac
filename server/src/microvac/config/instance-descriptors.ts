/**
 * Descriptions of the instance settings the configuration catalog lists
 * (ADR 0013), taken from the labels of the upstream settings pages
 * (`ui/src/pages/InstanceGeneralSettings.tsx`, `InstanceExperimentalSettings.tsx`).
 * Keep in step with those pages: a key missing here is still listed, without
 * a description.
 */

export interface InstanceSettingDescriptor {
  title: string;
  description?: string;
}

export const GENERAL_SETTING_DESCRIPTORS: Record<string, InstanceSettingDescriptor> = {
  censorUsernameInLogs: {
    title: "Censor username in logs",
    description:
      "Hide the username segment in home-directory paths and similar operator-visible log output. Standalone username mentions outside of paths are not yet masked in the live transcript view. This is off by default.",
  },
  backupRetention: {
    title: "Backup retention",
    description:
      "Configure how long automatic database backups are retained (dailyDays, weeklyWeeks, monthlyMonths). Backups run roughly every hour and are compressed with gzip. Within the daily window all backups are kept; beyond that, one backup per week and one per month are preserved.",
  },
  feedbackDataSharingPreference: {
    title: "AI feedback sharing",
    description:
      "Control whether thumbs up and thumbs down votes can send the voted AI output to Paperclip Labs. Votes are always saved locally.",
  },
};

export const EXPERIMENTAL_SETTING_DESCRIPTORS: Record<string, InstanceSettingDescriptor> = {
  autoRestartDevServerWhenIdle: {
    title: "Auto-Restart Dev Server When Idle",
    description:
      "In `pnpm dev:once`, wait for all queued and running local agent runs to finish, then restart the server automatically when backend changes or migrations make the current boot stale.",
  },
  enableAntigravitySwarm: {
    title: "Google Antigravity swarm",
    description:
      "Start a comment on a Google Antigravity agent's task with /swarm to run its native swarm: a coordinator, helpers and a checker that work together in the task folder. Local computers with a Google sign-in only. Helper actions are approved automatically. Paperclip does not sandbox the helpers: their shell commands can write outside the task folder, for example in temp directories.",
  },
  enableBetaSkills: {
    title: "Beta skills",
    description:
      "Allow agents to pin beta releases of the Paperclip core skill. Disabling this returns every agent to the default live skill without removing saved pins.",
  },
  enableBuiltInAgents: {
    title: "Built-in Agents",
    description:
      "Show Paperclip-managed built-in agent surfaces, including built-in roster badges, the Built-in agents tab, and built-in agent setup controls.",
  },
  enableCases: {
    title: "Cases",
    description:
      "Durable work products (blog posts, tweet storms…) that tasks create and iterate on. Adds the Cases tab and the agent case API. Turning Cases off hides the tab and blocks the case API; existing case data is kept.",
  },
  enableChatConnectors: {
    title: "Chat connectors",
    description:
      "Connect agents to Slack, Discord, Microsoft Teams, and Telegram conversations. Turning this off hides experimental chat setup and connected-task controls. Existing chat connections keep running. AgentMail, GitHub review bots, and tool connectors are unaffected.",
  },
  enableClassicTaskInterface: {
    title: "Classic Task Interface",
    description:
      "Restores the previous task detail page: the page-level header with inline description editing, the plain comment thread, and the fixed Properties sidebar. Chat-only features — streaming activity folding, inline plan and question cards, the three-mode composer — are unavailable in the classic view. Switching takes effect immediately. No task data is affected.",
  },
  enableCloudTrialInference: {
    title: "Cloud starter inference",
    description:
      "Lets new Cloud workspaces start their first agent right away (OpenCode / GPT-6 Luna via server proxy) before asking the user to connect a model provider.",
  },
  enableCombinedInboxTasks: {
    title: "Combined Inbox + Task List",
    description:
      "On by default in Microvac. In the Classic workspace, fold Inbox into Tasks. One Tasks row carries the unread badge, and a Views menu reaches every personal and organization task view. Coordinator always includes personal views in Tasks. For Classic, turning this off restores its separate Inbox. No data changes.",
  },
  enableConferenceRoomChat: {
    title: "Conference Room Chat",
    description:
      "Adds a Conference Room — one chat where you and your whole team work together — plus the live activity feed and the redesigned onboarding. Also restyles task threads as chat bubbles. Turn off anytime to restore the classic UI.",
  },
  enableDecisions: {
    title: "Decisions",
    description:
      "Show the Decisions item in the main sidebar — the attention home that surfaces the tasks awaiting your input — while the surface is still being evaluated.",
  },
  enableEnvironments: {
    title: "Enable Environments",
    description:
      "Show environment management in company settings and allow project and agent environment assignment controls.",
  },
  enableExperimentalFileViewer: {
    title: "Experimental File Viewer",
    description:
      "Show task detail controls for browsing and previewing workspace files relative to a task.",
  },
  enableExternalObjects: {
    title: "Enable External Objects",
    description:
      "Detect external URLs in issues and show resolved status for pull requests, tickets, and other referenced work objects.",
  },
  enableFastResponses: {
    title: "Experimental fast responses",
    description:
      "Allow short acknowledgements while agents begin work. Configure them in Settings → Connections.",
  },
  enableFirstTaskPlanProposal: {
    title: "First task: propose with a plan document",
    description:
      "When the user's first request is a single task, the chief of staff writes a short plan document and a checkbox card instead of a one-card confirmation. Applies to organizations created after the toggle is flipped.",
  },
  enableGoalsSidebarLink: {
    title: "Goals Sidebar Link",
    description:
      "Restore the Goals item in the main sidebar while the goals surface is being evaluated.",
  },
  enableGoogleWorkspaceConnector: {
    title: "Google Workspace connector (Paperclip)",
    description:
      "Show the built-in Google Workspace connector for Gmail, Drive, and Calendar while Google verification is pending. Off by default. While off, Google apps are offered through Composio and Arcade instead, and the built-in connector cannot be set up or run.",
  },
  enableGrokBot: {
    title: "Grok Bot",
    description:
      "Connect an existing Grok Bot as an agent. Verify routine delivery and an authenticated reply before assigning work. Requires Paperclip Runner and authenticated public HTTPS. Usage is not reported. Turning this off blocks Grok calls and new dispatch.",
  },
  enableIsolatedWorkspaces: {
    title: "Enable Isolated Workspaces",
    description:
      "Show execution workspace controls in project configuration and allow isolated workspace behavior for new and existing task runs.",
  },
  enableIsolatedWorkspacesByDefault: {
    title: "Use Isolated Workspaces By Default",
    description:
      "Treat a project that has no execution workspace policy of its own as if it selected isolated workspaces, so its tasks get a per-task worktree instead of sharing the project checkout. A project that carries its own policy keeps it.",
  },
  enableIssuePlanDecompositions: {
    title: "Task Plan Decomposition",
    description:
      "Show accepted-plan decomposition history on task detail pages. Intended for debugging and validating subtask creation behavior while the presentation is still being refined.",
  },
  enableLegacyComposerSubmit: {
    title: "Command/Ctrl+Enter to Submit",
    description:
      "Restore the previous keyboard shortcut for task replies and new tasks: Command/Ctrl+Enter submits, and Enter adds a new line. Off by default: Enter submits, and Shift+Enter adds a new line.",
  },
  enableManagedSandboxOnly: {
    title: "Managed Environment Only",
    description:
      "Hide the local environment and run all agents in the platform-managed environment.",
  },
  enableMcpTasks: {
    title: "Durable app actions (MCP Tasks)",
    description:
      "Let connected apps run long actions, such as CI runs or deploys, as tasks Paperclip keeps track of. If an action outlasts a call, a restart, or a deploy, the agent collects the result later and the work is never started twice. Applies to apps that support MCP Tasks. Turning this off stops new tasks; apps then answer as before.",
  },
  enableMemoryConnectors: {
    title: "Memory connectors",
    description:
      "Connect Mem0, Zep, Supermemory, Cognee, and Honcho for long-term memory and context. Turning this off hides setup for these connectors. Existing connections keep running.",
  },
  enableMuse: {
    title: "Muse \u2014 Personal agent",
    description:
      "Connect your personal Meta Muse. Pair it, detect its receiver, and verify an independent background reply before assigning tasks. Requires Paperclip Runner and an authenticated instance with a public HTTPS URL. Turning this off blocks new work; cleanup and stop evidence remain available. Provider usage and cost are unavailable.",
  },
  enableNativeRunner: {
    title: "Paperclip Runner",
    description:
      "Allow agents to select Paperclip Runner, including authenticated runner ingress when a sandbox requires it. First-run setup offers qualified GitHub Copilot. Turning this off hides the choice without affecting existing native runs.",
  },
  enableOpenAiDot: {
    title: "OpenAI Dot",
    description:
      "Add OpenAI Dot as a standalone agent choice. Pair your Dot and verify event delivery before assigning work. Requires an authenticated instance with a public HTTPS URL. Turning this off blocks Dot calls and new work; saved connections are kept.",
  },
  enablePaperclipDeveloperMode: {
    title: "Paperclip Developer Mode",
    description:
      "Show internal Paperclip maintainer tools and observability links, including Honeycomb trace queries on run pages.",
  },
  enableResponsibilities: {
    title: "Areas & Responsibilities dashboard",
    description:
      "Replace the classic dashboard with one built around the areas you care about and the responsibilities you own in each. An agent can interview you to create it, and you can undo any change. Turning this off brings back the classic dashboard. Your areas and responsibilities are kept.",
  },
  enableServerInfoDebugView: {
    title: "Server Info Debug View",
  },
  enableSimplifiedEnglishInteractions: {
    title: "Simplified English Interactions",
    description:
      "Instruct agents to write user interactions (plan confirmations, questions, suggested tasks, checkbox prompts) in ASD-STE100 Simplified Technical English, with brief context on what information the decision needs and what happens for each choice.",
  },
  enableSmokeLab: {
    title: "Smoke Lab",
  },
  enableStatusCards: {
    title: "Status Cards",
    description:
      "Enable the experimental shared status-card board and its gated API. Existing card data is kept when this is disabled. Enabling Status Cards also enables Summaries.",
  },
  enableStreamlinedUi: {
    title: "Streamlined UI",
    description:
      "Use the simplified main sidebar, shared Tasks and Inbox presentation, focused task detail layout, and contextual navigation across Agents, Routines, Skills, and Settings. Turning this off restores the legacy shell and navigation. Task and page data are unchanged.",
  },
  enableSummaries: {
    title: "Summaries",
    description:
      "Show Summarizer-generated status slots on project and workspace pages, with on-demand refresh and revision history. Existing summary data is kept when this is disabled. Status Cards requires Summaries. Disabling Summaries also disables Status Cards.",
  },
};
