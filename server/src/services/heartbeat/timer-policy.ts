import { agents, companies, heartbeatRuns, costEvents, issues, type Db } from "@paperclipai/db";
import { AGENT_DEFAULT_MAX_CONCURRENT_RUNS, compareCents } from "@paperclipai/shared";
import { and, eq, gte, lt, notInArray, sql, isNull, inArray, type SQL } from "drizzle-orm";
import { asBoolean, asNumber, parseObject } from "../../adapters/utils.js";
import { isHeartbeatWakeOnDemandEnabled } from "../heartbeat-policy.js";
import { nonIdleSlackIssueCondition } from "../slack-conversation-state.js";

const HEARTBEAT_MAX_CONCURRENT_RUNS_DEFAULT = AGENT_DEFAULT_MAX_CONCURRENT_RUNS;
const HEARTBEAT_MAX_CONCURRENT_RUNS_MIN = 1;
const HEARTBEAT_MAX_CONCURRENT_RUNS_MAX = 50;
const HEARTBEAT_MAX_IN_PROGRESS_ISSUES_MIN = 1;
const HEARTBEAT_MAX_IN_PROGRESS_ISSUES_MAX = 500;
const TIMER_ACTIONABLE_ISSUE_STATUSES = ["todo", "in_progress"] as const;
const SINGLE_RUN_RUNNER_PROVIDERS = ["openai_dot", "grok_bot", "muse"];

function normalizeMaxConcurrentRuns(value: unknown) {
  const parsed = Math.floor(
    asNumber(value, HEARTBEAT_MAX_CONCURRENT_RUNS_DEFAULT),
  );
  if (!Number.isFinite(parsed)) return HEARTBEAT_MAX_CONCURRENT_RUNS_DEFAULT;
  return Math.max(
    HEARTBEAT_MAX_CONCURRENT_RUNS_MIN,
    Math.min(HEARTBEAT_MAX_CONCURRENT_RUNS_MAX, parsed),
  );
}

/** The same limit as `parseHeartbeatPolicy(agent).maxConcurrentRuns`, read in SQL. */
export function maxConcurrentRunsSql(): SQL<number> {
  const configured = sql`${agents.runtimeConfig}->'heartbeat'->'maxConcurrentRuns'`;
  return sql<number>`(case
    when ${agents.adapterType} = 'paperclip_runner'
      and ${agents.adapterConfig}->>'provider' in (${sql.join(SINGLE_RUN_RUNNER_PROVIDERS.map(provider => sql`${provider}`), sql`, `)}) then 1
    when jsonb_typeof(${configured}) = 'number' then greatest(${HEARTBEAT_MAX_CONCURRENT_RUNS_MIN},
      least(${HEARTBEAT_MAX_CONCURRENT_RUNS_MAX}, floor((${configured})::text::numeric)))
    else ${HEARTBEAT_MAX_CONCURRENT_RUNS_DEFAULT} end)`;
}

/**
 * Secondary runs an agent may start beyond its primary runs (MON-1562), read
 * from `runtimeConfig.heartbeat.maxSecondaryRuns`. Unset means none: the cap is
 * opt-in, so an agent never borrows an instance slot unless configured to.
 */
function normalizeMaxSecondaryRuns(value: unknown) {
  const parsed = Math.floor(asNumber(value, 0));
  if (!Number.isFinite(parsed)) return 0;
  return Math.max(0, Math.min(HEARTBEAT_MAX_CONCURRENT_RUNS_MAX, parsed));
}

/**
 * Agent work-in-progress ticket cap (MON-1668): the number of `in_progress`
 * issues the agent may hold at once, from
 * `runtimeConfig.heartbeat.maxInProgressIssues`. Absent or invalid falls back
 * to `fallback` (`maxConcurrentRuns + 1`), never to "unlimited" — a WIP cap
 * with no default would let the exact bug this guards against recur silently.
 */
function normalizeMaxInProgressIssues(value: unknown, fallback: number) {
  if (value === null || value === undefined || value === "") return fallback;
  const parsed = Math.floor(asNumber(value, fallback));
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(
    HEARTBEAT_MAX_IN_PROGRESS_ISSUES_MIN,
    Math.min(HEARTBEAT_MAX_IN_PROGRESS_ISSUES_MAX, parsed),
  );
}

