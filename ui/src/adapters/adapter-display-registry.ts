import { t as T } from "@/i18n";
/**
 * Single source of truth for adapter display metadata.
 *
 * Built-in adapters have entries in `adapterDisplayMap`. External (plugin)
 * adapters get sensible defaults derived from their type string via
 * `getAdapterDisplay()`.
 */
import type { ComponentType } from "react";
import { agentHarnessType } from "@paperclipai/shared";
import {
  Bot,
  Code,
  Gem,
  Moon,
  MousePointer2,
  Sparkles,
  Terminal,
  Cpu,
} from "lucide-react";
import { OpenCodeLogoIcon } from "@/components/OpenCodeLogoIcon";
import { pendingAgentSetupDisplayAdapter } from "@/lib/agent-setup-choice";

// ---------------------------------------------------------------------------
// Type suffix parsing
// ---------------------------------------------------------------------------

// Suffixes stripped from type ids when deriving a human-readable label for
// unknown (plugin) adapter types. "_local" is a legacy qualifier from before
// first-class Environments and is never displayed; "_gateway" is re-appended
// as " (gateway)" to disambiguate gateway variants. Known adapters in
// `adapterDisplayMap` have final labels and never get a derived suffix.
const STRIPPED_TYPE_SUFFIXES = ["_local", "_gateway"] as const;

const DISPLAY_SUFFIXES: Record<string, string> = {
  _gateway: "gateway",
};

function getTypeSuffix(type: string): string | null {
  for (const [suffix, mode] of Object.entries(DISPLAY_SUFFIXES)) {
    if (type.endsWith(suffix)) return mode;
  }
  return null;
}

function withSuffix(label: string, suffix: string | null): string {
  return suffix ? `${label} (${suffix})` : label;
}

// ---------------------------------------------------------------------------
// Display metadata per adapter type
// ---------------------------------------------------------------------------

export interface AdapterDisplayInfo {
  label: string;
  description: string;
  icon: ComponentType<{ className?: string }>;
  recommended?: boolean;
  comingSoon?: boolean;
  disabledLabel?: string;
  experimental?: boolean;
  hideFromVisualSelection?: boolean;
}

const adapterDisplayMap: Record<string, AdapterDisplayInfo> = {
  antigravity_runtime: { get label() { return T("adapters.adapterDisplayRegistry.googleAntigravity"); }, get description() { return T("adapters.adapterDisplayRegistry.antigravityThroughProductRunner", { product: "Paperclip" }); }, icon: Gem, hideFromVisualSelection: true },
  copilot_runtime: { get label() { return T("adapters.adapterDisplayRegistry.githubCopilot"); }, get description() { return T("adapters.adapterDisplayRegistry.copilotThroughProductRunner", { product: "Paperclip" }); }, icon: Code, hideFromVisualSelection: true },
  kimi_runtime: { get label() { return T("adapters.adapterDisplayRegistry.kimiCodeRunner"); }, get description() { return T("adapters.adapterDisplayRegistry.kimiCodeThroughProduct", { product: "Paperclip" }); }, icon: Moon, hideFromVisualSelection: true },
  acpx_local: {
    get label() { return T("adapters.adapterDisplayRegistry.acpxRetired"); },
    get description() { return T("adapters.adapterDisplayRegistry.retiredStandaloneAcpxAdapter"); },
    icon: Bot,
    comingSoon: true,
    get disabledLabel() { return T("adapters.adapterDisplayRegistry.useClaudeCodeOr"); },
    hideFromVisualSelection: true,
  },
  claude_local: {
    get label() { return T("adapters.adapterDisplayRegistry.claudeCode"); },
    get description() { return T("adapters.adapterDisplayRegistry.claudeCodeCliHarness"); },
    icon: Sparkles,
    recommended: true,
  },
  codex_local: {
    get label() { return T("adapters.adapterDisplayRegistry.codex"); },
    get description() { return T("adapters.adapterDisplayRegistry.codexCliHarness"); },
    icon: Code,
    recommended: true,
  },
  paperclip_runner: {
    get label() { return T("adapters.adapterDisplayRegistry.productRunner", { product: "Paperclip" }); },
    get description() { return T("adapters.adapterDisplayRegistry.experimentalRustRunnerWith"); },
    icon: Cpu,
    experimental: true,
  },
  gemini_local: {
    get label() { return T("adapters.adapterDisplayRegistry.geminiCli"); },
    get description() { return T("adapters.adapterDisplayRegistry.geminiCliHarness"); },
    icon: Gem,
  },
  grok_local: {
    get label() { return T("adapters.adapterDisplayRegistry.grokBuild"); },
    get description() { return T("adapters.adapterDisplayRegistry.grokBuildHarness"); },
    icon: Bot,
  },
  kimi_local: {
    get label() { return T("adapters.adapterDisplayRegistry.kimiCode"); },
    get description() { return T("adapters.adapterDisplayRegistry.kimiCodeCliHarness"); },
    icon: Moon,
  },
  hermes_gateway: {
    get label() { return T("adapters.adapterDisplayRegistry.hermesGateway"); },
    get description() { return T("adapters.adapterDisplayRegistry.remoteHermesApiServer"); },
    icon: Bot,
    hideFromVisualSelection: true,
  },
  hermes_local: {
    get label() { return T("adapters.adapterDisplayRegistry.hermes"); },
    get description() { return T("adapters.adapterDisplayRegistry.hermesHarness"); },
    icon: Bot,
  },
  opencode_local: {
    get label() { return T("adapters.adapterDisplayRegistry.opencode"); },
    get description() { return T("adapters.adapterDisplayRegistry.opencodeMultiProviderHarness"); },
    icon: OpenCodeLogoIcon,
  },
  pi_local: {
    get label() { return T("adapters.adapterDisplayRegistry.pi"); },
    get description() { return T("adapters.adapterDisplayRegistry.piHarness"); },
    icon: Terminal,
  },
  cursor: {
    get label() { return T("adapters.adapterDisplayRegistry.cursor"); },
    get description() { return T("adapters.adapterDisplayRegistry.cursorCliHarness"); },
    icon: MousePointer2,
  },
  // Display-only choice: persisted as paperclip_runner with provider openai_dot.
  grok_bot: { get label() { return T("adapters.adapterDisplayRegistry.grokBot"); }, experimental: true, icon: Bot, get description() { return T("adapters.adapterDisplayRegistry.anExistingExternalBot"); } },
  openai_dot: {
    get label() { return T("adapters.adapterDisplayRegistry.openaiDot"); },
    get description() { return T("adapters.adapterDisplayRegistry.yourDotInChatgpt"); },
    icon: Bot,
    experimental: true,
  },
  muse: {
    get label() { return T("adapters.adapterDisplayRegistry.musePersonalAgent"); },
    get description() { return T("adapters.adapterDisplayRegistry.yourPersonalMuseAt"); },
    icon: Bot,
    experimental: true,
  },
  cursor_cloud: {
    get label() { return T("adapters.adapterDisplayRegistry.cursorCloud"); },
    get description() { return T("adapters.adapterDisplayRegistry.managedRemoteCursorAgent"); },
    icon: MousePointer2,
  },
  openclaw_gateway: {
    get label() { return T("adapters.adapterDisplayRegistry.openclawGateway"); },
    get description() { return T("adapters.adapterDisplayRegistry.externalGatewayAdapter"); },
    icon: Bot,
    comingSoon: true,
    get disabledLabel() { return T("adapters.adapterDisplayRegistry.inviteExternalAgentsFrom"); },
    hideFromVisualSelection: true,
  },
  process: {
    get label() { return T("adapters.adapterDisplayRegistry.process"); },
    get description() { return T("adapters.adapterDisplayRegistry.internalProcessAdapter"); },
    icon: Cpu,
    comingSoon: true,
  },
  http: {
    label: "HTTP",
    get description() { return T("adapters.adapterDisplayRegistry.internalHttpAdapter"); },
    icon: Cpu,
    comingSoon: true,
  },
};

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

