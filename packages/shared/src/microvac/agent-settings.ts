/**
 * Browser kernel slot (`dsh-client-ui-slots` list slot) where a client plugin
 * adds a panel to an agent's settings (Settings › Permissions), for example
 * the task routing plugin's reserved projects (ADR 0021). Each occupant
 * receives `{ context: AgentSettingsContext }`.
 */
export const MICROVAC_AGENT_SETTINGS_SLOT = "microvac.agent-settings";

/** What the agent page hands the agent settings slot's occupants. */
export interface AgentSettingsContext {
  companyId: string;
  agentId: string;
  agentName: string;
}