/** The same cap as `parseHeartbeatPolicy(agent).maxSecondaryRuns`, read in SQL. */
export function maxSecondaryRunsSql(): SQL<number> {
  const configured = sql`${agents.runtimeConfig}->'heartbeat'->'maxSecondaryRuns'`;
  return sql<number>`(case
    when ${agents.adapterType} = 'paperclip_runner'
      and ${agents.adapterConfig}->>'provider' in (${sql.join(SINGLE_RUN_RUNNER_PROVIDERS.map(provider => sql`${provider}`), sql`, `)}) then 0
    when jsonb_typeof(${configured}) = 'number' then greatest(0,
      least(${HEARTBEAT_MAX_CONCURRENT_RUNS_MAX}, floor((${configured})::text::numeric)))
    else 0 end)`;
}

export function heartbeatTimerPolicyIsWellFormed(agent: typeof agents.$inferSelect): boolean {
  const record = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
  if (!record(agent.runtimeConfig)) return false;
  const heartbeat = agent.runtimeConfig.heartbeat;
  if (heartbeat === undefined) return true;
  if (!record(heartbeat)) return false;
  for (const key of ["enabled", "wakeOnDemand", "wakeOnAssignment", "wakeOnOnDemand", "wakeOnAutomation",
    "skipTimerWhenNoActionableWork", "requireActionableTimerWork", "issueOnlyTimer"]) {
    if (heartbeat[key] !== undefined && typeof heartbeat[key] !== "boolean") return false;
  }
  for (const key of ["intervalSec", "maxConcurrentRuns", "maxSecondaryRuns", "maxInProgressIssues", "maxDailyRuns", "dailyRunLimit", "dailyRunCap", "maxRunsPerDay",
    "maxDailyCostCents", "dailyCostCentsLimit", "dailySpendCentsLimit", "dailyBudgetCents", "maxDailyTokens"]) {
    const v = heartbeat[key];
    if (v !== undefined && v !== null && v !== "" && (typeof v !== "number" || !Number.isFinite(v) || v < 0)) return false;
  }
  return true;
}

export function parseHeartbeatPolicy(agent: typeof agents.$inferSelect) {
  const runtimeConfig = parseObject(agent.runtimeConfig);
  const heartbeat = parseObject(runtimeConfig.heartbeat);
  const isSingleRunRunner = agent.adapterType === "paperclip_runner" &&
    SINGLE_RUN_RUNNER_PROVIDERS.includes(String(parseObject(agent.adapterConfig).provider));
  const maxConcurrentRuns = isSingleRunRunner ? 1 : normalizeMaxConcurrentRuns(heartbeat.maxConcurrentRuns);

  return {
    enabled: asBoolean(heartbeat.enabled, false),
    intervalSec: Math.max(0, asNumber(heartbeat.intervalSec, 0)),
    wakeOnDemand: isHeartbeatWakeOnDemandEnabled(agent),
    maxConcurrentRuns,
    maxSecondaryRuns: isSingleRunRunner ? 0 : normalizeMaxSecondaryRuns(heartbeat.maxSecondaryRuns),
    // MON-1668: how many `in_progress` issues the agent may hold at once.
    // Absent config defaults to one more than its concurrent-run slots, so it
    // can still pick up a secondary ticket without starving its queue.
    maxInProgressIssues: normalizeMaxInProgressIssues(heartbeat.maxInProgressIssues, maxConcurrentRuns + 1),
    skipTimerWhenNoActionableWork: asBoolean(
      heartbeat.skipTimerWhenNoActionableWork ??
        heartbeat.requireActionableTimerWork ??
        heartbeat.issueOnlyTimer,
      false,
    ),
    maxDailyRuns: normalizeOptionalNonNegativeInteger(
      heartbeat.maxDailyRuns ??
        heartbeat.dailyRunLimit ??
        heartbeat.dailyRunCap ??
        heartbeat.maxRunsPerDay,
    ),
    maxDailyCostCents: normalizeOptionalNonNegativeInteger(
      heartbeat.maxDailyCostCents ??
        heartbeat.dailyCostCentsLimit ??
        heartbeat.dailySpendCentsLimit ??
        heartbeat.dailyBudgetCents,
    ),
    // Uncached input + output tokens the agent may spend per UTC day. Unlike
    // maxDailyCostCents it also bounds subscription-billed adapters, which
    // record a 0 cost (`subscription_included`) but still report tokens.
    maxDailyTokens: normalizeOptionalNonNegativeInteger(heartbeat.maxDailyTokens),
  };
}

