window.__ModuleLoader__.load({
  id: "@microvac/plugin-blocked",
  factory: (require) => {
    require("@microvac/ui").requireVersion("^1.9.0", "@microvac/plugin-blocked");
const module = { exports: {} };
    const exports = module.exports;
"use strict";
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name2 in all)
    __defProp(target, name2, { get: all[name2], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// src/client.tsx
var client_exports = {};
__export(client_exports, {
  apply: () => apply,
  inject: () => inject,
  name: () => name
});
module.exports = __toCommonJS(client_exports);
var import_ui4 = require("@microvac/ui");

// src/i18n.ts
var import_ui = require("@microvac/ui");

// src/messages.ts
var NAMESPACE = "microvac-blocked";
var en = {
  nav: { blocked: "Blocked" },
  page: {
    selectCompany: "Select a company to see its blocked tasks.",
    title: "Blocked",
    stuck: "{{count}} stuck",
    total_one: "{{count}} cause total",
    total_other: "{{count}} causes total",
    loadError: "Blocked tasks could not load: {{error}}",
    retry: "Retry",
    loading: "Loading blocked tasks\u2026",
    empty: "Nothing is blocked.",
    toHandle: "To handle",
    waiting: "Normal waiting"
  },
  sort: { label: "Sort", byType: "By type", chronological: "Chronological" },
  badge: { agentFailed: "Agent failed", awaitingHuman: "Waiting on human", agentRunning: "Agent working", projectPaused: "Project paused" },
  reason: {
    active_child: "Waiting on child task",
    active_dependency: "Waiting on dependency",
    stalled_review: "Review stalled",
    attention_required: "Attention required",
    scheduled_monitor: "Scheduled monitor",
    pending_decision: "Decision pending",
    ready_to_resume: "Ready to resume",
    agent_failed: "Agent failed",
    nextCheck: "Next check: {{date}}"
  },
  card: {
    chain: "Blocked chain",
    retryRun: "Retry run",
    retrying: "Retrying\u2026",
    unblock: "Unblock",
    unblocking: "Unblocking\u2026",
    report: "Report to agent",
    reporting: "Reporting\u2026",
    reassign: "Reassign"
  },
  toast: {
    runRestarted: "Run restarted",
    nothingStarted: "Nothing started",
    retryFailed: "Retry failed",
    reassigned: "Task reassigned",
    reassignFailed: "Reassign failed",
    unblocked: "Task unblocked",
    unblockedBody: "It is back in To do.",
    unblockFailed: "Unblock failed",
    reported: "Reported in {{identifier}}",
    reportedSubtask: "Reported in a subtask",
    reportFailed: "Report failed"
  }
};
var fr = {
  nav: { blocked: "Bloqu\xE9es" },
  page: {
    selectCompany: "Choisissez une entreprise pour voir ses t\xE2ches bloqu\xE9es.",
    title: "Bloqu\xE9es",
    stuck: "{{count}} coinc\xE9es",
    total_one: "{{count}} cause au total",
    total_other: "{{count}} causes au total",
    loadError: "Les t\xE2ches bloqu\xE9es n'ont pas pu \xEAtre charg\xE9es : {{error}}",
    retry: "R\xE9essayer",
    loading: "Chargement des t\xE2ches bloqu\xE9es\u2026",
    empty: "Rien n'est bloqu\xE9.",
    toHandle: "\xC0 traiter",
    waiting: "En attente normale"
  },
  sort: { label: "Tri", byType: "Par type", chronological: "Chronologique" },
  badge: { agentFailed: "\xC9chec de l'agent", awaitingHuman: "Attend un humain", agentRunning: "Agent au travail", projectPaused: "Projet en pause" },
  reason: {
    active_child: "En attente",
    active_dependency: "En attente",
    stalled_review: "Attend une revue",
    attention_required: "Intervention requise",
    scheduled_monitor: "En attente",
    pending_decision: "Attend ta d\xE9cision",
    ready_to_resume: "Pr\xEAte \xE0 reprendre",
    agent_failed: "\xC9chec de l'agent",
    nextCheck: "Prochain contr\xF4le : {{date}}"
  },
  card: {
    chain: "Cha\xEEne de blocage",
    retryRun: "Relancer le run",
    retrying: "Relance\u2026",
    unblock: "D\xE9bloquer",
    unblocking: "D\xE9blocage\u2026",
    report: "Signaler \xE0 l'agent",
    reporting: "Signalement\u2026",
    reassign: "R\xE9assigner"
  },
  toast: {
    runRestarted: "Run relanc\xE9",
    nothingStarted: "Rien n'a d\xE9marr\xE9",
    retryFailed: "La relance a \xE9chou\xE9",
    reassigned: "T\xE2che r\xE9assign\xE9e",
    reassignFailed: "La r\xE9assignation a \xE9chou\xE9",
    unblocked: "T\xE2che d\xE9bloqu\xE9e",
    unblockedBody: "Elle est de retour dans \xC0 faire.",
    unblockFailed: "Le d\xE9blocage a \xE9chou\xE9",
    reported: "Signal\xE9 dans {{identifier}}",
    reportedSubtask: "Signal\xE9 dans une sous-t\xE2che",
    reportFailed: "Le signalement a \xE9chou\xE9"
  }
};
var messages = { en, fr };

// src/i18n.ts
var t = import_ui.i18n.register(NAMESPACE, messages);
function useT() {
  return import_ui.i18n.useTranslation(NAMESPACE).t;
}

// src/page.tsx
var import_react2 = require("react");
var import_ui3 = require("@microvac/ui");

// src/model.ts
var DECISION_REASON = "awaiting_human_answer";
var VAULT_SEALED_REASON = "vault_sealed";
var PAUSED_PROJECT_REASON = "blocked_by_paused_project";
var EXCLUDED_STATUS = "backlog";
var DEFAULT_SORT_MODE = "by_type";
var SORT_MODE_STORAGE_PREFIX = "paperclip:microvac-blocked:sort-mode";
function sortModeStorageKey(companyId) {
  return `${SORT_MODE_STORAGE_PREFIX}:${companyId}`;
}
function readSortMode(companyId) {
  try {
    return localStorage.getItem(sortModeStorageKey(companyId)) === "chronological" ? "chronological" : DEFAULT_SORT_MODE;
  } catch {
    return DEFAULT_SORT_MODE;
  }
}
function writeSortMode(companyId, mode) {
  try {
    localStorage.setItem(sortModeStorageKey(companyId), mode);
  } catch {
  }
}
function collectBlockedTasks(lists) {
  const tasks3 = /* @__PURE__ */ new Map();
  for (const list of lists) for (const task of list ?? []) if (!tasks3.has(task.id) || task.blockReason) tasks3.set(task.id, task);
  const out = [];
  for (const task of tasks3.values()) {
    if (task.status === EXCLUDED_STATUS) continue;
    if (!task.blockReason && task.status !== "blocked") continue;
    if (task.blockReason?.id === DECISION_REASON) continue;
    out.push(task);
  }
  return out;
}
var CAUSE_BADGE_ORDER = ["agent_failed", "awaiting_human", "agent_running", "project_paused"];
function causeBadgeLabel(badge) {
  switch (badge) {
    case "agent_failed":
      return t("badge.agentFailed");
    case "awaiting_human":
      return t("badge.awaitingHuman");
    case "agent_running":
      return t("badge.agentRunning");
    case "project_paused":
      return t("badge.projectPaused");
    default:
      return badge;
  }
}
function directBlockerId(task) {
  return task.blockReason?.id === "blocked_by_child" ? task.blockReason.detail?.issueId ?? null : null;
}
function effectiveReasonId(task) {
  if (task.blockReason?.id === "blocked_by_child") return task.blockReason.detail?.reasonId ?? null;
  return task.blockReason?.id ?? null;
}
var NEEDS_ATTENTION_REASONS = /* @__PURE__ */ new Set([
  "stalled_review",
  "attention_required",
  "agent_failed"
]);
var NORMAL_WAIT_REASONS = /* @__PURE__ */ new Set([
  "active_child",
  "active_dependency",
  "scheduled_monitor"
]);
function finalReasonFor(orderedTasks) {
  const reason = orderedTasks.find((task) => task.blockerAttention?.reason != null)?.blockerAttention?.reason ?? null;
  if (!reason) return null;
  const terminalStatus = orderedTasks.map((task) => task.blockerAttention?.terminalBlocker?.status).find(Boolean) ?? orderedTasks[orderedTasks.length - 1]?.status;
  if (reason === "scheduled_monitor" && terminalStatus === "in_review") return "stalled_review";
  return reason;
}
function causeBadgeFor(orderedTasks, reason) {
  if (reason && NEEDS_ATTENTION_REASONS.has(reason)) return "agent_failed";
  if (reason === "pending_decision") return "awaiting_human";
  if (reason === "ready_to_resume") return "agent_running";
  if (reason && NORMAL_WAIT_REASONS.has(reason)) return "agent_running";
  const last = orderedTasks[orderedTasks.length - 1];
  const leaf = last ? effectiveReasonId(last) : null;
  if (leaf === "agent_failed") return "agent_failed";
  if (leaf === DECISION_REASON || leaf === VAULT_SEALED_REASON) return "awaiting_human";
  if (leaf === PAUSED_PROJECT_REASON) return "project_paused";
  const attention = orderedTasks.map((task) => task.blockerAttention).find((value) => value);
  if (attention?.state === "covered") return "agent_running";
  return "agent_failed";
}
function causeKeyFor(task) {
  return task.blockerAttention?.terminalBlocker?.id ?? task.id;
}
function orderChain(tasks3) {
  const byId = new Map(tasks3.map((task) => [task.id, task]));
  const pointedTo = new Set(
    tasks3.map((task) => directBlockerId(task)).filter((id) => id !== null && byId.has(id))
  );
  const root = tasks3.find((task) => !pointedTo.has(task.id)) ?? tasks3[0];
  const ordered = [];
  const visited = /* @__PURE__ */ new Set();
  let current = root;
  while (current && !visited.has(current.id)) {
    ordered.push(current);
    visited.add(current.id);
    const nextId = directBlockerId(current);
    current = nextId ? byId.get(nextId) : void 0;
  }
  for (const task of tasks3) if (!visited.has(task.id)) ordered.push(task);
  return ordered;
}
function buildCauseCards(lists) {
  const byCause = /* @__PURE__ */ new Map();
  for (const task of collectBlockedTasks(lists)) {
    const key = causeKeyFor(task);
    const members = byCause.get(key) ?? [];
    members.push(task);
    byCause.set(key, members);
  }
  const cards = [];
  for (const [causeKey, members] of byCause) {
    const ordered = orderChain(members);
    const reason = finalReasonFor(ordered);
    const chain = ordered.map((task) => ({
      id: task.id,
      identifier: task.identifier,
      title: task.title,
      status: task.status,
      blockerAttention: task.blockerAttention
    }));
    const lastOrdered = ordered[ordered.length - 1];
    const terminal = lastOrdered.blockerAttention?.terminalBlocker;
    if (terminal && terminal.id !== lastOrdered.id) {
      chain.push({ id: terminal.id, identifier: terminal.identifier ?? null, title: terminal.title ?? null, status: terminal.status ?? null });
    }
    const tip = chain[chain.length - 1];
    cards.push({
      id: causeKey,
      identifier: tip.identifier,
      title: tip.title,
      badge: causeBadgeFor(ordered, reason),
      reason,
      chain,
      tasks: ordered,
      updatedAtMs: Math.max(...ordered.map((task) => Date.parse(task.updatedAt || "") || 0))
    });
  }
  return cards;
}
function countStuckCauses(cards) {
  return cards.filter((card) => card.reason === "agent_failed" || !card.reason && card.badge === "agent_failed").length;
}
function isNormalWaitingReason(reason) {
  return reason != null && NORMAL_WAIT_REASONS.has(reason);
}
function isActionRequired(card) {
  return card.reason ? !isNormalWaitingReason(card.reason) : card.badge === "agent_failed";
}
function causeReasonLabel(reason) {
  return reason ? t(`reason.${reason}`) : null;
}
function compareCauseCardsByRecency(a, b) {
  return b.updatedAtMs - a.updatedAtMs || a.id.localeCompare(b.id);
}
function groupCauseCardsByBadge(cards) {
  const buckets = /* @__PURE__ */ new Map();
  for (const card of cards) {
    const list = buckets.get(card.badge) ?? [];
    list.push(card);
    buckets.set(card.badge, list);
  }
  const groups = [];
  for (const badge of CAUSE_BADGE_ORDER) {
    const list = buckets.get(badge);
    if (!list || list.length === 0) continue;
    groups.push({ badge, label: causeBadgeLabel(badge), cards: [...list].sort(compareCauseCardsByRecency) });
  }
  return groups;
}
function sortCauseCardsChronologically(cards) {
  return [...cards].sort(compareCauseCardsByRecency);
}
function reportSubtask(task, agentId, reason) {
  const name2 = task.identifier ?? task.title;
  return {
    parentId: task.id,
    title: `Unblock ${name2}: ${task.title}`,
    description: [`${name2} is blocked${reason ? `: ${reason}` : "."}`, "Find what it waits on and unblock it, or say why it cannot be unblocked."].join("\n\n"),
    status: "todo",
    assigneeAgentId: agentId
  };
}

// src/useBlockedTasks.ts
var import_react = require("react");
var import_ui2 = require("@microvac/ui");
var REFRESH_MS = 6e4;
function blockedTasksQueryKey(companyId) {
  return ["issues", companyId, "microvac-blocked"];
}
var ALL_COMPANIES_BLOCKED_QUERY_KEY = ["microvac", "all-companies", "blocked"];
function useBlockedTasks(companyId, allCompanies = false) {
  const query = (0, import_ui2.useQuery)({
    queryKey: blockedTasksQueryKey(companyId ?? ""),
    queryFn: () => Promise.all([
      import_ui2.tasks.list(companyId, { blockReason: "*", includeBlockedBy: true }),
      import_ui2.tasks.list(companyId, { status: "blocked", includeBlockedBy: true })
    ]),
    enabled: Boolean(companyId) && !allCompanies,
    refetchInterval: REFRESH_MS,
    refetchOnWindowFocus: true
  });
  const allCompaniesQuery = (0, import_ui2.useQuery)({
    queryKey: ALL_COMPANIES_BLOCKED_QUERY_KEY,
    queryFn: () => import_ui2.api.get("/microvac/all-companies/blocked").then((body) => [body.items]),
    enabled: allCompanies,
    refetchInterval: REFRESH_MS,
    refetchOnWindowFocus: true
  });
  const active = allCompanies ? allCompaniesQuery : query;
  const cards = (0, import_react.useMemo)(() => buildCauseCards(active.data ?? []), [active.data]);
  const groups = (0, import_react.useMemo)(() => groupCauseCardsByBadge(cards), [cards]);
  const chronological = (0, import_react.useMemo)(() => sortCauseCardsChronologically(cards), [cards]);
  return {
    groups,
    chronological,
    total: cards.length,
    stuckTotal: countStuckCauses(cards),
    isLoading: allCompanies ? active.isPending : Boolean(companyId) && active.isPending,
    error: active.error instanceof Error ? active.error : active.error ? new Error(String(active.error)) : null,
    refetch: () => void active.refetch()
  };
}
function useBlockedCount({ companyId, allCompanies }) {
  const state = useBlockedTasks(companyId, allCompanies);
  if (!allCompanies && !companyId || state.isLoading || state.error) return void 0;
  return state.stuckTotal;
}

// src/page.tsx
var import_jsx_runtime = require("react/jsx-runtime");
var NO_TARGET = { get: () => void 0 };
var noSubscription = () => () => {
};
function useReportAgentId(target) {
  const value = (0, import_react2.useSyncExternalStore)(target.subscribe ?? noSubscription, () => target.get(), () => target.get());
  const id = typeof value === "string" ? value.trim() : "";
  return id || null;
}
function errorMessage(error) {
  return error instanceof Error ? error.message : void 0;
}
function formattedDate(value) {
  return new Intl.DateTimeFormat(void 0, { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
}
function useSortMode(companyId) {
  const [mode, setMode] = (0, import_react2.useState)(() => readSortMode(companyId));
  (0, import_react2.useEffect)(() => {
    setMode(readSortMode(companyId));
  }, [companyId]);
  const update = (0, import_react2.useCallback)(
    (next) => {
      writeSortMode(companyId, next);
      setMode(next);
    },
    [companyId]
  );
  return [mode, update];
}
function useDaneelAgentId(companyId, enabled) {
  const query = (0, import_ui3.useQuery)({
    queryKey: ["microvac-daneel", companyId ?? ""],
    queryFn: () => import_ui3.api.get(`/microvac/daneel/companies/${encodeURIComponent(companyId)}`).catch(() => ({ agent: null })),
    enabled: enabled && Boolean(companyId)
  });
  return enabled ? query.data?.agent?.id ?? null : null;
}
var CompanyPrefixContext = (0, import_react2.createContext)(null);
function CompanyBlockedList({ company }) {
  const daneelAgentId = useDaneelAgentId(company.id, true);
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("section", { children: [
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("h2", { className: "text-lg font-semibold", children: company.name }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)(CompanyPrefixContext.Provider, { value: company.issuePrefix, children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)(BlockedList, { companyId: company.id, reportAgentId: daneelAgentId }) })
  ] });
}
function createBlockedPage(target = NO_TARGET) {
  return function BlockedPage({ companies }) {
    const t2 = useT();
    const { companyId } = (0, import_ui3.useSelectedCompany)();
    const configuredAgentId = useReportAgentId(target);
    const daneelAgentId = useDaneelAgentId(companyId, companies === void 0 && configuredAgentId === null);
    if (companies) return /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "space-y-6", children: companies.map((company) => /* @__PURE__ */ (0, import_jsx_runtime.jsx)(CompanyBlockedList, { company }, company.id)) });
    const reportAgentId = configuredAgentId ?? daneelAgentId;
    if (!companyId) return /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { className: "p-4 text-sm text-muted-foreground", children: t2("page.selectCompany") });
    return /* @__PURE__ */ (0, import_jsx_runtime.jsx)(BlockedList, { companyId, reportAgentId });
  };
}
function BlockedList({ companyId, reportAgentId }) {
  const t2 = useT();
  const state = useBlockedTasks(companyId);
  const queryClient = (0, import_ui3.useQueryClient)();
  const toast = (0, import_ui3.useToast)();
  const [busy, setBusy] = (0, import_react2.useState)({});
  const [sortMode, setSortMode] = useSortMode(companyId);
  const needsAttention = state.chronological.filter(isActionRequired);
  const normalWaiting = state.chronological.filter((card) => !isActionRequired(card));
  const refresh = (0, import_react2.useCallback)(
    () => queryClient.invalidateQueries({ queryKey: ["issues", companyId] }),
    [queryClient, companyId]
  );
  const run = (0, import_react2.useCallback)(
    async (task, action, work) => {
      setBusy((current) => ({ ...current, [task.id]: action }));
      try {
        await work();
        await refresh();
      } finally {
        setBusy((current) => ({ ...current, [task.id]: void 0 }));
      }
    },
    [refresh]
  );
  const actions = {
    retry: (task) => run(task, "retry", async () => {
      try {
        const outcome = await import_ui3.tasks.retry(task);
        toast(outcome.started ? { title: t2("toast.runRestarted"), tone: "success" } : { title: t2("toast.nothingStarted"), body: outcome.message ?? void 0, tone: "warn" });
      } catch (error) {
        toast({ title: t2("toast.retryFailed"), body: errorMessage(error), tone: "error" });
      }
    }),
    reassign: (task, next) => run(task, "reassign", async () => {
      try {
        await import_ui3.tasks.update(task.id, { ...next });
        toast({ title: t2("toast.reassigned"), tone: "success" });
      } catch (error) {
        toast({ title: t2("toast.reassignFailed"), body: errorMessage(error), tone: "error" });
      }
    }),
    unblock: (task) => run(task, "unblock", async () => {
      try {
        await import_ui3.tasks.update(task.id, { status: "todo" });
        toast({ title: t2("toast.unblocked"), body: t2("toast.unblockedBody"), tone: "success" });
      } catch (error) {
        toast({ title: t2("toast.unblockFailed"), body: errorMessage(error), tone: "error" });
      }
    }),
    report: reportAgentId ? (task) => run(task, "report", async () => {
      try {
        const reason = task.blockReason ? import_ui3.blockReasons.description(task.blockReason) : null;
        const created = await import_ui3.tasks.create(companyId, reportSubtask(task, reportAgentId, reason));
        toast({
          title: created.identifier ? t2("toast.reported", { identifier: created.identifier }) : t2("toast.reportedSubtask"),
          tone: "success"
        });
      } catch (error) {
        toast({ title: t2("toast.reportFailed"), body: errorMessage(error), tone: "error" });
      }
    }) : null
  };
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "max-w-3xl space-y-4", "data-microvac-blocked": "", children: [
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "flex flex-wrap items-baseline justify-between gap-2", children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "flex flex-wrap items-baseline gap-2", children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("h1", { className: "text-xl font-bold", children: t2("page.title") }),
        !state.isLoading && !state.error ? /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { className: "text-sm text-muted-foreground", "data-testid": "blocked-total", children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { "data-testid": "blocked-stuck-total", children: t2("page.stuck", { count: state.stuckTotal }) }),
          ", ",
          t2("page.total", { count: state.total })
        ] }) : null
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)(SortModeToggle, { mode: sortMode, onChange: setSortMode })
    ] }),
    state.error ? /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "flex items-center gap-2 rounded-md border border-destructive/40 p-3 text-sm", children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { children: t2("page.loadError", { error: state.error.message }) }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)(import_ui3.Button, { variant: "outline", size: "sm", onClick: state.refetch, children: t2("page.retry") })
    ] }) : state.isLoading ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { className: "text-sm text-muted-foreground", children: t2("page.loading") }) : state.total === 0 ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { className: "rounded-md border border-dashed p-6 text-center text-sm text-muted-foreground", children: t2("page.empty") }) : /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(import_jsx_runtime.Fragment, { children: [
      needsAttention.length > 0 ? /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("section", { className: "space-y-2", "data-blocked-section": "needs_attention", children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("h2", { className: "text-sm font-semibold text-muted-foreground", children: t2("page.toHandle") }),
        sortMode === "chronological" ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("ul", { className: "space-y-2", "data-testid": "blocked-chronological-list", children: needsAttention.map((card) => /* @__PURE__ */ (0, import_jsx_runtime.jsx)(CauseCardItem, { card, companyId, busy, actions }, card.id)) }) : state.groups.map((group) => ({ ...group, cards: group.cards.filter(isActionRequired) })).filter((group) => group.cards.length > 0).map((group) => /* @__PURE__ */ (0, import_jsx_runtime.jsx)(Group, { group, companyId, busy, actions }, group.badge))
      ] }) : null,
      normalWaiting.length > 0 ? /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("details", { className: "space-y-2", "data-blocked-section": "normal_waiting", children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("summary", { className: "flex cursor-pointer items-center gap-2 text-sm font-semibold text-muted-foreground", children: [
          t2("page.waiting"),
          " ",
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)(import_ui3.Badge, { variant: "secondary", children: normalWaiting.length })
        ] }),
        sortMode === "chronological" ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("ul", { className: "mt-2 space-y-2", "data-testid": "blocked-chronological-list", children: normalWaiting.map((card) => /* @__PURE__ */ (0, import_jsx_runtime.jsx)(CauseCardItem, { card, companyId, busy, actions }, card.id)) }) : /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "mt-2 space-y-2", children: state.groups.map((group) => ({ ...group, cards: group.cards.filter((card) => !isActionRequired(card)) })).filter((group) => group.cards.length > 0).map((group) => /* @__PURE__ */ (0, import_jsx_runtime.jsx)(Group, { group, companyId, busy, actions }, group.badge)) })
      ] }) : null
    ] })
  ] });
}
var SORT_MODES = [
  { value: "by_type", labelKey: "sort.byType" },
  { value: "chronological", labelKey: "sort.chronological" }
];
function SortModeToggle({ mode, onChange }) {
  const t2 = useT();
  return /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "inline-flex rounded-md border p-1", role: "group", "aria-label": t2("sort.label"), "data-testid": "blocked-sort-mode", children: SORT_MODES.map((option) => /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
    import_ui3.Button,
    {
      type: "button",
      size: "sm",
      variant: "ghost",
      "aria-pressed": mode === option.value,
      onClick: () => onChange(option.value),
      className: (0, import_ui3.cn)("min-w-28", mode === option.value && "bg-accent text-accent-foreground"),
      children: t2(option.labelKey)
    },
    option.value
  )) });
}
function Group({
  group,
  companyId,
  busy,
  actions
}) {
  useT();
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("section", { className: "space-y-2", "data-blocked-group": group.badge, children: [
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("h2", { className: "flex items-center gap-2 text-sm font-semibold text-muted-foreground", children: [
      group.label,
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)(import_ui3.Badge, { variant: "secondary", children: group.cards.length })
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("ul", { className: "space-y-2", children: group.cards.map((card) => /* @__PURE__ */ (0, import_jsx_runtime.jsx)(CauseCardItem, { card, companyId, busy, actions }, card.id)) })
  ] });
}
var CARD_TINT_CLASS = {
  agent_failed: "border-l-destructive bg-destructive/5 dark:bg-destructive/10",
  awaiting_human: "border-l-amber-500 bg-amber-50/60 dark:border-l-amber-400 dark:bg-amber-500/10",
  agent_running: "border-l-blue-500 bg-blue-50/60 dark:border-l-blue-400 dark:bg-blue-500/10",
  project_paused: "border-l-muted-foreground/40 bg-muted/40"
};
var BADGE_TEXT_CLASS = {
  awaiting_human: "text-amber-700 dark:text-amber-300",
  agent_running: "text-blue-700 dark:text-blue-300"
};
function CauseCardItem({
  card,
  companyId,
  busy,
  actions
}) {
  const t2 = useT();
  const prefix = (0, import_react2.useContext)(CompanyPrefixContext);
  const actionTask = card.tasks[card.tasks.length - 1];
  const disabled = Boolean(busy[actionTask.id]);
  const busyAction = busy[actionTask.id];
  const { RotateCcw, LockOpen, MessageSquareWarning } = import_ui3.icons;
  const reasonLabel = causeReasonLabel(card.reason);
  const terminal = card.chain[card.chain.length - 1];
  const nextCheckAt = card.tasks.find((task) => task.blockerAttention?.terminalBlocker?.id === terminal?.id)?.blockerAttention?.terminalBlocker?.monitorNextCheckAt ?? card.tasks.find((task) => task.monitorNextCheckAt)?.monitorNextCheckAt;
  const nextCheckDate = nextCheckAt ? new Date(nextCheckAt) : null;
  const hasNextCheckDate = nextCheckDate && !Number.isNaN(nextCheckDate.getTime());
  const showTerminalDetail = card.reason === "active_child" || card.reason === "active_dependency" || card.reason === "pending_decision";
  const hasSpecificDetail = card.reason === "scheduled_monitor" && hasNextCheckDate || showTerminalDetail && terminal;
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(
    "li",
    {
      className: (0, import_ui3.cn)("rounded-lg border-l-4 border bg-card p-3", CARD_TINT_CLASS[card.badge]),
      "data-blocked-cause": card.id,
      "data-cause-badge": card.badge,
      children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "flex flex-wrap items-baseline gap-x-2 gap-y-1", children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(import_ui3.Link, { to: `${prefix ? `/${prefix}` : ""}/issues/${card.identifier ?? card.id}`, className: "min-w-0 break-words font-medium hover:underline", children: [
            card.identifier ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "mr-1.5 font-mono text-xs text-muted-foreground", children: card.identifier }) : null,
            card.title
          ] }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
            import_ui3.Badge,
            {
              variant: card.badge === "agent_failed" ? "destructive" : "secondary",
              className: BADGE_TEXT_CLASS[card.badge],
              "data-testid": "blocked-cause-badge",
              children: reasonLabel ?? causeBadgeLabel(card.badge)
            }
          ),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "text-xs text-muted-foreground", children: (0, import_ui3.relativeTime)(new Date(card.updatedAtMs)) })
        ] }),
        card.chain.length > 1 ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
          "nav",
          {
            className: "mt-1 flex flex-wrap items-center gap-x-1 gap-y-0.5 text-xs text-muted-foreground",
            "aria-label": t2("card.chain"),
            "data-testid": "blocked-cause-chain",
            children: card.chain.map((link, index) => /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { className: "flex items-center gap-1", children: [
              index > 0 ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { "aria-hidden": "true", children: "\u2192" }) : null,
              link.status ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)(import_ui3.StatusIcon, { status: link.status, blockerAttention: link.blockerAttention, size: "sm" }) : null,
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)(import_ui3.Link, { to: `${prefix ? `/${prefix}` : ""}/issues/${link.identifier ?? link.id}`, className: "hover:underline", children: link.identifier ?? link.title ?? link.id })
            ] }, link.id))
          }
        ) : null,
        reasonLabel || actionTask.blockReason ? /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("p", { className: "mt-1 text-xs text-muted-foreground", "data-testid": "blocked-cause-detail", children: [
          reasonLabel,
          hasNextCheckDate ? /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(import_jsx_runtime.Fragment, { children: [
            " \xB7 ",
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("time", { dateTime: nextCheckDate.toISOString(), children: t2("reason.nextCheck", { date: formattedDate(nextCheckDate) }) })
          ] }) : null,
          showTerminalDetail && terminal ? /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(import_jsx_runtime.Fragment, { children: [
            " \xB7 ",
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)(import_ui3.Link, { to: `/issues/${terminal.identifier ?? terminal.id}`, className: "hover:underline", children: terminal.identifier ?? terminal.title ?? terminal.id })
          ] }) : null,
          !reasonLabel || !hasSpecificDetail ? actionTask.blockReason ? /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(import_jsx_runtime.Fragment, { children: [
            " \xB7 ",
            import_ui3.blockReasons.description(actionTask.blockReason)
          ] }) : null : null
        ] }) : null,
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "mt-2 flex flex-wrap items-center gap-2", children: [
          card.badge === "project_paused" ? null : /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(import_ui3.Button, { variant: "outline", size: "sm", disabled, onClick: () => void actions.retry(actionTask), children: [
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)(RotateCcw, { className: "size-3.5" }),
            busyAction === "retry" ? t2("card.retrying") : t2("card.retryRun")
          ] }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(import_ui3.Button, { variant: "outline", size: "sm", disabled, onClick: () => void actions.unblock(actionTask), children: [
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)(LockOpen, { className: "size-3.5" }),
            busyAction === "unblock" ? t2("card.unblocking") : t2("card.unblock")
          ] }),
          actions.report ? /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(import_ui3.Button, { variant: "outline", size: "sm", disabled, onClick: () => void actions.report(actionTask), children: [
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)(MessageSquareWarning, { className: "size-3.5" }),
            busyAction === "report" ? t2("card.reporting") : t2("card.report")
          ] }) : null,
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { className: "flex items-center gap-1 text-xs text-muted-foreground", "aria-label": t2("card.reassign"), children: [
            t2("card.reassign"),
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
              import_ui3.AssigneePicker,
              {
                companyId,
                disabled,
                value: { assigneeAgentId: actionTask.assigneeAgentId, assigneeUserId: actionTask.assigneeUserId },
                onChange: (next) => void actions.reassign(actionTask, next)
              }
            )
          ] })
        ] })
      ]
    }
  );
}

// src/client.tsx
var name = "@microvac/plugin-blocked";
var inject = ["pages", "bottomBar"];
function apply(ctx, config = {}) {
  ctx.pages.provide("blocked", {
    id: name,
    component: createBlockedPage(config.reportToAgentId),
    useCount: useBlockedCount,
    navigation: { label: () => t("nav.blocked"), icon: import_ui4.icons.OctagonAlert, to: "/blocked" }
  });
  ctx.bottomBar.provide({ id: "blocked", label: () => t("nav.blocked"), icon: import_ui4.icons.OctagonAlert, to: "/blocked", slot: "blocked" });
}

    return module.exports;
  },
});