function humanizeType(type: string): string {
  // Strip known type suffixes so "droid_local" → "Droid", not "Droid Local"
  let base = type;
  for (const suffix of STRIPPED_TYPE_SUFFIXES) {
    if (base.endsWith(suffix)) {
      base = base.slice(0, -suffix.length);
      break;
    }
  }
  return base.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

export function getAdapterLabel(type: string): string {
  // Known labels are final — only unknown (plugin) types get a derived
  // suffix, so labels like "OpenClaw Gateway" don't become
  // "OpenClaw Gateway (gateway)".
  const known = adapterDisplayMap[type];
  if (known) return known.label;
  return withSuffix(humanizeType(type), getTypeSuffix(type));
}

export function getAdapterLabels(): Record<string, string> {
  const labels: Record<string, string> = {};
  for (const [type, info] of Object.entries(adapterDisplayMap)) {
    labels[type] = info.label;
  }
  return labels;
}

export function getAdapterDisplay(type: string): AdapterDisplayInfo {
  const known = adapterDisplayMap[type];
  if (known) return known;

  const suffix = getTypeSuffix(type);
  const label = withSuffix(humanizeType(type), suffix);
  return {
    label,
    description: suffix ? T("adapters.adapterDisplayRegistry.externalSuffixAdapter", { suffix }) : T("adapters.adapterDisplayRegistry.externalAdapter"),
    icon: Cpu,
  };
}

export function agentDisplayAdapterType(agent: { adapterType: string; adapterConfig: Record<string, unknown>; pauseReason?: unknown; metadata?: unknown }): string {
  const pendingSetup = pendingAgentSetupDisplayAdapter(agent);
  if (pendingSetup) return pendingSetup;
  if (agent.adapterType !== "paperclip_runner") return agent.adapterType;
  if (agent.adapterConfig.provider === "openai_dot" || agent.adapterConfig.provider === "grok_bot" || agent.adapterConfig.provider === "muse") {
    return agent.adapterConfig.provider;
  }
  const harness = agentHarnessType(agent.adapterType, agent.adapterConfig);
  return ["codex_local", "claude_local", "opencode_local", "pi_local", "antigravity_runtime"].includes(harness) ? harness : agent.adapterType;
}

export function isKnownAdapterType(type: string): boolean {
  return type in adapterDisplayMap;
}
