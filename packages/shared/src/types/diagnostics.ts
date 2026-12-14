import type { DashboardAgentAtDailyCap } from "./dashboard.js";

/**
 * MON-1727: the same `listAgentsAtDailyCapWithPendingWork` signal that backs
 * the `agent_daily_cap_alert` attention card (MON-1670) and the company
 * health dashboard's `agentsAtDailyCapWithPendingWork` field (MON-1679),
 * exposed on its own as a diagnostics read so monitoring/ops tooling can
 * watch it without parsing the full dashboard summary payload.
 */
export interface AgentDailyCapDiagnostics {
  count: number;
  agents: DashboardAgentAtDailyCap[];
}
