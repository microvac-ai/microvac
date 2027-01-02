window.__ModuleLoader__.load({
  id: "@microvac/plugin-home-overview",
  factory: (require) => {
    require("@microvac/ui").requireVersion("^1.14.0", "@microvac/plugin-home-overview");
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

// src/SubjectHome.tsx
var import_ui2 = require("@microvac/ui");

// src/home-model.ts
function byUrgency(waiting) {
  const waits = (subject) => Number(waiting.some(({ subjectId }) => subjectId === subject.id));
  return (a, b) => waits(b) - waits(a) || (b.latest?.at ?? "").localeCompare(a.latest?.at ?? "") || a.title.localeCompare(b.title);
}
function groupByGoal(subjects, goals, waiting) {
  const active = subjects.filter(({ state }) => state === "active").sort(byUrgency(waiting));
  const known = new Set(goals.map(({ id }) => id));
  const groups = [...goals].sort((a, b) => a.title.localeCompare(b.title)).map(({ id, title }) => ({ goalId: id, title, subjects: active.filter(({ goalId }) => goalId === id) }));
  groups.push({ goalId: null, title: null, subjects: active.filter(({ goalId }) => !goalId || !known.has(goalId)) });
  return groups.filter((group) => group.subjects.length > 0);
}
function treeLines(tasks) {
  const ids = new Set(tasks.map(({ id }) => id));
  const lines = [];
  const add = (parentId, depth) => {
    for (const task of tasks) {
      const parent = task.parentId && ids.has(task.parentId) ? task.parentId : null;
      if (parent !== parentId) continue;
      lines.push({ task, depth });
      add(task.id, depth + 1);
    }
  };
  add(null, 0);
  return lines;
}

// src/SubjectPicker.tsx
var import_ui = require("@microvac/ui");

// src/messages.ts
var NAMESPACE = "home-overview";
var messages = {
  en: {
    home: {
      decisions: "Decisions that wait for you: {{count}}",
      since: { last_visit: "Since your last visit", "24h": "Last 24 hours", "7d": "Last 7 days" },
      nothing: "No result reported in this period.",
      noGoal: "Without a goal",
      noSubject: "No subject yet. Agents create one when they start a task.",
      noResult: "No result yet",
      open: "Open tasks: {{count}}",
      waiting: "Waiting for you: {{title}}",
      more: "and {{count}} more",
      unsorted: "Tasks without a subject ({{count}})",
      setAside: "Set aside",
      setAsideHint: "Agents continue to work on these subjects.",
      automatic: "Routines and automatic recoveries ({{count}})",
      actions: "Actions for {{title}}",
      putAside: "Set aside",
      resume: "Put back",
      close: "Close",
      off: "Subjects are off for this company.",
      loading: "Loading\u2026",
      loadError: "Unable to load the subjects",
      waitingError: "Unable to load what waits for you",
      saveError: "Unable to change the subject"
    },
    subject: {
      label: "Subject",
      none: "No subject",
      unset: "To choose",
      byAgent: "Chosen by an agent",
      setAside: "{{title}} (set aside)",
      loadError: "Unable to load the subject",
      saveError: "Unable to change the subject"
    }
  },
  fr: {
    home: {
      decisions: "D\xE9cisions qui t'attendent : {{count}}",
      since: { last_visit: "Depuis ta derni\xE8re visite", "24h": "Derni\xE8res 24 heures", "7d": "7 derniers jours" },
      nothing: "Aucun r\xE9sultat signal\xE9 sur cette p\xE9riode.",
      noGoal: "Sans objectif",
      noSubject: "Aucun sujet pour l'instant. Les agents en cr\xE9ent un quand ils commencent une t\xE2che.",
      noResult: "Pas encore de r\xE9sultat",
      open: "T\xE2ches ouvertes : {{count}}",
      waiting: "T'attend : {{title}}",
      more: "et {{count}} de plus",
      unsorted: "T\xE2ches sans sujet ({{count}})",
      setAside: "Mis de c\xF4t\xE9",
      setAsideHint: "Les agents continuent de travailler sur ces sujets.",
      automatic: "Routines et reprises automatiques ({{count}})",
      actions: "Actions pour {{title}}",
      putAside: "Mettre de c\xF4t\xE9",
      resume: "Reprendre",
      close: "Fermer",
      off: "Les sujets sont d\xE9sactiv\xE9s pour cette entreprise.",
      loading: "Chargement\u2026",
      loadError: "Impossible de charger les sujets",
      waitingError: "Impossible de charger ce qui t'attend",
      saveError: "Impossible de changer le sujet"
    },
    subject: {
      label: "Sujet",
      none: "Aucun sujet",
      unset: "\xC0 choisir",
      byAgent: "Choisi par un agent",
      setAside: "{{title}} (mis de c\xF4t\xE9)",
      loadError: "Impossible de charger le sujet",
      saveError: "Impossible de changer le sujet"
    }
  }
};

// src/SubjectPicker.tsx
var import_jsx_runtime = require("react/jsx-runtime");
import_ui.i18n.register(NAMESPACE, messages);
var isNotFound = (error) => typeof error === "object" && error !== null && "status" in error && error.status === 404;
function SubjectPicker({ context }) {
  if (context?.entityType !== "issue" || !context.entityId || !context.companyId) return null;
  return /* @__PURE__ */ (0, import_jsx_runtime.jsx)(Picker, { companyId: context.companyId, taskId: context.entityId });
}
function Picker({ companyId, taskId }) {
  const { t } = import_ui.i18n.useTranslation(NAMESPACE);
  const client = (0, import_ui.useQueryClient)();
  const base = `/companies/${encodeURIComponent(companyId)}/home-overview`;
  const path = `${base}/tasks/${encodeURIComponent(taskId)}/subject`;
  const key = ["microvac", "subjects", companyId];
  const current = (0, import_ui.useQuery)({ queryKey: [...key, "task", taskId], queryFn: () => import_ui.api.get(path), retry: false });
  const all = (0, import_ui.useQuery)({ queryKey: [...key, "list"], queryFn: () => import_ui.api.get(`${base}/subjects`), retry: false });
  const choose = (0, import_ui.useMutation)({
    mutationFn: (subjectId) => import_ui.api.put(path, { subjectId }),
    onSuccess: () => client.invalidateQueries({ queryKey: key })
  });
  if (isNotFound(current.error)) return null;
  if (current.error || all.error) return /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { role: "alert", className: "text-xs text-destructive", children: t("subject.loadError") });
  if (!current.data || !all.data) return null;
  const { subject, by } = current.data;
  const nameOf = ({ title, state }) => state === "set_aside" ? t("subject.setAside", { title }) : title;
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "flex flex-wrap items-center gap-2 text-sm", children: [
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "text-muted-foreground", children: t("subject.label") }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(import_ui.DropdownMenu, { children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)(import_ui.DropdownMenuTrigger, { asChild: true, children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)(import_ui.Button, { variant: "outline", size: "sm", disabled: choose.isPending, children: subject ? nameOf(subject) : t(by ? "subject.none" : "subject.unset") }) }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(import_ui.DropdownMenuContent, { align: "start", children: [
        all.data.subjects.filter(({ state }) => state !== "closed").map((choice) => /* @__PURE__ */ (0, import_jsx_runtime.jsx)(import_ui.DropdownMenuItem, { onSelect: () => choose.mutate(choice.id), children: nameOf(choice) }, choice.id)),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)(import_ui.DropdownMenuItem, { onSelect: () => choose.mutate(null), children: t("subject.none") })
      ] })
    ] }),
    by === "agent" ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "text-xs text-muted-foreground", children: t("subject.byAgent") }) : null,
    choose.error ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { role: "alert", className: "text-xs text-destructive", children: t("subject.saveError") }) : null
  ] });
}

