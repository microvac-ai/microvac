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
var STATUS_BLOCKED_GROUP = "status_blocked";
var DECISION_REASON = "awaiting_human_answer";
function groupRank(task) {
  return task.blockReason ? task.blockReason.priority : Number.POSITIVE_INFINITY;
}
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
function blockStatus(task) {
  const reason = task.blockReason;
  if (reason?.id === "agent_failed") return "stuck";
  if (reason?.id === "blocked_by_child") {
    const leaf = reason.detail?.reasonId;
    if (leaf === "agent_failed") return "stuck";
    if (leaf === "awaiting_human_answer") return "waiting";
  }
  if (task.blockerAttention) return task.blockerAttention.state === "covered" ? "waiting" : "stuck";
  return "stuck";
}
function waitingOnText(task) {
  const reason = task.blockReason;
  const where = reason?.detail?.identifier ?? reason?.detail?.title;
  if (where) return `waiting on ${where}`;
  const terminal = task.blockerAttention?.terminalBlocker;
  if (terminal) return `waiting on ${terminal.identifier ?? terminal.title ?? "another task"}`;
  return null;
}
function countStuckTasks(groups) {
  return groups.reduce((sum, group) => sum + group.tasks.filter((task) => blockStatus(task) === "stuck").length, 0);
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
function groupBlockedTasks(lists, label) {
  const groups = /* @__PURE__ */ new Map();
  for (const task of collectBlockedTasks(lists)) {
    const id = task.blockReason?.id ?? STATUS_BLOCKED_GROUP;
    let group = groups.get(id);
    if (!group) {
      const name2 = task.blockReason ? label(task.blockReason.id, task.blockReason.label) : "Status: blocked";
      group = { id, label: name2, tasks: [], rank: groupRank(task) };
      groups.set(id, group);
    }
    group.tasks.push(task);
  }
  return [...groups.values()].sort((a, b) => a.rank - b.rank || a.label.localeCompare(b.label)).map(({ rank: _rank, ...group }) => ({
    ...group,
    tasks: group.tasks.sort((a, b) => {
      const statusOrder = (blockStatus(a) === "stuck" ? 0 : 1) - (blockStatus(b) === "stuck" ? 0 : 1);
      return statusOrder || Date.parse(a.updatedAt) - Date.parse(b.updatedAt) || a.id.localeCompare(b.id);
    })
  }));
}
function sortBlockedTasksChronologically(lists) {
  return collectBlockedTasks(lists).sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt) || a.id.localeCompare(b.id));
}
function blockedDetail(task) {
  const detail = task.blockReason?.detail;
  const where = detail?.identifier ?? detail?.title;
  if (where) return `blocked by ${where}`;
  if (detail?.text) return detail.text;
  const blockers = (task.blockedBy ?? []).map((blocker) => blocker.identifier ?? blocker.title);
  return blockers.length > 0 ? `blocked by ${blockers.join(", ")}` : null;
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
  const groups = (0, import_react.useMemo)(() => groupBlockedTasks(query.data ?? [], import_ui.blockReasons.label), [query.data]);
  const chronological = (0, import_react.useMemo)(() => sortBlockedTasksChronologically(query.data ?? []), [query.data]);
  return {
    groups,
    chronological,
    total: groups.reduce((sum, group) => sum + group.tasks.length, 0),
    stuckTotal: countStuckTasks(groups),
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
        const reason = task.blockReason ? import_ui2.blockReasons.description(task.blockReason) : blockedDetail(task);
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
          state.total === 1 ? "task" : "tasks",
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
    ] }) : state.isLoading ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { className: "text-sm text-muted-foreground", children: "Loading blocked tasks\u2026" }) : state.total === 0 ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { className: "rounded-md border border-dashed p-6 text-center text-sm text-muted-foreground", children: "Nothing is blocked." }) : sortMode === "chronological" ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("ul", { className: "space-y-2", "data-testid": "blocked-chronological-list", children: state.chronological.map((task) => /* @__PURE__ */ (0, import_jsx_runtime.jsx)(TaskRow, { task, companyId, busy: busy[task.id], actions }, task.id)) }) : state.groups.map((group) => /* @__PURE__ */ (0, import_jsx_runtime.jsx)(Group, { group, companyId, busy, actions }, group.id))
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
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("section", { className: "space-y-2", "data-blocked-group": group.id, children: [
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("h2", { className: "flex items-center gap-2 text-sm font-semibold text-muted-foreground", children: [
      group.label,
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)(import_ui2.Badge, { variant: "secondary", children: group.tasks.length })
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("ul", { className: "space-y-2", children: group.tasks.map((task) => /* @__PURE__ */ (0, import_jsx_runtime.jsx)(TaskRow, { task, companyId, busy: busy[task.id], actions }, task.id)) })
  ] });
}
function TaskRow({
  task,
  companyId,
  busy,
  actions
}) {
  const status = blockStatus(task);
  const stuck = status === "stuck";
  const detail = stuck ? blockedDetail(task) : waitingOnText(task) ?? blockedDetail(task);
  const disabled = Boolean(busy);
  const { RotateCcw, LockOpen, MessageSquareWarning } = import_ui2.icons;
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(
    "li",
    {
      className: (0, import_ui2.cn)(
        "rounded-lg border-l-4 border bg-card p-3",
        stuck ? "border-l-destructive" : "border-l-blue-500 dark:border-l-blue-400"
      ),
      "data-blocked-task": task.id,
      "data-block-status": status,
      children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "flex flex-wrap items-baseline gap-x-2 gap-y-1", children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(import_ui2.Link, { to: `/issues/${task.identifier ?? task.id}`, className: "min-w-0 break-words font-medium hover:underline", children: [
            task.identifier ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "mr-1.5 font-mono text-xs text-muted-foreground", children: task.identifier }) : null,
            task.title
          ] }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
            import_ui2.Badge,
            {
              variant: stuck ? "destructive" : "secondary",
              className: stuck ? void 0 : "text-blue-700 dark:text-blue-300",
              children: stuck ? "Stuck" : "Waiting"
            }
          ),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "text-xs text-muted-foreground", children: (0, import_ui2.relativeTime)(task.updatedAt) })
        ] }),
        detail ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { className: "mt-1 text-sm text-muted-foreground", children: detail }) : null,
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "mt-2 flex flex-wrap items-center gap-2", children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(import_ui2.Button, { variant: "outline", size: "sm", disabled, onClick: () => void actions.retry(task), children: [
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)(RotateCcw, { className: "size-3.5" }),
            busy === "retry" ? "Retrying\u2026" : "Retry run"
          ] }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(import_ui2.Button, { variant: "outline", size: "sm", disabled, onClick: () => void actions.unblock(task), children: [
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)(LockOpen, { className: "size-3.5" }),
            busy === "unblock" ? "Unblocking\u2026" : "Unblock"
          ] }),
          actions.report ? /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(import_ui2.Button, { variant: "outline", size: "sm", disabled, onClick: () => void actions.report(task), children: [
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)(MessageSquareWarning, { className: "size-3.5" }),
            busy === "report" ? "Reporting\u2026" : "Report to agent"
          ] }) : null,
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { className: "flex items-center gap-1 text-xs text-muted-foreground", "aria-label": "Reassign", children: [
            "Reassign",
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
              import_ui2.AssigneePicker,
              {
                companyId,
                disabled,
                value: { assigneeAgentId: task.assigneeAgentId, assigneeUserId: task.assigneeUserId },
                onChange: (next) => void actions.reassign(task, next)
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
