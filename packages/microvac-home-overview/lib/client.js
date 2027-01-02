window.__ModuleLoader__.load({
  id: "@microvac/plugin-home-overview",
  factory: (require) => {
    require("@microvac/ui").requireVersion("^1.15.0", "@microvac/plugin-home-overview");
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

// src/SubjectHome.tsx
var import_ui3 = require("@microvac/ui");

// src/home-model.ts
var SUBJECT_STATES = ["waiting", "blocked", "running", "idle", "done"];
function statesOf({ total, done, inProgress, inReview, blocked }, waits, runs) {
  const moves = runs || inProgress + inReview > 0;
  if (waits) return moves ? ["waiting", "running"] : ["waiting"];
  if (moves) return ["running"];
  if (blocked > 0) return ["blocked"];
  return total > 0 && done === total ? ["done"] : ["idle"];
}
function withStates(subjects, waiting, runs) {
  return subjects.map((subject) => {
    const own = { waiting: waiting.filter(({ subjectId }) => subjectId === subject.id), runs: runs.filter(({ subjectId }) => subjectId === subject.id) };
    return { ...subject, ...own, states: statesOf(subject.progress, own.waiting.length > 0, own.runs.length > 0) };
  });
}
function sumProgress(subjects) {
  const sum = { total: 0, done: 0, inProgress: 0, inReview: 0, blocked: 0, doneSince: 0 };
  for (const { progress } of subjects) for (const key of Object.keys(sum)) sum[key] += progress[key];
  return sum;
}
function byUrgency(a, b) {
  const rank = ({ states }) => SUBJECT_STATES.indexOf(states[0]);
  return rank(a) - rank(b) || (b.latest?.at ?? "").localeCompare(a.latest?.at ?? "") || a.title.localeCompare(b.title);
}
function groupByGoal(subjects, goals) {
  const active = subjects.filter(({ state }) => state === "active").sort(byUrgency);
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

// src/SubjectStatus.tsx
var import_ui = require("@microvac/ui");

// src/messages.ts
var NAMESPACE = "home-overview";
var messages = {
  en: {
    home: {
      state: { waiting: "Needs you", blocked: "Blocked", running: "Moving", idle: "Idle", done: "Done" },
      tile: { waiting: "Decisions wait for you", blocked: "Blocked tasks", running: "Subjects that move", done: "Tasks done in the subjects" },
      agents: "Agents at work: {{count}}",
      working: "At work: {{agents}}",
      progress: "{{done}} of {{total}} done",
      doneSince: "+{{count}} in the period",
      noTask: "No task yet",
      since: { last_visit: "Since your last visit", "24h": "Last 24 hours", "7d": "Last 7 days" },
      nothing: "No result reported in this period.",
      noGoal: "Without a goal",
      noSubject: "No subject yet. Agents create one when they start a task.",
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
      state: { waiting: "T'attend", blocked: "Bloqu\xE9", running: "Avance", idle: "\xC0 l'arr\xEAt", done: "Termin\xE9" },
      tile: { waiting: "D\xE9cisions qui t'attendent", blocked: "T\xE2ches bloqu\xE9es", running: "Sujets qui avancent", done: "T\xE2ches termin\xE9es dans les sujets" },
      agents: "Agents au travail : {{count}}",
      working: "Au travail : {{agents}}",
      progress: "{{done}} sur {{total}} faites",
      doneSince: "+{{count}} sur la p\xE9riode",
      noTask: "Aucune t\xE2che pour l'instant",
      since: { last_visit: "Depuis ta derni\xE8re visite", "24h": "Derni\xE8res 24 heures", "7d": "7 derniers jours" },
      nothing: "Aucun r\xE9sultat signal\xE9 sur cette p\xE9riode.",
      noGoal: "Sans objectif",
      noSubject: "Aucun sujet pour l'instant. Les agents en cr\xE9ent un quand ils commencent une t\xE2che.",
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

// src/SubjectStatus.tsx
var import_jsx_runtime = require("react/jsx-runtime");
var TINTS = {
  amber: "border-(--decision-card-tint-amber-border) bg-(--decision-card-tint-amber-bg)",
  red: "border-(--decision-card-tint-red-border) bg-(--decision-card-tint-red-bg)",
  blue: "border-(--decision-card-tint-blue-border) bg-(--decision-card-tint-blue-bg)",
  green: "border-(--decision-card-tint-green-border) bg-(--decision-card-tint-green-bg)",
  neutral: "border-(--decision-card-tint-neutral-border) bg-(--decision-card-tint-neutral-bg)"
};
var TINT_OF = { waiting: "amber", blocked: "red", running: "blue", idle: "neutral", done: "green" };
var STATUS_OF = { blocked: "blocked", running: "in_progress", idle: "backlog", done: "done" };
function StateIcon({ state, size = "md" }) {
  return /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { "aria-hidden": "true", className: "inline-flex shrink-0", children: state === "waiting" ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)(import_ui.icons.Hand, { className: (0, import_ui.cn)("text-(--status-task-icon-todo)", size === "sm" ? "size-3.5" : size === "md" ? "size-4" : "size-5") }) : /* @__PURE__ */ (0, import_jsx_runtime.jsx)(import_ui.StatusIcon, { status: STATUS_OF[state], size }) });
}
function StateMark({ state }) {
  return /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: (0, import_ui.cn)("flex size-9 shrink-0 items-center justify-center rounded-md border", TINTS[TINT_OF[state]]), children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)(StateIcon, { state, size: "lg" }) });
}
function StateBadge({ state }) {
  const { t } = import_ui.i18n.useTranslation(NAMESPACE);
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { "data-subject-state": state, className: (0, import_ui.cn)("inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium text-foreground", TINTS[TINT_OF[state]]), children: [
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)(StateIcon, { state, size: "sm" }),
    t(`home.state.${state}`)
  ] });
}
function Tile({ state, value, label, hint, to }) {
  const content = /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(import_jsx_runtime.Fragment, { children: [
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { className: "flex items-center gap-2", children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)(StateIcon, { state, size: "lg" }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "text-2xl font-semibold tabular-nums text-foreground", children: value ?? "\u2014" })
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "text-xs font-medium text-foreground", children: label }),
    hint ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "truncate text-xs text-muted-foreground", children: hint }) : null
  ] });
  const className = (0, import_ui.cn)("flex min-w-0 flex-col gap-1 rounded-lg border p-3", TINTS[value ? TINT_OF[state] : "neutral"]);
  return to ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)(import_ui.Link, { to, "data-tile": state, className: (0, import_ui.cn)(className, "no-underline transition-opacity hover:opacity-80"), children: content }) : /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { "data-tile": state, className, children: content });
}
var SEGMENTS = [
  { key: "done", status: "done", color: "var(--status-task-done)" },
  { key: "inReview", status: "in_review", color: "var(--status-task-in_review)" },
  { key: "inProgress", status: "in_progress", color: "var(--status-task-in_progress)" },
  { key: "blocked", status: "blocked", color: "var(--status-task-blocked)" }
];
function ProgressBar({ progress, label }) {
  const { t } = import_ui.i18n.useTranslation(NAMESPACE);
  const { total, done } = progress;
  return /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
    "div",
    {
      role: "progressbar",
      "aria-label": label,
      "aria-valuemin": 0,
      "aria-valuemax": total,
      "aria-valuenow": done,
      "aria-valuetext": t("home.progress", { done, total }),
      className: "flex h-2 w-full overflow-hidden rounded-full bg-muted",
      children: SEGMENTS.map(({ key, color }) => progress[key] > 0 ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { "data-segment": key, style: { width: `${100 * progress[key] / total}%`, backgroundColor: color } }, key) : null)
    }
  );
}
function SubjectProgress({ progress, title }) {
  const { t } = import_ui.i18n.useTranslation(NAMESPACE);
  const { total, done, doneSince } = progress;
  if (total === 0) return /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { className: "text-xs text-muted-foreground", children: t("home.noTask") });
  const todo = SEGMENTS.reduce((rest, { key }) => rest - progress[key], total);
  const counts = [...SEGMENTS.filter(({ key }) => key !== "done").map(({ key, status }) => ({ status, count: progress[key] })), { status: "todo", count: todo }];
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "flex flex-col gap-1.5", children: [
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "flex items-baseline justify-between gap-2 text-xs text-muted-foreground", children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "font-medium tabular-nums text-foreground", children: t("home.progress", { done, total }) }),
      doneSince > 0 ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "tabular-nums", children: t("home.doneSince", { count: doneSince }) }) : null
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)(ProgressBar, { progress, label: title }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "flex flex-wrap gap-x-3 gap-y-1 text-xs tabular-nums text-muted-foreground", children: counts.map(({ status, count }) => count > 0 ? /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { className: "inline-flex items-center gap-1", children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)(import_ui.StatusIcon, { status, size: "sm", className: "motion-safe:animate-none" }),
      count
    ] }, status) : null) })
  ] });
}