/**
 * Instance-wide daily token ceiling (env `MICROVAC_MAX_DAILY_TOKENS`, unset or
 * 0 = no cap): uncached input + output tokens recorded in `cost_events` by
 * every agent of every company since midnight UTC. Read per call so an
 * operator can change it without a restart of the queue.
 */
export function instanceDailyTokenLimit(env: NodeJS.ProcessEnv = process.env): number | null {
  const raw = env.MICROVAC_MAX_DAILY_TOKENS?.trim();
  if (!raw) return null;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) return null;
  return Math.floor(parsed);
}

/** The tokens the daily token caps count: uncached input + output (cache reads excluded). */
const dailyTokenSumSql = () =>
  sql<string>`coalesce(sum(${costEvents.inputTokens}::bigint + ${costEvents.outputTokens}::bigint), 0)::text`;

function normalizeOptionalNonNegativeInteger(value: unknown) {
  if (value === null || value === undefined || value === "") return null;
  const normalized = Math.floor(asNumber(value, 0));
  return normalized >= 0 ? normalized : null;
}

function currentUtcDayWindow(now = new Date()) {
  const start = new Date(
    Date.UTC(
      now.getUTCFullYear(),
      now.getUTCMonth(),
      now.getUTCDate(),
      0,
      0,
      0,
      0,
    ),
  );
  const end = new Date(
    Date.UTC(
      now.getUTCFullYear(),
      now.getUTCMonth(),
      now.getUTCDate() + 1,
      0,
      0,
      0,
      0,
    ),
  );
  return { start, end };
}



type TimerAgent = typeof agents.$inferSelect;
type TimerPolicy = ReturnType<typeof parseHeartbeatPolicy>;
type DailyCap = { reason: string; observed: number; limit: number } | null;
const timerKey = (companyId: string, agentId: string) => JSON.stringify([companyId, agentId]);
function dailyRunConditions(scope: SQL, now: Date) {
  const { start, end } = currentUtcDayWindow(now);
  return and(scope, gte(heartbeatRuns.startedAt, start), lt(heartbeatRuns.startedAt, end),
    notInArray(heartbeatRuns.status, ["queued", "scheduled_retry"]));
}
function dailyCostConditions(scope: SQL, now: Date) {
  const { start, end } = currentUtcDayWindow(now);
  return and(scope, gte(costEvents.occurredAt, start), lt(costEvents.occurredAt, end));
}
function actionableConditions(scope: SQL) {
  return and(scope, isNull(issues.assigneeUserId), sql`(${issues.hiddenAt} is null or ${issues.dispatchWhileHidden})`,
    inArray(issues.status, [...TIMER_ACTIONABLE_ISSUE_STATUSES]), isNull(issues.conversationAgentId), nonIdleSlackIssueCondition());
}
export function heartbeatDailyCapFromTotals(policy: TimerPolicy,
  totals: { runs?: number; cost?: string; tokens?: number; instanceTokens?: number },
  checks: { checkRunCap?: boolean; checkCostCap?: boolean; checkTokenCap?: boolean; instanceTokenLimit?: number | null } = {}): DailyCap {
  if (checks.checkRunCap !== false && policy.maxDailyRuns !== null && (totals.runs ?? 0) >= policy.maxDailyRuns)
    return { reason: "heartbeat.daily_run_limit", observed: totals.runs ?? 0, limit: policy.maxDailyRuns };
  if (checks.checkCostCap !== false && policy.maxDailyCostCents !== null
    && compareCents(totals.cost ?? "0", policy.maxDailyCostCents) >= 0)
    return { reason: "heartbeat.daily_cost_limit", observed: Number(totals.cost ?? "0"), limit: policy.maxDailyCostCents };
  if (checks.checkTokenCap !== false) {
    if (policy.maxDailyTokens !== null && (totals.tokens ?? 0) >= policy.maxDailyTokens)
      return { reason: "heartbeat.daily_token_limit", observed: totals.tokens ?? 0, limit: policy.maxDailyTokens };
    const instanceLimit = checks.instanceTokenLimit ?? null;
    if (instanceLimit !== null && (totals.instanceTokens ?? 0) >= instanceLimit)
      // `observed` reports the limit, never the total: the total sums other
      // companies' usage, and this result reaches company-scoped surfaces
      // (run cancellations, wake receipts, attention, diagnostics).
      return { reason: "heartbeat.instance_daily_token_limit", observed: instanceLimit, limit: instanceLimit };
  }
  return null;
}
type WipLimitBlock = { reason: "agent_wip_limit"; observed: number; limit: number } | null;
/**
 * MON-1668: whether the agent's `in_progress` ticket count is already at (or
 * past) its WIP cap. A pure helper over an already-observed count, so the
 * admission gate and its tests can supply the count without a DB round trip.
 */
