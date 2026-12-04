window.__ModuleLoader__.load({
  id: "@microvac/plugin-wayfinder",
  factory: (require) => {
    require("@microvac/ui").requireVersion("^1.4.0", "@microvac/plugin-wayfinder");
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
  MAP_MODE: () => MAP_MODE,
  MapOccupant: () => MapOccupant,
  TASK_MODE_TAB_SLOT: () => TASK_MODE_TAB_SLOT,
  apply: () => apply,
  inject: () => inject,
  name: () => name
});
module.exports = __toCommonJS(client_exports);

// src/map.tsx
var import_ui = require("@microvac/ui");

// src/map-model.ts
var MAP_GROUPS = [
  { mode: "wayfinder.grilling", label: "Grilling" },
  { mode: "wayfinder.research", label: "Research" },
  { mode: "planning", label: "Plan" },
  { mode: "wayfinder.delivery", label: "Delivery" }
];
var OTHER = { mode: "other", label: "Other" };
var FINISHED = /* @__PURE__ */ new Set(["done", "cancelled"]);
function toTask(child) {
  return {
    id: child.id,
    ref: child.identifier ?? child.id,
    title: child.title,
    status: child.status,
    finished: FINISHED.has(child.status)
  };
}
function openQuestions(children, interactionsByIssue) {
  const questions = [];
  for (const child of children) {
    if (child.workMode !== "wayfinder.grilling" || FINISHED.has(child.status)) continue;
    for (const interaction of interactionsByIssue.get(child.id) ?? []) {
      if (interaction.kind !== "ask_user_questions" || interaction.status !== "pending") continue;
      const prompts = (interaction.payload?.questions ?? []).map((question) => question.prompt);
      questions.push({
        interactionId: interaction.id,
        task: toTask(child),
        title: interaction.payload?.title?.trim() || child.title,
        prompts
      });
    }
  }
  return questions;
}
function grillingChildren(children) {
  return children.filter((child) => child.workMode === "wayfinder.grilling" && !FINISHED.has(child.status));
}
function buildMap(children, interactionsByIssue, planDocuments) {
  const groups = /* @__PURE__ */ new Map();
  for (const { mode, label } of [...MAP_GROUPS, OTHER]) groups.set(mode, { mode, label, tasks: [] });
  for (const child of children) {
    const mode = child.workMode && groups.has(child.workMode) ? child.workMode : OTHER.mode;
    groups.get(mode).tasks.push(toTask(child));
  }
  const plansByIssue = new Map(planDocuments.filter((entry) => entry.document).map((entry) => [entry.issueId, entry.document]));
  const plans = [];
  for (const child of children) {
    const document = plansByIssue.get(child.id);
    if (document || child.workMode === "planning") {
      plans.push({ task: toTask(child), documentTitle: document ? document.title ?? "Plan" : null });
    }
  }
  const counted = children.filter((child) => child.status !== "cancelled");
  return {
    groups: [...groups.values()].filter((group) => group.tasks.length > 0),
    questions: openQuestions(children, interactionsByIssue),
    plans,
    progress: { done: counted.filter((child) => child.status === "done").length, total: counted.length }
  };
}

// src/map.tsx
var import_jsx_runtime = require("react/jsx-runtime");
var DOCUMENT_BATCH_MAX = 200;
async function loadMap(context) {
  const company = encodeURIComponent(context.companyId);
  const children = await import_ui.api.get(`/companies/${company}/issues?parentId=${encodeURIComponent(context.issueId)}`);
  const ids = children.map((child) => child.id).slice(0, DOCUMENT_BATCH_MAX);
  const [plans, interactions] = await Promise.all([
    ids.length ? import_ui.api.get(`/companies/${company}/issue-documents?key=plan&includeBody=false&issueIds=${ids.join(",")}`).then((batch) => batch.items) : Promise.resolve([]),
    Promise.all(
      grillingChildren(children).map(async (child) => [
        child.id,
        await import_ui.api.get(`/issues/${encodeURIComponent(child.id)}/interactions`)
      ])
    )
  ]);
  return buildMap(children, new Map(interactions), plans);
}
function TaskLink({ task, context }) {
  const open = (event) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
    event.preventDefault();
    context.openTask(task.ref);
  };
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("a", { href: context.taskHref(task.ref), onClick: open, className: "min-w-0 break-words hover:underline", children: [
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "mr-1.5 font-mono text-xs text-muted-foreground", children: task.ref }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: (0, import_ui.cn)(task.finished && "text-muted-foreground line-through"), children: task.title })
  ] });
}
function Section({ title, aside, children }) {
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("section", { className: "space-y-2", children: [
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "flex items-center justify-between gap-2", children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("h3", { className: "text-sm font-semibold", children: title }),
      aside
    ] }),
    children
  ] });
}
function MapView({ map, context }) {
  const { done, total } = map.progress;
  const percent = total ? Math.round(done / total * 100) : 0;
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "space-y-6", "data-testid": "wayfinder-map", children: [
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)(Section, { title: "Progress", aside: /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { className: "text-xs text-muted-foreground", children: [
      done,
      " / ",
      total,
      " done"
    ] }), children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
      "div",
      {
        className: "h-2 w-full overflow-hidden rounded-full bg-muted",
        role: "progressbar",
        "aria-valuemin": 0,
        "aria-valuemax": total,
        "aria-valuenow": done,
        "aria-label": "Children done",
        children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "h-full rounded-full bg-primary", style: { width: `${percent}%` } })
      }
    ) }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)(Section, { title: "Open questions", aside: /* @__PURE__ */ (0, import_jsx_runtime.jsx)(import_ui.Badge, { variant: "outline", children: map.questions.length }), children: map.questions.length === 0 ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { className: "text-sm text-muted-foreground", children: "No question waiting for an answer." }) : /* @__PURE__ */ (0, import_jsx_runtime.jsx)("ul", { className: "space-y-2", children: map.questions.map((question) => /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("li", { className: "rounded-md border border-border p-3 text-sm", children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "font-medium", children: question.title }),
      question.prompts.length > 0 ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("ul", { className: "mt-1 list-disc space-y-0.5 pl-5 text-muted-foreground", children: question.prompts.map((prompt, index) => /* @__PURE__ */ (0, import_jsx_runtime.jsx)("li", { children: prompt }, index)) }) : null,
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "mt-2 text-xs", children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)(TaskLink, { task: question.task, context }) })
    ] }, question.interactionId)) }) }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)(Section, { title: "Plan", children: map.plans.length === 0 ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { className: "text-sm text-muted-foreground", children: "No plan yet." }) : /* @__PURE__ */ (0, import_jsx_runtime.jsx)("ul", { className: "space-y-1 text-sm", children: map.plans.map((plan) => /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("li", { className: "flex flex-wrap items-center gap-2", children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)(TaskLink, { task: plan.task, context }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)(import_ui.Badge, { variant: "outline", children: plan.documentTitle ?? "No plan document" })
    ] }, plan.task.id)) }) }),
    map.groups.length === 0 ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { className: "text-sm text-muted-foreground", children: "No sub-task yet: the Wayfinder task creates them as it maps the initiative." }) : map.groups.map((group) => /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
      Section,
      {
        title: group.label,
        aside: /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { className: "text-xs text-muted-foreground", children: [
          group.tasks.filter((task) => task.status === "done").length,
          " / ",
          group.tasks.length
        ] }),
        children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)("ul", { className: "divide-y divide-border rounded-md border border-border text-sm", children: group.tasks.map((task) => /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("li", { className: "flex items-center justify-between gap-3 px-3 py-2", children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)(TaskLink, { task, context }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)(import_ui.Badge, { variant: "secondary", className: "shrink-0", children: task.status.replace(/_/g, " ") })
        ] }, task.id)) })
      },
      group.mode
    ))
  ] });
}
function MapTab({ context }) {
  const query = (0, import_ui.useQuery)({
    queryKey: ["microvac", "wayfinder", "map", context.issueId],
    queryFn: () => loadMap(context)
  });
  if (query.isPending) return /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { className: "text-sm text-muted-foreground", children: "Loading the map\u2026" });
  if (query.error || !query.data) {
    return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("p", { className: "text-sm text-destructive", role: "alert", children: [
      "Could not load the map: ",
      query.error instanceof Error ? query.error.message : "unknown error",
      "."
    ] });
  }
  return /* @__PURE__ */ (0, import_jsx_runtime.jsx)(MapView, { map: query.data, context });
}

// src/client.tsx
var import_jsx_runtime2 = require("react/jsx-runtime");
var name = "@microvac/plugin-wayfinder";
var inject = ["slots"];
var TASK_MODE_TAB_SLOT = "microvac.task-mode-tab";
var MAP_MODE = "wayfinder.map";
function MapOccupant(props) {
  const context = props.context;
  if (context?.workMode !== MAP_MODE || !context.companyId || !context.issueId) return null;
  return /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(MapTab, { context });
}
function apply(ctx) {
  ctx.effect(() => ctx.slots.register({ name: TASK_MODE_TAB_SLOT, id: name }, MapOccupant), "wayfinder: Map tab");
}

    return module.exports;
  },
});
