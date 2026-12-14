import type { Db } from "@paperclipai/db";
import { listAgentsAtDailyCapWithPendingWork } from "./heartbeat/timer-policy.js";

/**
 * MON-1727: exposes the `listAgentsAtDailyCapWithPendingWork` signal
 * (MON-1670) — already powering the `agent_daily_cap_alert` attention card
 * and the company health dashboard's `agentsAtDailyCapWithPendingWork`
 * field (MON-1679) — as its own diagnostics read, so monitoring/ops tooling
 * can watch it without parsing the full dashboard summary payload.
 */
export function diagnosticsService(db: Pick<Db, "select">) {
  return {
    agentsAtDailyCapWithPendingWork: async (companyId: string, now = new Date()) => {
      const agents = await listAgentsAtDailyCapWithPendingWork(db, companyId, now);
      return { count: agents.length, agents };
    },
  };
}