export function agentWipLimitBlockFromCount(policy: TimerPolicy, inProgressCount: number): WipLimitBlock {
  if (inProgressCount >= policy.maxInProgressIssues)
    return { reason: "agent_wip_limit", observed: inProgressCount, limit: policy.maxInProgressIssues };
  return null;
}

const ACTIVE_HEARTBEAT_RUN_STATUSES = ["queued", "running", "scheduled_retry"] as const;

/**
 * MON-1766: a `scheduled` monitor (PR CI watch, http probe, external wait)
 * parks its issue `in_progress` with no live run until the monitor fires.
 * Counting that issue as WIP means every `issue_blockers_resolved` /
 * monitor wake on the agent's *other* tickets gets cancelled by the very
 * gate the parked issue is itself waiting behind, in an unbounded loop
 * (observed: 965/1000 runs cancelled by `agent_wip_limit` in 2h30, 0 useful
 * runs). Excluded only while no run for it is still active, so a monitor
 * issue that is genuinely mid-run still counts.
 */
function isParkedOnScheduledMonitorWithNoActiveRunSql(): SQL {
  return sql`coalesce((
    ${issues.executionState}->'monitor'->>'status' = 'scheduled'
    and not exists (
      select 1 from ${heartbeatRuns}
      where coalesce(${heartbeatRuns.issueId}::text, ${heartbeatRuns.nativeIssueId}::text,
          ${heartbeatRuns.contextSnapshot}->>'issueId', ${heartbeatRuns.contextSnapshot}->>'taskId') = ${issues.id}::text
        and ${heartbeatRuns.status} in (${sql.join(ACTIVE_HEARTBEAT_RUN_STATUSES.map(status => sql`${status}`), sql`, `)})
    )
  ), false)`;
}

/** Counted toward an agent's WIP cap: `in_progress` and not parked on an idle scheduled monitor (MON-1766). */
export function agentWipCountableIssueCondition(scope: SQL): SQL {
  return and(scope, sql`not ${isParkedOnScheduledMonitorWithNoActiveRunSql()}`)!;
}

const PENDING_WORK_ISSUE_STATUSES = ["todo", "in_progress"] as const;

export interface AgentDailyCapAlert {
  agentId: string;
  companyId: string;
  agentName: string;
  reason: HeartbeatDailyCapReason;
  observed: number;
  limit: number;
  pendingIssueCount: number;
  /** Midnight UTC, when the daily counter resets and the alert clears itself. */
  resumesAt: Date;
}

export type HeartbeatDailyCapReason =
  | "heartbeat.daily_run_limit"
  | "heartbeat.daily_cost_limit"
  | "heartbeat.daily_token_limit"
  | "heartbeat.instance_daily_token_limit";

/** Human wording of a daily cap, completing "<agent> reached …". */
export function heartbeatDailyCapLabel(reason: string): string {
  switch (reason) {
    case "heartbeat.daily_run_limit": return "its daily run limit";
    case "heartbeat.daily_cost_limit": return "its daily cost limit";
    case "heartbeat.daily_token_limit": return "its daily token limit";
    case "heartbeat.instance_daily_token_limit": return "this instance's daily token limit";
    default: return "a daily limit";
  }
}

/**
 * Today's tokens across every company: the one instance-wide read of this
 * module (listed in rules/company-scope-exceptions.mdc). The total never
 * leaves this module: a company only learns that the instance cap is reached
 * (`heartbeatDailyCapFromTotals` reports the limit, not the total). Scoping the sum
 * by company lets `cost_events_company_occurred_idx` serve it instead of a
 * table scan.
 */
