window.__ModuleLoader__.load({
  id: "@microvac/plugin-watch-plan",
  factory: (require) => {
    require("@microvac/ui").requireVersion("^1.9.0", "@microvac/plugin-watch-plan");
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
  TASK_DETAIL_VIEW_SLOT: () => TASK_DETAIL_VIEW_SLOT,
  WatchPlanChecklistOccupant: () => WatchPlanChecklistOccupant,
  apply: () => apply,
  inject: () => inject,
  name: () => name
});
module.exports = __toCommonJS(client_exports);
var import_ui2 = require("@microvac/ui");

// src/i18n.ts
var import_ui = require("@microvac/ui");

// src/messages.ts
var NAMESPACE = "watch-plan-checklist";
var messages = {
  en: {
    title: "Watch plan",
    loadError: "Unable to load watch plan. Please try again.",
    status: {
      pending: "Pending",
      passed: "Passed",
      failed: "Failed",
      reset: "Reset"
    },
    check: {
      pr_ci: "PR CI checks",
      pr_merge: "PR merge",
      workflow_on_sha: "Release workflow on commit",
      npm_version: "npm version published",
      http_content_match: "HTTP content match",
      external_service: "External service"
    },
    nextCheck: "Next check: {{date}}",
    pausedReason: "Paused: {{reason}}",
    restartedAt: "Restarted at commit {{sha}}"
  },
  fr: {
    title: "Plan de surveillance",
    loadError: "Impossible de charger le plan de surveillance. R\xE9essayez.",
    status: {
      pending: "En attente",
      passed: "R\xE9ussi",
      failed: "\xC9chou\xE9",
      reset: "R\xE9initialis\xE9"
    },
    check: {
      pr_ci: "V\xE9rifications CI de la PR",
      pr_merge: "Fusion de la PR",
      workflow_on_sha: "Workflow de release sur le commit",
      npm_version: "Version npm publi\xE9e",
      http_content_match: "Correspondance de contenu HTTP",
      external_service: "Service externe"
    },
    nextCheck: "Prochaine v\xE9rification : {{date}}",
    pausedReason: "En pause : {{reason}}",
    restartedAt: "Red\xE9marr\xE9 sur le commit {{sha}}"
  }
};

// src/i18n.ts
var t = import_ui.i18n.register(NAMESPACE, messages);
function useT() {
  return import_ui.i18n.useTranslation(NAMESPACE).t;
}

// src/client.tsx
var import_jsx_runtime = require("react/jsx-runtime");
var name = "@microvac/plugin-watch-plan";
var inject = ["slots"];
var TASK_DETAIL_VIEW_SLOT = "paperclip.taskDetailView";
var POLL_INTERVAL_MS = 15e3;
function isNotFound(error) {
  return typeof error === "object" && error !== null && "status" in error && error.status === 404;
}
function isLivePlan(plan) {
  return plan?.status === "running" || plan?.status === "paused";
}
function useWatchPlan(issueId) {
  return (0, import_ui2.useQuery)({
    queryKey: ["microvac-watch-plan-checklist", issueId ?? ""],
    queryFn: () => import_ui2.api.get(`/issues/${encodeURIComponent(issueId)}/watch-plan`),
    enabled: issueId !== null,
    refetchInterval: (query) => isNotFound(query.state.error) || !isLivePlan(query.state.data?.plan) ? false : POLL_INTERVAL_MS,
    refetchOnWindowFocus: false,
    retry: false
  });
}
function formattedDate(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(void 0, { dateStyle: "medium", timeStyle: "short" }).format(date);
}
var KNOWN_CHECK_TYPES = ["pr_ci", "pr_merge", "workflow_on_sha", "npm_version", "http_content_match", "external_service"];
function checkTypeLabel(t2, type) {
  return KNOWN_CHECK_TYPES.includes(type) ? t2(`check.${type}`) : type;
}
function CheckRow({ check, current, t: t2 }) {
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(
    "li",
    {
      className: (0, import_ui2.cn)("flex items-center gap-2 py-1", current && "font-medium"),
      "data-check-type": check.type,
      "data-check-status": check.status,
      "aria-current": current ? "step" : void 0,
      children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)(import_ui2.Badge, { "data-check-status": check.status, children: t2(`status.${check.status}`) }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { children: checkTypeLabel(t2, check.type) })
      ]
    }
  );
}
function ChecklistBody({ plan, t: t2 }) {
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "watch-plan-checklist", "data-watch-plan-status": plan.status, children: [
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("h3", { className: "text-sm font-semibold", children: t2("title") }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("ul", { className: "mt-1", children: plan.checks.map((check, index) => /* @__PURE__ */ (0, import_jsx_runtime.jsx)(CheckRow, { check, current: index === plan.currentCheckIndex, t: t2 }, `${check.type}-${index}`)) }),
    plan.status === "running" && plan.nextCheckAt ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { className: "mt-1 text-xs text-muted-foreground", children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)("time", { dateTime: plan.nextCheckAt, children: t2("nextCheck", { date: formattedDate(plan.nextCheckAt) }) }) }) : null,
    plan.status === "paused" && plan.pausedReason ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { className: "mt-1 text-xs text-destructive", role: "alert", children: t2("pausedReason", { reason: plan.pausedReason }) }) : null,
    plan.headSha ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { className: "mt-1 text-xs text-muted-foreground", children: t2("restartedAt", { sha: plan.headSha.slice(0, 7) }) }) : null
  ] });
}
function WatchPlanChecklistOccupant(props) {
  const t2 = useT();
  const context = props.context;
  const issueId = context?.entityType === "issue" ? context.entityId ?? null : null;
  const query = useWatchPlan(issueId);
  const plan = query.data?.plan ?? null;
  if (!issueId || isNotFound(query.error)) return null;
  if (query.error) return /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { role: "alert", className: "text-xs text-destructive", children: t2("loadError") });
  if (!plan) return null;
  return /* @__PURE__ */ (0, import_jsx_runtime.jsx)(ChecklistBody, { plan, t: t2 });
}
function apply(ctx) {
  ctx.effect(
    () => ctx.slots.register({ name: TASK_DETAIL_VIEW_SLOT, id: name }, WatchPlanChecklistOccupant),
    "watch-plan-checklist: task detail checklist"
  );
}

    return module.exports;
  },
});
