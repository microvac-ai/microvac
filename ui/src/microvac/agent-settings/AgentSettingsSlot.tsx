import { useMemo } from "react";
import { MICROVAC_AGENT_SETTINGS_SLOT, type AgentSettingsContext } from "@paperclipai/shared";
import { MicrovacSlotHost } from "../kernel/paperclip-slots";

/**
 * Microvac hook point on the agent page (Settings › Permissions): client
 * plugins add their per-agent panels here (`microvac.agent-settings`), for
 * example the task routing plugin's reserved projects (ADR 0021).
 */
export function AgentSettingsSlot({ companyId, agentId, agentName }: AgentSettingsContext) {
  const context = useMemo<AgentSettingsContext>(() => ({ companyId, agentId, agentName }), [companyId, agentId, agentName]);
  return <MicrovacSlotHost slotKey={MICROVAC_AGENT_SETTINGS_SLOT} context={context} />;
}