async function readInstanceDailyTokens(client: Pick<Db, "select">, now: Date): Promise<number> {
  const companyIds = (await client.select({ id: companies.id }).from(companies)).map(row => row.id);
  if (companyIds.length === 0) return 0;
  const [row] = await client.select({ total: dailyTokenSumSql() }).from(costEvents)
    .where(dailyCostConditions(inArray(costEvents.companyId, companyIds), now));
  return Number(row?.total ?? 0);
}

async function readAgentDailyTokens(client: Pick<Db, "select">, companyId: string, agentIds: string[], now: Date) {
  const tokens = new Map<string, number>();
  if (agentIds.length === 0) return tokens;
  const rows = await client.select({ agentId: costEvents.agentId, total: dailyTokenSumSql() })
    .from(costEvents)
    .where(dailyCostConditions(and(eq(costEvents.companyId, companyId), inArray(costEvents.agentId, agentIds))!, now))
    .groupBy(costEvents.agentId);
  for (const row of rows) if (row.agentId) tokens.set(row.agentId, Number(row.total ?? 0));
  return tokens;
}

/**
 * MON-1670: an agent blocked by its own daily run/cost cap while it still has
 * assigned `todo`/`in_progress` work goes unnoticed unless a human happens to
 * check. Recomputed live from the same totals as `heartbeatDailyCapFromTotals`
 * (no stored row), so the result clears itself the moment the UTC day rolls
 * over or the limit is raised, without a separate reconciliation step.
 */
export async function listAgentsAtDailyCapWithPendingWork(
  db: Pick<Db, "select">,
  companyId: string,
  now = new Date(),
): Promise<AgentDailyCapAlert[]> {
  const companyAgents = await db.select().from(agents).where(eq(agents.companyId, companyId));
  const policies = new Map(companyAgents.map(agent => [agent.id, parseHeartbeatPolicy(agent)]));
  const instanceTokenLimit = instanceDailyTokenLimit();
  const capCandidates = companyAgents.filter(agent => {
    const policy = policies.get(agent.id)!;
    return policy.maxDailyRuns !== null || policy.maxDailyCostCents !== null || policy.maxDailyTokens !== null
      || instanceTokenLimit !== null;
  });
  if (capCandidates.length === 0) return [];
  const tokens = await readAgentDailyTokens(db, companyId,
    capCandidates.filter(agent => policies.get(agent.id)!.maxDailyTokens !== null).map(agent => agent.id), now);
  const instanceTokens = instanceTokenLimit !== null ? await readInstanceDailyTokens(db, now) : 0;

  const runIds = capCandidates.filter(agent => policies.get(agent.id)!.maxDailyRuns !== null).map(agent => agent.id);
  const costIds = capCandidates.filter(agent => policies.get(agent.id)!.maxDailyCostCents !== null).map(agent => agent.id);

  const runs = new Map<string, number>();
  if (runIds.length) {
    const rows = await db.select({ agentId: heartbeatRuns.agentId, total: sql<number>`count(*)::integer` })
      .from(heartbeatRuns)
      .where(dailyRunConditions(inArray(heartbeatRuns.agentId, runIds), now))
      .groupBy(heartbeatRuns.agentId);
    for (const row of rows) runs.set(row.agentId, Number(row.total ?? 0));
  }

  const costs = new Map<string, string>();
  if (costIds.length) {
    const rows = await db.select({ agentId: costEvents.agentId, total: sql<string>`coalesce(sum(${costEvents.costCents}), 0)::text` })
      .from(costEvents)
      .where(dailyCostConditions(inArray(costEvents.agentId, costIds), now))
      .groupBy(costEvents.agentId);
    for (const row of rows) if (row.agentId) costs.set(row.agentId, row.total);
  }

  const capped: AgentDailyCapAlert[] = [];
  for (const agent of capCandidates) {
    const policy = policies.get(agent.id)!;
    const cap = heartbeatDailyCapFromTotals(policy,
      { runs: runs.get(agent.id), cost: costs.get(agent.id), tokens: tokens.get(agent.id), instanceTokens },
      { instanceTokenLimit });
    if (!cap) continue;
    capped.push({
      agentId: agent.id,
      companyId,
      agentName: agent.name,
      reason: cap.reason as AgentDailyCapAlert["reason"],
      observed: cap.observed,
      limit: cap.limit,
      pendingIssueCount: 0,
      resumesAt: currentUtcDayWindow(now).end,
    });
  }
  if (capped.length === 0) return [];

  const pendingRows = await db
    .select({ agentId: issues.assigneeAgentId, total: sql<number>`count(*)::integer` })
    .from(issues)
    .where(and(
      eq(issues.companyId, companyId),
      inArray(issues.assigneeAgentId, capped.map(agent => agent.agentId)),
      inArray(issues.status, [...PENDING_WORK_ISSUE_STATUSES]),
    ))
    .groupBy(issues.assigneeAgentId);
  const pending = new Map<string, number>();
  for (const row of pendingRows) if (row.agentId) pending.set(row.agentId, Number(row.total ?? 0));

  return capped
    .map(alert => ({ ...alert, pendingIssueCount: pending.get(alert.agentId) ?? 0 }))
    .filter(alert => alert.pendingIssueCount > 0);
}