// src/SubjectHome.tsx
var import_jsx_runtime2 = require("react/jsx-runtime");
var REFRESH_MS = 6e4;
var HEADING = "text-xs font-semibold uppercase tracking-wide text-muted-foreground";
var DECISION_KINDS = ["issue_thread_interaction", "decision", "approval", "budget_alert", "join_request"];
var PAGE = 100;
var baseOf = (companyId) => `/companies/${encodeURIComponent(companyId)}/home-overview`;
var keyOf = (companyId) => ["microvac", "subjects", companyId];
var taskOf = ({ subject, relatedIssue }) => subject.metadata?.issueId ?? relatedIssue?.id;
async function loadWaiting(companyId) {
  const feeds = await Promise.all(["mine", "unassigned", "company"].map((view) => import_ui2.decisions.listAttention(companyId, { view, all: true })));
  const byId = new Map(feeds.flatMap(({ items }) => items).map((item) => [item.id, item]));
  const cards = import_ui2.decisions.foldObligations([...byId.values()]).cards.filter(({ sourceKind }) => DECISION_KINDS.includes(sourceKind));
  const taskIds = [...new Set(cards.map(taskOf).filter((id) => id !== void 0))];
  const subjects = {};
  for (let at = 0; at < taskIds.length; at += PAGE) {
    const page = await import_ui2.api.get(`${baseOf(companyId)}/task-subjects?taskIds=${taskIds.slice(at, at + PAGE).join(",")}`);
    Object.assign(subjects, page.subjects);
  }
  return cards.map((item) => ({
    card: `${item.sourceKind}:${item.subject.id}`,
    title: item.subject.title ?? item.relatedIssue?.title ?? item.whyNow,
    subjectId: subjects[taskOf(item) ?? ""]?.id ?? null
  }));
}
function SubjectHome({ companyId, companyPrefix, since, period }) {
  const { t } = import_ui2.i18n.useTranslation(NAMESPACE);
  const key = keyOf(companyId);
  const live = { enabled: since !== void 0, retry: false, refetchInterval: REFRESH_MS };
  const view = (0, import_ui2.useQuery)({ ...live, queryKey: [...key, "overview", since], queryFn: () => import_ui2.api.get(`${baseOf(companyId)}/overview?since=${encodeURIComponent(since ?? "")}`) });
  const goals = (0, import_ui2.useQuery)({ ...live, queryKey: [...key, "goals"], queryFn: () => import_ui2.api.get(`/companies/${encodeURIComponent(companyId)}/goals`) });
  const waiting = (0, import_ui2.useQuery)({ ...live, queryKey: [...key, "waiting"], queryFn: () => loadWaiting(companyId) });
  if (isNotFound(view.error)) return /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("p", { className: "text-sm text-muted-foreground", children: t("home.off") });
  if (view.error || goals.error) return /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("p", { role: "alert", className: "text-sm text-destructive", children: t("home.loadError") });
  if (!view.data || !goals.data) return /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("p", { className: "text-sm text-muted-foreground", children: t("home.loading") });
  const { delivered, subjects, unsorted, automatic } = view.data;
  const titles = new Map(subjects.map(({ id, title }) => [id, title]));
  const cards = waiting.data ?? [];
  const aside = subjects.filter(({ state }) => state === "set_aside");
  const groups = groupByGoal(subjects, goals.data, cards);
  const lineOf = (subject) => /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(SubjectRow, { companyId, companyPrefix, subject, waiting: cards.filter(({ subjectId }) => subjectId === subject.id) }, subject.id);
  return /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { className: "flex flex-col gap-6", "data-subject-home": companyId, children: [
    waiting.data ? /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(import_ui2.Link, { to: `/${companyPrefix}/decisions`, className: "text-sm font-medium text-foreground hover:underline", children: t("home.decisions", { count: cards.length }) }) : null,
    /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("section", { className: "flex flex-col gap-2", children: [
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("h2", { className: HEADING, children: t(`home.since.${period}`) }),
      delivered.length === 0 ? /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("p", { className: "text-sm text-muted-foreground", children: t("home.nothing") }) : null,
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("ul", { className: "flex flex-col gap-2", children: delivered.map(({ taskId, subjectId, text, at }) => /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("li", { className: "text-sm", children: [
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(import_ui2.Link, { to: `/${companyPrefix}/issues/${taskId}`, className: "text-foreground hover:underline", children: text }),
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("span", { className: "ml-2 text-xs text-muted-foreground", children: [titles.get(subjectId ?? ""), (0, import_ui2.relativeTime)(at)].filter(Boolean).join(" \xB7 ") })
      ] }, taskId)) })
    ] }),
    waiting.error ? /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("p", { role: "alert", className: "text-sm text-destructive", children: t("home.waitingError") }) : null,
    subjects.length === 0 ? /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("p", { className: "text-sm text-muted-foreground", children: t("home.noSubject") }) : null,
    groups.map(({ goalId, title, subjects: lines }) => /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("section", { className: "flex flex-col gap-2", children: [
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("h2", { className: HEADING, children: title ?? t("home.noGoal") }),
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("ul", { className: "divide-y divide-border rounded-lg border border-border", children: lines.map(lineOf) })
    ] }, goalId ?? "none")),
    /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(TaskFold, { label: t("home.unsorted", { count: unsorted.length }), tasks: unsorted, companyPrefix }),
    aside.length > 0 ? /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("section", { className: "flex flex-col gap-2 opacity-60", "data-subjects-aside": "", children: [
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("h2", { className: HEADING, children: t("home.setAside") }),
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("p", { className: "text-xs text-muted-foreground", children: t("home.setAsideHint") }),
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("ul", { className: "divide-y divide-border rounded-lg border border-border", children: aside.map(lineOf) })
    ] }) : null,
    /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(TaskFold, { label: t("home.automatic", { count: automatic.length }), tasks: automatic, companyPrefix })
  ] });
}
function SubjectRow({ companyId, companyPrefix, subject, waiting }) {
  const { t } = import_ui2.i18n.useTranslation(NAMESPACE);
  const client = (0, import_ui2.useQueryClient)();
  const change = (0, import_ui2.useMutation)({
    mutationFn: (state) => import_ui2.api.patch(`${baseOf(companyId)}/subjects/${subject.id}`, { state }),
    onSuccess: () => client.invalidateQueries({ queryKey: keyOf(companyId) })
  });
  const [first, ...others] = waiting;
  const other = subject.state === "active" ? "set_aside" : "active";
  return /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("li", { className: "p-3", "data-subject": subject.id, children: /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)(import_ui2.Collapsible, { children: [
    /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { className: "flex items-start gap-2", children: [
      /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { className: "flex min-w-0 flex-1 flex-col gap-1", children: [
        /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)(import_ui2.CollapsibleTrigger, { className: "flex flex-wrap items-baseline gap-x-2 text-left text-sm font-medium text-foreground hover:underline", children: [
          subject.title,
          /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("span", { className: "text-xs font-normal text-muted-foreground", children: t("home.open", { count: subject.openTasks }) })
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("p", { className: "text-sm text-muted-foreground", children: subject.latest ? `${subject.latest.text} \xB7 ${(0, import_ui2.relativeTime)(subject.latest.at)}` : t("home.noResult") }),
        first ? /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)(import_ui2.Link, { to: `/${companyPrefix}/decisions?card=${encodeURIComponent(first.card)}`, className: "text-sm font-medium text-foreground underline", children: [
          t("home.waiting", { title: first.title }),
          " ",
          others.length > 0 ? t("home.more", { count: others.length }) : null
        ] }) : null,
        change.error ? /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("p", { role: "alert", className: "text-xs text-destructive", children: t("home.saveError") }) : null
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)(import_ui2.DropdownMenu, { children: [
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(import_ui2.DropdownMenuTrigger, { asChild: true, children: /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(import_ui2.Button, { variant: "ghost", size: "sm", disabled: change.isPending, "aria-label": t("home.actions", { title: subject.title }), children: "\u2026" }) }),
        /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)(import_ui2.DropdownMenuContent, { align: "end", children: [
          /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(import_ui2.DropdownMenuItem, { onSelect: () => change.mutate(other), children: t(other === "active" ? "home.resume" : "home.putAside") }),
          /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(import_ui2.DropdownMenuItem, { onSelect: () => change.mutate("closed"), children: t("home.close") })
        ] })
      ] })
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(import_ui2.CollapsibleContent, { children: /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(SubjectTree, { companyId, companyPrefix, subjectId: subject.id }) })
  ] }) });
}
function SubjectTree({ companyId, companyPrefix, subjectId }) {
  const { t } = import_ui2.i18n.useTranslation(NAMESPACE);
  const tree = (0, import_ui2.useQuery)({ queryKey: [...keyOf(companyId), "tree", subjectId], queryFn: () => import_ui2.api.get(`${baseOf(companyId)}/subjects/${subjectId}/tasks`), retry: false });
  if (tree.error) return /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("p", { role: "alert", className: "pt-2 text-sm text-destructive", children: t("home.loadError") });
  if (!tree.data) return /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("p", { className: "pt-2 text-sm text-muted-foreground", children: t("home.loading") });
  return /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(TaskLines, { lines: treeLines(tree.data.tasks), companyPrefix });
}
function TaskFold({ label, tasks, companyPrefix }) {
  if (tasks.length === 0) return null;
  return /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)(import_ui2.Collapsible, { children: [
    /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(import_ui2.CollapsibleTrigger, { className: `${HEADING} hover:underline`, children: label }),
    /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(import_ui2.CollapsibleContent, { children: /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(TaskLines, { lines: tasks.map((task) => ({ task, depth: 0 })), companyPrefix }) })
  ] });
}
function TaskLines({ lines, companyPrefix }) {
  return /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("ul", { className: "flex flex-col gap-1 pt-2", children: lines.map(({ task, depth }) => /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("li", { className: "flex items-center gap-2 text-sm", style: { paddingInlineStart: `${depth}rem` }, children: [
    /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(import_ui2.StatusIcon, { status: task.status }),
    /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(import_ui2.Link, { to: `/${companyPrefix}/issues/${task.identifier ?? task.id}`, className: "min-w-0 truncate hover:underline", children: task.title })
  ] }, task.id)) });
}

// src/client.tsx
var import_jsx_runtime3 = require("react/jsx-runtime");
var name = "@microvac/plugin-home-overview";
var inject = ["pages", "slots"];
var TASK_DETAIL_VIEW_SLOT = "paperclip.taskDetailView";
function apply(ctx) {
  ctx.pages.provide("home", { id: name, component: () => /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(import_ui3.upstream.HomePage, { SubjectsView: SubjectHome }) });
  ctx.pages.provide("home-all-companies", { id: name, component: () => /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(import_ui3.upstream.AllCompaniesHomePage, { SubjectsView: SubjectHome }) });
  ctx.effect(() => ctx.slots.register({ name: TASK_DETAIL_VIEW_SLOT, id: name }, SubjectPicker), "home-overview: subject of a task");
}

    return module.exports;
  },
});
