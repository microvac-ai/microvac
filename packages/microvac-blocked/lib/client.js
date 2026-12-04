window.__ModuleLoader__.load({
  id: "@microvac/plugin-blocked",
  factory: (require) => {
    require("@microvac/ui").requireVersion("^1.2.0", "@microvac/plugin-blocked");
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
var import_ui3 = require("@microvac/ui");

// src/page.tsx
var import_react2 = require("react");
var import_ui2 = require("@microvac/ui");

// src/model.ts
var DECISION_REASON = "awaiting_human_answer";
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
var CAUSE_BADGE_ORDER = ["agent_failed", "awaiting_human", "agent_running"];
var CAUSE_BADGE_LABELS = {
  agent_failed: "Agent failed",
  awaiting_human: "Waiting on human",
  agent_running: "Agent working"
};
function directBlockerId(task) {
  return task.blockReason?.id === "blocked_by_child" ? task.blockReason.detail?.issueId ?? null : null;
}
function effectiveReasonId(task) {
  if (task.blockReason?.id === "blocked_by_child") return task.blockReason.detail?.reasonId ?? null;
  return task.blockReason?.id ?? null;
}
function causeBadgeFor(orderedTasks) {
  const last = orderedTasks[orderedTasks.length - 1];
  const leaf = last ? effectiveReasonId(last) : null;
  if (leaf === "agent_failed") return "agent_failed";
  if (leaf === DECISION_REASON) return "awaiting_human";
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
    const chain = ordered.map((task) => ({ id: task.id, identifier: task.identifier, title: task.title }));
    const lastOrdered = ordered[ordered.length - 1];
    const terminal = lastOrdered.blockerAttention?.terminalBlocker;
    if (terminal && terminal.id !== lastOrdered.id) {
      chain.push({ id: terminal.id, identifier: terminal.identifier ?? null, title: terminal.title ?? null });
    }
    const tip = chain[chain.length - 1];
    cards.push({
      id: causeKey,
      identifier: tip.identifier,
      title: tip.title,
      badge: causeBadgeFor(ordered),
      chain,
      tasks: ordered,
      updatedAtMs: Math.max(...ordered.map((task) => Date.parse(task.updatedAt || "") || 0))
    });
  }
  return cards;
}
function countStuckCauses(cards) {
  return cards.filter((card) => card.badge === "agent_failed").length;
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
    groups.push({ badge, label: CAUSE_BADGE_LABELS[badge], cards: [...list].sort(compareCauseCardsByRecency) });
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
var import_ui = require("@microvac/ui");
var REFRESH_MS = 6e4;
function blockedTasksQueryKey(companyId) {
  return ["issues", companyId, "microvac-blocked"];
}
function useBlockedTasks(companyId) {
  const query = (0, import_ui.useQuery)({
    queryKey: blockedTasksQueryKey(companyId ?? ""),
    queryFn: () => Promise.all([
      import_ui.tasks.list(companyId, { blockReason: "*", includeBlockedBy: true }),
      import_ui.tasks.list(companyId, { status: "blocked", includeBlockedBy: true })
    ]),
    enabled: Boolean(companyId),
    refetchInterval: REFRESH_MS,
    refetchOnWindowFocus: true
  });
  const cards = (0, import_react.useMemo)(() => buildCauseCards(query.data ?? []), [query.data]);
  const groups = (0, import_react.useMemo)(() => groupCauseCardsByBadge(cards), [cards]);
  const chronological = (0, import_react.useMemo)(() => sortCauseCardsChronologically(cards), [cards]);
  return {
    groups,
    chronological,
    total: cards.length,
    stuckTotal: countStuckCauses(cards),
    isLoading: Boolean(companyId) && query.isPending,
    error: query.error instanceof Error ? query.error : query.error ? new Error(String(query.error)) : null,
    refetch: () => void query.refetch()
  };
}
function useBlockedCount({ companyId }) {
  const state = useBlockedTasks(companyId);
  return state.isLoading || state.error ? void 0 : state.stuckTotal;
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
  const query = (0, import_ui2.useQuery)({
    queryKey: ["microvac-daneel", companyId ?? ""],
    queryFn: () => import_ui2.api.get(`/microvac/daneel/companies/${encodeURIComponent(companyId)}`).catch(() => ({ agent: null })),
    enabled: enabled && Boolean(companyId)
  });
  return enabled ? query.data?.agent?.id ?? null : null;
}
function createBlockedPage(target = NO_TARGET) {
  return function BlockedPage() {
    const { companyId } = (0, import_ui2.useSelectedCompany)();
    const configuredAgentId = useReportAgentId(target);
    const daneelAgentId = useDaneelAgentId(companyId, configuredAgentId === null);
    const reportAgentId = configuredAgentId ?? daneelAgentId;
    if (!companyId) return /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { className: "p-4 text-sm text-muted-foreground", children: "Select a company to see its blocked tasks." });
    return /* @__PURE__ */ (0, import_jsx_runtime.jsx)(BlockedList, { companyId, reportAgentId });
  };
}
function BlockedList({ companyId, reportAgentId }) {
  const state = useBlockedTasks(companyId);
  const queryClient = (0, import_ui2.useQueryClient)();
  const toast = (0, import_ui2.useToast)();
  const [busy, setBusy] = (0, import_react2.useState)({});
  const [sortMode, setSortMode] = useSortMode(companyId);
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
        const outcome = await import_ui2.tasks.retry(task);
        toast(outcome.started ? { title: "Run restarted", tone: "success" } : { title: "Nothing started", body: outcome.message ?? void 0, tone: "warn" });
      } catch (error) {
        toast({ title: "Retry failed", body: errorMessage(error), tone: "error" });
      }
    }),
    reassign: (task, next) => run(task, "reassign", async () => {
      try {
        await import_ui2.tasks.update(task.id, { ...next });
        toast({ title: "Task reassigned", tone: "success" });
      } catch (error) {
        toast({ title: "Reassign failed", body: errorMessage(error), tone: "error" });
      }
    }),
    unblock: (task) => run(task, "unblock", async () => {
      try {
        await import_ui2.tasks.update(task.id, { status: "todo" });
        toast({ title: "Task unblocked", body: "It is back in To do.", tone: "success" });
      } catch (error) {
        toast({ title: "Unblock failed", body: errorMessage(error), tone: "error" });
      }
    }),
    report: reportAgentId ? (task) => run(task, "report", async () => {
      try {
        const reason = task.blockReason ? import_ui2.blockReasons.description(task.blockReason) : null;
        const created = await import_ui2.tasks.create(companyId, reportSubtask(task, reportAgentId, reason));
        toast({ title: `Reported in ${created.identifier ?? "a subtask"}`, tone: "success" });
      } catch (error) {
        toast({ title: "Report failed", body: errorMessage(error), tone: "error" });
      }
    }) : null
  };
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "max-w-3xl space-y-4", "data-microvac-blocked": "", children: [
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "flex flex-wrap items-baseline justify-between gap-2", children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "flex flex-wrap items-baseline gap-2", children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("h1", { className: "text-xl font-bold", children: "Blocked" }),
        !state.isLoading && !state.error ? /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { className: "text-sm text-muted-foreground", "data-testid": "blocked-total", children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { "data-testid": "blocked-stuck-total", children: [
            state.stuckTotal,
            " stuck"
          ] }),
          ", ",
          state.total,
          " ",
          state.total === 1 ? "cause" : "causes",
          " total"
        ] }) : null
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)(SortModeToggle, { mode: sortMode, onChange: setSortMode })
    ] }),
    state.error ? /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "flex items-center gap-2 rounded-md border border-destructive/40 p-3 text-sm", children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { children: [
        "Blocked tasks could not load: ",
        state.error.message
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)(import_ui2.Button, { variant: "outline", size: "sm", onClick: state.refetch, children: "Retry" })
    ] }) : state.isLoading ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { className: "text-sm text-muted-foreground", children: "Loading blocked tasks\u2026" }) : state.total === 0 ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { className: "rounded-md border border-dashed p-6 text-center text-sm text-muted-foreground", children: "Nothing is blocked." }) : sortMode === "chronological" ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("ul", { className: "space-y-2", "data-testid": "blocked-chronological-list", children: state.chronological.map((card) => /* @__PURE__ */ (0, import_jsx_runtime.jsx)(CauseCardItem, { card, companyId, busy, actions }, card.id)) }) : state.groups.map((group) => /* @__PURE__ */ (0, import_jsx_runtime.jsx)(Group, { group, companyId, busy, actions }, group.badge))
  ] });
}
var SORT_MODES = [
  { value: "by_type", label: "By type" },
  { value: "chronological", label: "Chronological" }
];
function SortModeToggle({ mode, onChange }) {
  return /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "inline-flex rounded-md border p-1", role: "group", "aria-label": "Sort", "data-testid": "blocked-sort-mode", children: SORT_MODES.map((option) => /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
    import_ui2.Button,
    {
      type: "button",
      size: "sm",
      variant: "ghost",
      "aria-pressed": mode === option.value,
      onClick: () => onChange(option.value),
      className: (0, import_ui2.cn)("min-w-28", mode === option.value && "bg-accent text-accent-foreground"),
      children: option.label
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
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("section", { className: "space-y-2", "data-blocked-group": group.badge, children: [
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("h2", { className: "flex items-center gap-2 text-sm font-semibold text-muted-foreground", children: [
      group.label,
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)(import_ui2.Badge, { variant: "secondary", children: group.cards.length })
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("ul", { className: "space-y-2", children: group.cards.map((card) => /* @__PURE__ */ (0, import_jsx_runtime.jsx)(CauseCardItem, { card, companyId, busy, actions }, card.id)) })
  ] });
}
var CARD_TINT_CLASS = {
  agent_failed: "border-l-destructive bg-destructive/5 dark:bg-destructive/10",
  awaiting_human: "border-l-amber-500 bg-amber-50/60 dark:border-l-amber-400 dark:bg-amber-500/10",
  agent_running: "border-l-blue-500 bg-blue-50/60 dark:border-l-blue-400 dark:bg-blue-500/10"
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
  const actionTask = card.tasks[card.tasks.length - 1];
  const disabled = Boolean(busy[actionTask.id]);
  const busyAction = busy[actionTask.id];
  const { RotateCcw, LockOpen, MessageSquareWarning } = import_ui2.icons;
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(
    "li",
    {
      className: (0, import_ui2.cn)("rounded-lg border-l-4 border bg-card p-3", CARD_TINT_CLASS[card.badge]),
      "data-blocked-cause": card.id,
      "data-cause-badge": card.badge,
      children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "flex flex-wrap items-baseline gap-x-2 gap-y-1", children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(import_ui2.Link, { to: `/issues/${card.identifier ?? card.id}`, className: "min-w-0 break-words font-medium hover:underline", children: [
            card.identifier ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "mr-1.5 font-mono text-xs text-muted-foreground", children: card.identifier }) : null,
            card.title
          ] }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
            import_ui2.Badge,
            {
              variant: card.badge === "agent_failed" ? "destructive" : "secondary",
              className: BADGE_TEXT_CLASS[card.badge],
              "data-testid": "blocked-cause-badge",
              children: CAUSE_BADGE_LABELS[card.badge]
            }
          ),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "text-xs text-muted-foreground", children: (0, import_ui2.relativeTime)(new Date(card.updatedAtMs)) })
        ] }),
        card.chain.length > 1 ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
          "nav",
          {
            className: "mt-1 flex flex-wrap items-center gap-x-1 gap-y-0.5 text-xs text-muted-foreground",
            "aria-label": "Blocked chain",
            "data-testid": "blocked-cause-chain",
            children: card.chain.map((link, index) => /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { className: "flex items-center gap-1", children: [
              index > 0 ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { "aria-hidden": "true", children: "\u2192" }) : null,
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)(import_ui2.Link, { to: `/issues/${link.identifier ?? link.id}`, className: "hover:underline", children: link.identifier ?? link.title ?? link.id })
            ] }, link.id))
          }
        ) : null,
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "mt-2 flex flex-wrap items-center gap-2", children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(import_ui2.Button, { variant: "outline", size: "sm", disabled, onClick: () => void actions.retry(actionTask), children: [
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)(RotateCcw, { className: "size-3.5" }),
            busyAction === "retry" ? "Retrying\u2026" : "Retry run"
          ] }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(import_ui2.Button, { variant: "outline", size: "sm", disabled, onClick: () => void actions.unblock(actionTask), children: [
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)(LockOpen, { className: "size-3.5" }),
            busyAction === "unblock" ? "Unblocking\u2026" : "Unblock"
          ] }),
          actions.report ? /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(import_ui2.Button, { variant: "outline", size: "sm", disabled, onClick: () => void actions.report(actionTask), children: [
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)(MessageSquareWarning, { className: "size-3.5" }),
            busyAction === "report" ? "Reporting\u2026" : "Report to agent"
          ] }) : null,
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { className: "flex items-center gap-1 text-xs text-muted-foreground", "aria-label": "Reassign", children: [
            "Reassign",
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
              import_ui2.AssigneePicker,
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
    navigation: { label: "Blocked", icon: import_ui3.icons.OctagonAlert, to: "/blocked" }
  });
  ctx.bottomBar.provide({ id: "blocked", label: "Blocked", icon: import_ui3.icons.OctagonAlert, to: "/blocked", slot: "blocked" });
}

    return module.exports;
  },
});