export function projectTimerHeartbeatSchedule(agent: TimerAgent, now: Date,
  input: { actionable: boolean | null; cap: DailyCap }) {
  const policy = parseHeartbeatPolicy(agent);
  if (!policy.enabled || policy.intervalSec <= 0 || policy.maxDailyRuns === 0 || policy.maxDailyCostCents === 0 || policy.maxDailyTokens === 0)
    return { deadline: null, policy, actionable: null, cap: null };
  if (input.actionable === false) return { deadline: null, policy, actionable: false, cap: null };
  const dueAt = new Date(agent.lastHeartbeatAt ?? agent.createdAt).getTime() + policy.intervalSec * 1000;
  return { deadline: input.cap ? Math.max(dueAt, currentUtcDayWindow(now).end.getTime()) : dueAt,
    policy, actionable: input.actionable, cap: input.cap };
}

export function createHeartbeatTimerPolicy(db: Pick<Db, "select">) {
  async function getHeartbeatDailyCapBlock(agent: TimerAgent, policy: TimerPolicy,
    options: { checkRunCap?: boolean; checkCostCap?: boolean; checkTokenCap?: boolean; excludeRunId?: string | null; now?: Date } = {},
    client: Pick<Db, "select"> = db): Promise<DailyCap> {
    const now = options.now ?? new Date();
    if (options.checkRunCap !== false && policy.maxDailyRuns !== null) {
      const [row] = await client.select({ total: sql<number>`count(*)::integer` }).from(heartbeatRuns)
        .where(dailyRunConditions(and(eq(heartbeatRuns.companyId, agent.companyId), eq(heartbeatRuns.agentId, agent.id),
          options.excludeRunId ? sql`${heartbeatRuns.id} <> ${options.excludeRunId}` : undefined)!, now));
      const cap = heartbeatDailyCapFromTotals(policy, { runs: Number(row?.total ?? 0) }, { checkCostCap: false });
      if (cap) return cap;
    }
    if (options.checkCostCap !== false && policy.maxDailyCostCents !== null) {
      const [row] = await client.select({ total: sql<string>`coalesce(sum(${costEvents.costCents}), 0)::text` }).from(costEvents)
        .where(dailyCostConditions(and(eq(costEvents.companyId, agent.companyId), eq(costEvents.agentId, agent.id))!, now));
      const cap = heartbeatDailyCapFromTotals(policy, { cost: String(row?.total ?? 0) }, { checkRunCap: false, checkTokenCap: false });
      if (cap) return cap;
    }
    if (options.checkTokenCap !== false) {
      const instanceTokenLimit = instanceDailyTokenLimit();
      if (policy.maxDailyTokens === null && instanceTokenLimit === null) return null;
      const tokens = policy.maxDailyTokens !== null
        ? (await readAgentDailyTokens(client, agent.companyId, [agent.id], now)).get(agent.id) ?? 0
        : 0;
      const instanceTokens = instanceTokenLimit !== null ? await readInstanceDailyTokens(client, now) : 0;
      return heartbeatDailyCapFromTotals(policy, { tokens, instanceTokens },
        { checkRunCap: false, checkCostCap: false, instanceTokenLimit });
    }
    return null;
  }
  async function hasActionableTimerWork(agent: TimerAgent) {
    const rows = await db.select({ id: issues.id }).from(issues)
      .where(actionableConditions(and(eq(issues.companyId, agent.companyId), eq(issues.assigneeAgentId, agent.id))!)).limit(1);
    return rows.length > 0;
  }
  /**
   * MON-1668: refuses taking a new issue into `in_progress` once the agent
   * already holds `maxInProgressIssues` of them. `targetIssueId` identifies
   * the issue this admission would start work on; when it is already
   * `in_progress` for this same agent, admitting it adds no new WIP (a
   * continuation, not a new pickup), so it is exempt from the count.
   */
  async function getAgentWipLimitBlock(agent: TimerAgent, policy: TimerPolicy,
    targetIssueId: string | null, client: Pick<Db, "select"> = db): Promise<WipLimitBlock> {
    if (!targetIssueId) return null;
    const [target] = await client.select({ status: issues.status, assigneeAgentId: issues.assigneeAgentId })
      .from(issues).where(and(eq(issues.id, targetIssueId), eq(issues.companyId, agent.companyId))).limit(1);
    if (!target) return null;
    if (target.status === "in_progress" && target.assigneeAgentId === agent.id) return null;
    const [row] = await client.select({ total: sql<number>`count(*)::integer` }).from(issues)
      .where(agentWipCountableIssueCondition(
        and(eq(issues.companyId, agent.companyId), eq(issues.assigneeAgentId, agent.id), eq(issues.status, "in_progress"))!,
      ));
    return agentWipLimitBlockFromCount(policy, Number(row?.total ?? 0));
  }
  async function readTimerHeartbeatSchedule(agent: TimerAgent, now = new Date()) {
    const policy = parseHeartbeatPolicy(agent);
    if (!policy.enabled || policy.intervalSec <= 0 || policy.maxDailyRuns === 0 || policy.maxDailyCostCents === 0 || policy.maxDailyTokens === 0)
      return projectTimerHeartbeatSchedule(agent, now, { actionable: null, cap: null });
    const actionable = policy.skipTimerWhenNoActionableWork ? await hasActionableTimerWork(agent) : null;
    const cap = actionable === false ? null : await getHeartbeatDailyCapBlock(agent, policy, { now });
    return projectTimerHeartbeatSchedule(agent, now, { actionable, cap });
  }
  async function readTimerHeartbeatSchedules(candidates: TimerAgent[], now: Date, checkBudget: () => void = () => {}) {
    if (candidates.length > 10_000) return;
    const allowed = new Set(candidates.map(agent => timerKey(agent.companyId, agent.id)));
    if (allowed.size !== candidates.length) return;
    const eligible = candidates.filter(agent => {
      const p = parseHeartbeatPolicy(agent);
      return p.enabled && p.intervalSec > 0 && p.maxDailyRuns !== 0 && p.maxDailyCostCents !== 0 && p.maxDailyTokens !== 0;
    });
    const runIds = eligible.filter(a => parseHeartbeatPolicy(a).maxDailyRuns !== null).map(a => a.id);
    const costIds = eligible.filter(a => parseHeartbeatPolicy(a).maxDailyCostCents !== null).map(a => a.id);
    const actionableIds = eligible.filter(a => parseHeartbeatPolicy(a).skipTimerWhenNoActionableWork).map(a => a.id);
    const tokenIds = eligible.filter(a => parseHeartbeatPolicy(a).maxDailyTokens !== null).map(a => a.id);
    const instanceTokenLimit = instanceDailyTokenLimit();
    const runs = new Map<string, number>(), costs = new Map<string, string>(), actionable = new Set<string>();
    const tokens = new Map<string, number>();
    let instanceTokens = 0;
    const state: unknown[] = [];
    if (runIds.length) {
      checkBudget();
      const rows = await db.select({ companyId: heartbeatRuns.companyId, agentId: heartbeatRuns.agentId,
        total: sql<number>`count(*)::integer` }).from(heartbeatRuns)
        .where(dailyRunConditions(inArray(heartbeatRuns.agentId, runIds), now))
        .groupBy(heartbeatRuns.companyId, heartbeatRuns.agentId).orderBy(heartbeatRuns.companyId, heartbeatRuns.agentId).limit(10_001);
      if (rows.length > 10_000) return;
      for (const row of rows) {
        checkBudget();
        const key = timerKey(row.companyId, row.agentId);
        if (!allowed.has(key) || runs.has(key) || typeof row.total !== "number" || !Number.isSafeInteger(row.total) || row.total < 0) return;
        runs.set(key, row.total);
      }
      state.push(rows);
    }
    if (costIds.length) {
      checkBudget();
      const rows = await db.select({ companyId: costEvents.companyId, agentId: costEvents.agentId,
        total: sql<string>`coalesce(sum(${costEvents.costCents}), 0)::text` }).from(costEvents)
        .where(dailyCostConditions(inArray(costEvents.agentId, costIds), now))
        .groupBy(costEvents.companyId, costEvents.agentId).orderBy(costEvents.companyId, costEvents.agentId).limit(10_001);
      if (rows.length > 10_000) return;
      for (const row of rows) {
        checkBudget();
        if (!row.agentId) return;
        const key = timerKey(row.companyId, row.agentId);
        if (!allowed.has(key) || costs.has(key) || typeof row.total !== "string" || !/^-?\d+(?:\.\d+)?$/.test(row.total)) return;
        costs.set(key, row.total);
      }
      state.push(rows);
    }
    if (tokenIds.length) {
      checkBudget();
      const rows = await db.select({ companyId: costEvents.companyId, agentId: costEvents.agentId, total: dailyTokenSumSql() })
        .from(costEvents)
        .where(dailyCostConditions(and(
          inArray(costEvents.companyId, [...new Set(eligible.filter(a => tokenIds.includes(a.id)).map(a => a.companyId))]),
          inArray(costEvents.agentId, tokenIds),
        )!, now))
        .groupBy(costEvents.companyId, costEvents.agentId).orderBy(costEvents.companyId, costEvents.agentId).limit(10_001);
      if (rows.length > 10_000) return;
      for (const row of rows) {
        checkBudget();
        if (!row.agentId) return;
        const key = timerKey(row.companyId, row.agentId);
        const total = Number(row.total);
        if (!allowed.has(key) || tokens.has(key) || !Number.isSafeInteger(total) || total < 0) return;
        tokens.set(key, total);
      }
      state.push(rows);
    }
    if (instanceTokenLimit !== null && eligible.length) {
      checkBudget();
      instanceTokens = await readInstanceDailyTokens(db, now);
      state.push([{ instanceTokens }]);
    }
    if (actionableIds.length) {
      checkBudget();
      const rows = await db.select({ companyId: issues.companyId, agentId: issues.assigneeAgentId }).from(issues)
        .where(actionableConditions(inArray(issues.assigneeAgentId, actionableIds)))
        .groupBy(issues.companyId, issues.assigneeAgentId).orderBy(issues.companyId, issues.assigneeAgentId).limit(10_001);
      if (rows.length > 10_000) return;
      for (const row of rows) {
        checkBudget();
        if (!row.agentId) return;
        const key = timerKey(row.companyId, row.agentId);
        if (!allowed.has(key) || actionable.has(key)) return;
        actionable.add(key);
      }
      state.push(rows);
    }
    const schedules = new Map<string, ReturnType<typeof projectTimerHeartbeatSchedule>>();
    for (const agent of candidates) {
      checkBudget();
      const policy = parseHeartbeatPolicy(agent), key = timerKey(agent.companyId, agent.id);
      schedules.set(agent.id, projectTimerHeartbeatSchedule(agent, now, {
        actionable: policy.skipTimerWhenNoActionableWork ? actionable.has(key) : null,
        cap: heartbeatDailyCapFromTotals(policy,
          { runs: runs.get(key), cost: costs.get(key), tokens: tokens.get(key), instanceTokens },
          { instanceTokenLimit }),
      }));
    }
    return { schedules, state };
  }
  async function nextTimerHeartbeatAt(agent: TimerAgent, now = new Date()): Promise<number | null> {
    return (await readTimerHeartbeatSchedule(agent, now)).deadline;
  }
  return { parseHeartbeatPolicy, getHeartbeatDailyCapBlock, getAgentWipLimitBlock, hasActionableTimerWork, nextTimerHeartbeatAt,
    readTimerHeartbeatSchedule, readTimerHeartbeatSchedules };
}