// src/SubjectPicker.tsx
var import_ui2 = require("@microvac/ui");
var import_jsx_runtime2 = require("react/jsx-runtime");
import_ui2.i18n.register(NAMESPACE, messages);
var isNotFound = (error) => typeof error === "object" && error !== null && "status" in error && error.status === 404;
function SubjectPicker({ context }) {
  if (context?.entityType !== "issue" || !context.entityId || !context.companyId) return null;
  return /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(Picker, { companyId: context.companyId, taskId: context.entityId });
}
function Picker({ companyId, taskId }) {
  const { t } = import_ui2.i18n.useTranslation(NAMESPACE);
  const client = (0, import_ui2.useQueryClient)();
  const base = `/companies/${encodeURIComponent(companyId)}/home-overview`;
  const path = `${base}/tasks/${encodeURIComponent(taskId)}/subject`;
  const key = ["microvac", "subjects", companyId];
  const current = (0, import_ui2.useQuery)({ queryKey: [...key, "task", taskId], queryFn: () => import_ui2.api.get(path), retry: false });
  const all = (0, import_ui2.useQuery)({ queryKey: [...key, "list"], queryFn: () => import_ui2.api.get(`${base}/subjects`), retry: false });
  const choose = (0, import_ui2.useMutation)({
    mutationFn: (subjectId) => import_ui2.api.put(path, { subjectId }),
    onSuccess: () => client.invalidateQueries({ queryKey: key })
  });
  if (isNotFound(current.error)) return null;
  if (current.error || all.error) return /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("p", { role: "alert", className: "text-xs text-destructive", children: t("subject.loadError") });
  if (!current.data || !all.data) return null;
  const { subject, by } = current.data;
  const nameOf = ({ title, state }) => state === "set_aside" ? t("subject.setAside", { title }) : title;
  return /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { className: "flex flex-wrap items-center gap-2 text-sm", children: [
    /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("span", { className: "text-muted-foreground", children: t("subject.label") }),
    /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)(import_ui2.DropdownMenu, { children: [
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(import_ui2.DropdownMenuTrigger, { asChild: true, children: /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(import_ui2.Button, { variant: "outline", size: "sm", disabled: choose.isPending, children: subject ? nameOf(subject) : t(by ? "subject.none" : "subject.unset") }) }),
      /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)(import_ui2.DropdownMenuContent, { align: "start", children: [
        all.data.subjects.filter(({ state }) => state !== "closed").map((choice) => /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(import_ui2.DropdownMenuItem, { onSelect: () => choose.mutate(choice.id), children: nameOf(choice) }, choice.id)),
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(import_ui2.DropdownMenuItem, { onSelect: () => choose.mutate(null), children: t("subject.none") })
      ] })
    ] }),
    by === "agent" ? /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("span", { className: "text-xs text-muted-foreground", children: t("subject.byAgent") }) : null,
    choose.error ? /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("span", { role: "alert", className: "text-xs text-destructive", children: t("subject.saveError") }) : null
  ] });
}

