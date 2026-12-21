export interface DashboardRunActivityDay {
  date: string;
  succeeded: number;
  /**
   * True failures for the day, excluding process-loss/restart kills that were
   * later recovered by a successful retry (those are surfaced in `recovered`).
   */
  failed: number;
  /**
   * Runs that terminated as failed, timed_out, or interrupted (shutdown) but
   * whose retry chain eventually succeeded — e.g. restart-killed runs and
   * shutdown interrupts that recovered. Kept out of `failed` so the headline
   * failure count reflects true, unrecovered failures.
   */
  recovered: number;
  other: number;
  total: number;
  /**
   * Per-error-code breakdown of the (true) `failed` count for the day, so a
   * spike can be attributed to an error class (e.g. `process_lost`,
   * `provider_quota`, `workspace_validation_failed`). Recovered runs are not
   * included here. Runs with no error code are bucketed under `unknown`.
   */
  failedByErrorCode: Record<string, number>;
}

export interface DashboardAgentAtDailyCap {
  agentId: string;
  agentName: string;
  reason: "heartbeat.daily_run_limit" | "heartbeat.daily_cost_limit"
    | "heartbeat.daily_token_limit" | "heartbeat.instance_daily_token_limit";
  observed: number;
  limit: number;
  pendingIssueCount: number;
  /** Midnight UTC, when the daily counter resets and the alert clears itself. */
  resumesAt: string;
}

export interface DashboardSummary {
  companyId: string;
  agents: {
    active: number;
    running: number;
    paused: number;
    error: number;
  };
  tasks: {
    open: number;
    inProgress: number;
    blocked: number;
    done: number;
  };
  costs: {
    monthSpendCents: number;
    monthBudgetCents: number;
    monthUtilizationPercent: number;
  };
  pendingApprovals: number;
  budgets: {
    activeIncidents: number;
    pendingApprovals: number;
    pausedAgents: number;
    pausedProjects: number;
  };
  /**
   * MON-1679: agents blocked by their own daily run/cost cap while they still
   * have assigned todo/in_progress work — the same signal that drives the
   * `agent_daily_cap_alert` attention card (MON-1670), surfaced here so the
   * company health dashboard never drifts from it.
   */
  agentsAtDailyCapWithPendingWork: {
    count: number;
    agents: DashboardAgentAtDailyCap[];
  };
  runActivity: DashboardRunActivityDay[];
}