// src/SubjectHome.tsx
var import_jsx_runtime3 = require("react/jsx-runtime");
var REFRESH_MS = 6e4;
var HEADING = "text-xs font-semibold uppercase tracking-wide text-muted-foreground";
var DECISION_KINDS = ["issue_thread_interaction", "decision", "approval", "budget_alert", "join_request"];
var PAGE = 100;
var baseOf = (companyId) => `/companies/${encodeURIComponent(companyId)}/home-overview`;
var keyOf = (companyId) => ["microvac", "subjects", companyId];
var taskOf = ({ subject, relatedIssue }) => subject.metadata?.issueId ?? relatedIssue?.id;
async function subjectsOf(companyId, tasks) {
  const taskIds = [...new Set(tasks.filter((id) => typeof id === "string"))];
  const subjects = {};
  for (let at = 0; at < taskIds.length; at += PAGE) {
    const page = await import_ui3.api.get(`${baseOf(companyId)}/task-subjects?taskIds=${taskIds.slice(at, at + PAGE).join(",")}`);
    Object.assign(subjects, page.subjects);
  }
  return (taskId) => subjects[taskId ?? ""]?.id ?? null;
}
async function loadRuns(companyId) {
  const live = await import_ui3.api.get(`/companies/${encodeURIComponent(companyId)}/live-runs`);
  const running = live.filter(({ status }) => status === "running");
  const subjectOf = await subjectsOf(companyId, running.map(({ issueId }) => issueId));
  return running.map(({ id, agentName, startedAt, issueId }) => ({ id, agentName, startedAt, subjectId: subjectOf(issueId) }));
}
async function loadWaiting(companyId) {
  const feeds = await Promise.all(["mine", "unassigned", "company"].map((view) => import_ui3.decisions.listAttention(companyId, { view, all: true })));
  const byId = new Map(feeds.flatMap(({ items }) => items).map((item) => [item.id, item]));
  const cards = import_ui3.decisions.foldObligations([...byId.values()]).cards.filter(({ sourceKind }) => DECISION_KINDS.includes(sourceKind));
  const subjectOf = await subjectsOf(companyId, cards.map(taskOf));
  return cards.map((item) => ({
    card: `${item.sourceKind}:${item.subject.id}`,
    title: item.subject.title ?? item.relatedIssue?.title ?? item.whyNow,
    subjectId: subjectOf(taskOf(item))
  }));
}
function SubjectHome({ companyId, companyPrefix, since, period, blockedTasks }) {
  const { t } = import_ui3.i18n.useTranslation(NAMESPACE);
  const key = keyOf(companyId);
  const live = { enabled: since !== void 0, retry: false, refetchInterval: REFRESH_MS };
  const view = (0, import_ui3.useQuery)({ ...live, queryKey: [...key, "overview", since], queryFn: () => import_ui3.api.get(`${baseOf(companyId)}/overview?since=${encodeURIComponent(since ?? "")}`) });
  const goals = (0, import_ui3.useQuery)({ ...live, queryKey: [...key, "goals"], queryFn: () => import_ui3.api.get(`/companies/${encodeURIComponent(companyId)}/goals`) });
  const waiting = (0, import_ui3.useQuery)({ ...live, queryKey: [...key, "waiting"], queryFn: () => loadWaiting(companyId) });
  const runs = (0, import_ui3.useQuery)({ ...live, queryKey: [...key, "runs"], queryFn: () => loadRuns(companyId) });
  if (isNotFound(view.error)) return /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("p", { className: "text-sm text-muted-foreground", children: t("home.off") });
  if (view.error || goals.error) return /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("p", { role: "alert", className: "text-sm text-destructive", children: t("home.loadError") });
  if (!view.data || !goals.data) return /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("p", { className: "text-sm text-muted-foreground", children: t("home.loading") });
  const { delivered, subjects, unsorted, automatic } = view.data;
  const titles = new Map(subjects.map(({ id, title }) => [id, title]));
  const lines = withStates(subjects, waiting.data ?? [], runs.data ?? []);
  const aside = lines.filter(({ state }) => state === "set_aside");
  const groups = groupByGoal(lines, goals.data);
  const agents = new Set((runs.data ?? []).map(({ agentName }) => agentName)).size;
  const lineOf = (subject) => /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(SubjectRow, { companyId, companyPrefix, subject }, subject.id);
  return /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("div", { className: "flex flex-col gap-6", "data-subject-home": companyId, children: [
    /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("div", { className: "grid grid-cols-2 gap-3 lg:grid-cols-4", children: [
      /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(Tile, { state: "waiting", value: waiting.data?.length, label: t("home.tile.waiting"), to: `/${companyPrefix}/decisions` }),
      /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(Tile, { state: "blocked", value: blockedTasks, label: t("home.tile.blocked"), to: `/${companyPrefix}/blocked` }),
      /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(Tile, { state: "running", value: lines.filter(({ states }) => states.includes("running")).length, label: t("home.tile.running"), hint: agents > 0 ? t("home.agents", { count: agents }) : null }),
      /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(Tile, { state: "done", value: sumProgress(lines).doneSince, label: t("home.tile.done"), hint: t(`home.since.${period}`) })
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("section", { className: "flex flex-col gap-2", children: [
      /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("h2", { className: HEADING, children: t(`home.since.${period}`) }),
      delivered.length === 0 ? /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("p", { className: "text-sm text-muted-foreground", children: t("home.nothing") }) : null,
      /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("ul", { className: "flex flex-col gap-2", children: delivered.map(({ taskId, subjectId, text, at }) => /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("li", { className: "flex items-start gap-2 text-sm", children: [
        /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("span", { className: "pt-0.5", children: /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(StateIcon, { state: "done" }) }),
        /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("span", { className: "min-w-0", children: [
          /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(import_ui3.Link, { to: `/${companyPrefix}/issues/${taskId}`, className: "text-foreground hover:underline", children: text }),
          /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("span", { className: "ml-2 text-xs text-muted-foreground", children: [titles.get(subjectId ?? ""), (0, import_ui3.relativeTime)(at)].filter(Boolean).join(" \xB7 ") })
        ] })
      ] }, taskId)) })
    ] }),
    waiting.error ? /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("p", { role: "alert", className: "text-sm text-destructive", children: t("home.waitingError") }) : null,
    subjects.length === 0 ? /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("p", { className: "text-sm text-muted-foreground", children: t("home.noSubject") }) : null,
    groups.map(({ goalId, title, subjects: members }) => /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(GoalSection, { title: title ?? t("home.noGoal"), subjects: members, children: members.map(lineOf) }, goalId ?? "none")),
    /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(TaskFold, { label: t("home.unsorted", { count: unsorted.length }), tasks: unsorted, companyPrefix }),
    aside.length > 0 ? /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("section", { className: "flex flex-col gap-2 opacity-60", "data-subjects-aside": "", children: [
      /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("h2", { className: HEADING, children: t("home.setAside") }),
      /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("p", { className: "text-xs text-muted-foreground", children: t("home.setAsideHint") }),
      /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("ul", { className: "divide-y divide-border rounded-lg border border-border", children: aside.map(lineOf) })
    ] }) : null,
    /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(TaskFold, { label: t("home.automatic", { count: automatic.length }), tasks: automatic, companyPrefix })
  ] });
}
function GoalSection({ title, subjects, children }) {
  const { t } = import_ui3.i18n.useTranslation(NAMESPACE);
  const progress = sumProgress(subjects);
  return /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("section", { className: "flex flex-col gap-2", children: [
    /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("div", { className: "flex flex-wrap items-center gap-x-4 gap-y-1", children: [
      /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("h2", { className: "flex min-w-0 flex-1 items-center gap-2 text-sm font-semibold text-foreground", children: [
        /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(import_ui3.icons.Target, { "aria-hidden": "true", className: "size-4 shrink-0 text-muted-foreground" }),
        title
      ] }),
      progress.total > 0 ? /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("div", { className: "flex w-full items-center gap-2 sm:w-64", children: [
        /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(ProgressBar, { progress, label: title }),
        /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("span", { className: "shrink-0 text-xs tabular-nums text-muted-foreground", children: t("home.progress", { done: progress.done, total: progress.total }) })
      ] }) : null
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("ul", { className: "divide-y divide-border rounded-lg border border-border", children })
  ] });
}
function SubjectRow({ companyId, companyPrefix, subject }) {
  const { t } = import_ui3.i18n.useTranslation(NAMESPACE);
  const client = (0, import_ui3.useQueryClient)();
  const change = (0, import_ui3.useMutation)({
    mutationFn: (state) => import_ui3.api.patch(`${baseOf(companyId)}/subjects/${subject.id}`, { state }),
    onSuccess: () => client.invalidateQueries({ queryKey: keyOf(companyId) })
  });
  const [first, ...others] = subject.waiting;
  const [run] = subject.runs;
  const other = subject.state === "active" ? "set_aside" : "active";
  return /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("li", { className: "p-3", "data-subject": subject.id, children: /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)(import_ui3.Collapsible, { children: [
    /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("div", { className: "flex items-start gap-3", children: [
      /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(StateMark, { state: subject.states[0] }),
      /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("div", { className: "flex min-w-0 flex-1 flex-col gap-3 sm:flex-row sm:gap-6", children: [
        /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("div", { className: "flex min-w-0 flex-1 flex-col gap-1.5", children: [
          /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("div", { className: "flex flex-wrap items-center gap-2", children: [
            /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)(import_ui3.CollapsibleTrigger, { className: "group flex items-center gap-1 text-left text-sm font-semibold text-foreground hover:underline", children: [
              subject.title,
              /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(import_ui3.icons.ChevronRight, { "aria-hidden": "true", className: "size-4 shrink-0 text-muted-foreground transition-transform group-data-[state=open]:rotate-90" })
            ] }),
            subject.states.map((state) => /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(StateBadge, { state }, state))
          ] }),
          first ? /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)(import_ui3.Link, { to: `/${companyPrefix}/decisions?card=${encodeURIComponent(first.card)}`, className: "text-sm text-foreground hover:underline", children: [
            first.title,
            " ",
            others.length > 0 ? /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("span", { className: "text-muted-foreground", children: t("home.more", { count: others.length }) }) : null
          ] }) : null,
          subject.latest ? /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("p", { className: "text-sm text-muted-foreground", children: `${subject.latest.text} \xB7 ${(0, import_ui3.relativeTime)(subject.latest.at)}` }) : null,
          run ? /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("p", { className: "flex items-center gap-1.5 text-xs text-muted-foreground", children: [
            /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(import_ui3.icons.Bot, { "aria-hidden": "true", className: "size-3.5 shrink-0 text-(--status-task-icon-in_progress)" }),
            [t("home.working", { agents: [...new Set(subject.runs.map(({ agentName }) => agentName))].join(", ") }), run.startedAt ? (0, import_ui3.relativeTime)(run.startedAt) : null].filter(Boolean).join(" \xB7 ")
          ] }) : null,
          change.error ? /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("p", { role: "alert", className: "text-xs text-destructive", children: t("home.saveError") }) : null
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("div", { className: "shrink-0 sm:w-48", children: /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(SubjectProgress, { progress: subject.progress, title: subject.title }) })
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)(import_ui3.DropdownMenu, { children: [
        /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(import_ui3.DropdownMenuTrigger, { asChild: true, children: /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(import_ui3.Button, { variant: "ghost", size: "sm", disabled: change.isPending, "aria-label": t("home.actions", { title: subject.title }), children: "\u2026" }) }),
        /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)(import_ui3.DropdownMenuContent, { align: "end", children: [
          /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(import_ui3.DropdownMenuItem, { onSelect: () => change.mutate(other), children: t(other === "active" ? "home.resume" : "home.putAside") }),
          /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(import_ui3.DropdownMenuItem, { onSelect: () => change.mutate("closed"), children: t("home.close") })
        ] })
      ] })
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(import_ui3.CollapsibleContent, { children: /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(SubjectTree, { companyId, companyPrefix, subjectId: subject.id }) })
  ] }) });
}
function SubjectTree({ companyId, companyPrefix, subjectId }) {
  const { t } = import_ui3.i18n.useTranslation(NAMESPACE);
  const tree = (0, import_ui3.useQuery)({ queryKey: [...keyOf(companyId), "tree", subjectId], queryFn: () => import_ui3.api.get(`${baseOf(companyId)}/subjects/${subjectId}/tasks`), retry: false });
  if (tree.error) return /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("p", { role: "alert", className: "pt-2 text-sm text-destructive", children: t("home.loadError") });
  if (!tree.data) return /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("p", { className: "pt-2 text-sm text-muted-foreground", children: t("home.loading") });
  return /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(TaskLines, { lines: treeLines(tree.data.tasks), companyPrefix });
}
function TaskFold({ label, tasks, companyPrefix }) {
  if (tasks.length === 0) return null;
  return /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)(import_ui3.Collapsible, { children: [
    /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(import_ui3.CollapsibleTrigger, { className: `${HEADING} hover:underline`, children: label }),
    /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(import_ui3.CollapsibleContent, { children: /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(TaskLines, { lines: tasks.map((task) => ({ task, depth: 0 })), companyPrefix }) })
  ] });
}
function TaskLines({ lines, companyPrefix }) {
  return /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("ul", { className: "flex flex-col gap-1 pt-2", children: lines.map(({ task, depth }) => /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("li", { className: "flex items-center gap-2 text-sm", style: { paddingInlineStart: `${depth}rem` }, children: [
    /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(import_ui3.StatusIcon, { status: task.status }),
    /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(import_ui3.Link, { to: `/${companyPrefix}/issues/${task.identifier ?? task.id}`, className: "min-w-0 truncate hover:underline", children: task.title })
  ] }, task.id)) });
}

// src/client.tsx
var import_jsx_runtime4 = require("react/jsx-runtime");
var name = "@microvac/plugin-home-overview";
var inject = ["pages", "slots"];
var TASK_DETAIL_VIEW_SLOT = "paperclip.taskDetailView";
function apply(ctx) {
  ctx.pages.provide("home", { id: name, component: () => /* @__PURE__ */ (0, import_jsx_runtime4.jsx)(import_ui4.upstream.HomePage, { SubjectsView: SubjectHome }) });
  ctx.pages.provide("home-all-companies", { id: name, component: () => /* @__PURE__ */ (0, import_jsx_runtime4.jsx)(import_ui4.upstream.AllCompaniesHomePage, { SubjectsView: SubjectHome }) });
  ctx.effect(() => ctx.slots.register({ name: TASK_DETAIL_VIEW_SLOT, id: name }, SubjectPicker), "home-overview: subject of a task");
}

    return module.exports;
  },
});
