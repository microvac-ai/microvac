window.__ModuleLoader__.load({
  id: "@microvac/plugin-decisions-native",
  factory: (require) => {
    require("@microvac/ui").requireVersion("^1.6.0", "@microvac/plugin-decisions-native");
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
  AnswerFirstInteractionCard: () => AnswerFirstInteractionCard,
  apply: () => apply,
  inject: () => inject,
  name: () => name
});
module.exports = __toCommonJS(client_exports);
var import_react5 = require("react");
var import_ui6 = require("@microvac/ui");

// src/fold.ts
var import_react = require("react");

// src/i18n.ts
var import_ui = require("@microvac/ui");

// src/messages.ts
var NAMESPACE = "microvac-decisions-native";
var en = {
  page: {
    selectCompany: "Select a company to see its decisions.",
    title: "Decisions",
    left: "{{count}} left",
    groupBy: "Group by",
    oldestFirst: "Oldest first",
    newestFirst: "Newest first",
    history: "Decision history",
    shortcuts: "Keyboard shortcuts",
    close: "Close",
    loadError: "Decisions could not load: {{error}}",
    partialError: "Decisions could not load for: {{companies}}. The list is incomplete.",
    retry: "Retry",
    loading: "Loading decisions\u2026",
    emptyTitle: "No decisions left",
    emptyBody: "Agents will ask here when they need you.",
    snoozed: "Snoozed {{count}}"
  },
  toast: {
    alreadyAnswered: "This decision was already answered",
    snoozeFailed: "Snooze failed",
    wakeFailed: "Wake up failed"
  },
  card: {
    forYou: "For you",
    anyone: "Anyone",
    snoozedUntil: "snoozed until {{date}}",
    wake: "Wake up",
    moreActions: "More actions",
    snooze: "Snooze",
    showContext: "Show context",
    hideContext: "Hide context",
    openIssue: "Open issue"
  },
  fold: { more: "Show more", less: "Show less" },
  grouping: { subject: "Subject", noSubject: "No subject", subjectError: "Unable to load the subjects", project: "Project", type: "Type", agent: "Agent", category: "Category", effort: "Response effort", none: "None", noProject: "No project", noAgent: "No agent" },
  effort: { quick: "Quick", medium: "Medium", deep: "Deep", unknown: "Not estimated", filter: "Filter by response effort", badge: "Response effort: {{level}}", estimated: "Estimated from the request type" },
  category: { question: "Questions", review: "Reviews and approvals", other: "Other", filter: "Filter by category", all: "All categories", empty: "No decisions match these filters." },
  type: {
    question: "Question",
    confirmation: "Confirmation",
    verdicts: "Verdicts",
    suggestedTasks: "Suggested tasks",
    connection: "Connection",
    card: "Card",
    planReview: "Plan review",
    choice: "Choice",
    hire: "Hire",
    budget: "Budget",
    approval: "Approval",
    joinRequest: "Join request",
    decision: "Decision"
  },
  snooze: { "3h": "3 hours", tomorrow: "Tomorrow 9:00", monday: "Monday 9:00", week: "One week" },
  shortcut: {
    option: "Pick an option",
    send: "Send the answer",
    next: "Next card",
    previous: "Previous card",
    snooze: "Snooze the card",
    help: "Show or hide this help"
  }
};
var fr = {
  page: {
    selectCompany: "Choisissez une entreprise pour voir ses d\xE9cisions.",
    title: "D\xE9cisions",
    left: "{{count}} restantes",
    groupBy: "Grouper par",
    oldestFirst: "Plus anciennes d'abord",
    newestFirst: "Plus r\xE9centes d'abord",
    history: "Historique des d\xE9cisions",
    shortcuts: "Raccourcis clavier",
    close: "Fermer",
    loadError: "Les d\xE9cisions n'ont pas pu \xEAtre charg\xE9es : {{error}}",
    partialError: "Les d\xE9cisions n'ont pas pu \xEAtre charg\xE9es pour : {{companies}}. La liste est incompl\xE8te.",
    retry: "R\xE9essayer",
    loading: "Chargement des d\xE9cisions\u2026",
    emptyTitle: "Plus aucune d\xE9cision",
    emptyBody: "Les agents demanderont ici quand ils auront besoin de vous.",
    snoozed: "En pause {{count}}"
  },
  toast: {
    alreadyAnswered: "Cette d\xE9cision a d\xE9j\xE0 re\xE7u une r\xE9ponse",
    snoozeFailed: "La mise en pause a \xE9chou\xE9",
    wakeFailed: "Le r\xE9veil a \xE9chou\xE9"
  },
  card: {
    forYou: "Pour vous",
    anyone: "Tout le monde",
    snoozedUntil: "en pause jusqu'au {{date}}",
    wake: "R\xE9veiller",
    moreActions: "Plus d'actions",
    snooze: "Mettre en pause",
    showContext: "Afficher le contexte",
    hideContext: "Masquer le contexte",
    openIssue: "Ouvrir la t\xE2che"
  },
  fold: { more: "Afficher plus", less: "Afficher moins" },
  grouping: { subject: "Sujet", noSubject: "Sans sujet", subjectError: "Impossible de charger les sujets", project: "Projet", type: "Type", agent: "Agent", category: "Cat\xE9gorie", effort: "Effort de r\xE9ponse", none: "Aucun", noProject: "Sans projet", noAgent: "Sans agent" },
  effort: { quick: "Rapide", medium: "Moyen", deep: "Approfondi", unknown: "Non \xE9valu\xE9", filter: "Filtrer par effort de r\xE9ponse", badge: "Effort de r\xE9ponse : {{level}}", estimated: "Estim\xE9 d'apr\xE8s le type de demande" },
  category: { question: "Questions", review: "Revues et approbations", other: "Autre", filter: "Filtrer par cat\xE9gorie", all: "Toutes les cat\xE9gories", empty: "Aucune d\xE9cision ne correspond \xE0 ces filtres." },
  type: {
    question: "Question",
    confirmation: "Confirmation",
    verdicts: "Verdicts",
    suggestedTasks: "T\xE2ches sugg\xE9r\xE9es",
    connection: "Connexion",
    card: "Carte",
    planReview: "Revue de plan",
    choice: "Choix",
    hire: "Recrutement",
    budget: "Budget",
    approval: "Approbation",
    joinRequest: "Demande d'adh\xE9sion",
    decision: "D\xE9cision"
  },
  snooze: { "3h": "3 heures", tomorrow: "Demain 9:00", monday: "Lundi 9:00", week: "Une semaine" },
  shortcut: {
    option: "Choisir une option",
    send: "Envoyer la r\xE9ponse",
    next: "Carte suivante",
    previous: "Carte pr\xE9c\xE9dente",
    snooze: "Mettre la carte en pause",
    help: "Afficher ou masquer cette aide"
  }
};
var messages = { en, fr };

// src/i18n.ts
var t = import_ui.i18n.register(NAMESPACE, messages);
function useT() {
  return import_ui.i18n.useTranslation(NAMESPACE).t;
}

// src/fold.ts
var FOLD_ATTRIBUTE = "data-microvac-fold";
var FOLD_TOGGLE_ATTRIBUTE = "data-microvac-fold-toggle";
var QUESTION_SELECTOR = "[data-decision-prompt], [data-decision-note], [data-needs-you-panel]";
var CONTROL_SELECTOR = "input, textarea, select, [role='radio'], [role='checkbox'], [role='radiogroup'], [role='textbox']";
var TOGGLE_CLASS = "block text-xs text-muted-foreground underline-offset-2 hover:underline";
var STYLE_ID = "microvac-decisions-fold";
var FOLD_CSS = `
[${FOLD_ATTRIBUTE}="folded"], [${FOLD_ATTRIBUTE}="overflow"] { max-height: 4lh; overflow: hidden; }
[data-needs-you-panel][${FOLD_ATTRIBUTE}="folded"], [data-needs-you-panel][${FOLD_ATTRIBUTE}="overflow"] { max-height: calc(4lh + 1.5rem); }
[${FOLD_ATTRIBUTE}="overflow"] { mask-image: linear-gradient(to bottom, #000 55%, transparent); }
`;
function questions(container) {
  const found = [...container.querySelectorAll(QUESTION_SELECTOR)];
  return found.filter((element) => {
    if (element.matches("[data-needs-you-panel]") && element.querySelector(CONTROL_SELECTOR)) return false;
    return !found.some((other) => other !== element && other.contains(element));
  });
}
function setAttribute(element, name2, value) {
  if (element.getAttribute(name2) !== value) element.setAttribute(name2, value);
}
function setText(element, text) {
  if (element.textContent !== text) element.textContent = text;
}
function isToggle(element) {
  return Boolean(element?.hasAttribute(FOLD_TOGGLE_ATTRIBUTE));
}
function onToggle(event) {
  const toggle = event.currentTarget;
  const question = toggle.previousElementSibling;
  if (!question?.hasAttribute(FOLD_ATTRIBUTE)) return;
  const expanded = question.getAttribute(FOLD_ATTRIBUTE) === "expanded";
  question.setAttribute(FOLD_ATTRIBUTE, expanded ? "overflow" : "expanded");
  syncToggle(toggle, !expanded);
}
function syncToggle(toggle, expanded) {
  setText(toggle, expanded ? t("fold.less") : t("fold.more"));
  setAttribute(toggle, "aria-expanded", String(expanded));
}
function createToggle(document) {
  const toggle = document.createElement("button");
  toggle.type = "button";
  toggle.className = TOGGLE_CLASS;
  toggle.setAttribute(FOLD_TOGGLE_ATTRIBUTE, "");
  toggle.addEventListener("click", onToggle);
  return toggle;
}
function foldLongQuestions(container) {
  const kept = /* @__PURE__ */ new Set();
  for (const question of questions(container)) {
    let state = question.getAttribute(FOLD_ATTRIBUTE);
    if (state !== "folded" && state !== "overflow" && state !== "expanded") {
      state = "folded";
      question.setAttribute(FOLD_ATTRIBUTE, state);
    }
    if (state !== "expanded") {
      state = question.scrollHeight > question.clientHeight + 1 ? "overflow" : "folded";
      setAttribute(question, FOLD_ATTRIBUTE, state);
    }
    if (state === "folded") continue;
    const next = question.nextElementSibling;
    let toggle;
    if (isToggle(next)) {
      toggle = next;
    } else {
      toggle = createToggle(question.ownerDocument);
      question.after(toggle);
    }
    syncToggle(toggle, state === "expanded");
    kept.add(toggle);
  }
  for (const toggle of container.querySelectorAll(`[${FOLD_TOGGLE_ATTRIBUTE}]`)) {
    if (!kept.has(toggle)) toggle.remove();
  }
}
function ensureFoldStyle(document) {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = FOLD_CSS;
  document.head.appendChild(style);
}
function useQuestionFold(ref, active = true) {
  (0, import_react.useEffect)(() => {
    const root = ref.current;
    if (!root || !active) return;
    ensureFoldStyle(root.ownerDocument);
    const fold = () => foldLongQuestions(root);
    fold();
    const mutations = typeof MutationObserver === "undefined" ? null : new MutationObserver(fold);
    mutations?.observe(root, { childList: true, subtree: true, characterData: true });
    const resizes = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(fold);
    resizes?.observe(root);
    return () => {
      mutations?.disconnect();
      resizes?.disconnect();
    };
  }, [ref, active]);
}

// src/page.tsx
var import_react4 = require("react");
var import_ui5 = require("@microvac/ui");

// src/keyboard.ts
var SHORTCUT_HELP = Object.freeze([
  { keys: ["1", "\u2026", "9"], labelKey: "shortcut.option" },
  { keys: ["Enter"], labelKey: "shortcut.send" },
  { keys: ["J"], labelKey: "shortcut.next" },
  { keys: ["K"], labelKey: "shortcut.previous" },
  { keys: ["S"], labelKey: "shortcut.snooze" },
  { keys: ["?"], labelKey: "shortcut.help" }
]);
var TEXT_INPUT_TYPES = /* @__PURE__ */ new Set(["text", "search", "email", "url", "tel", "password", "number", "date", "datetime-local", "time", "month", "week"]);
function isTextEntryTarget(target) {
  if (!target || typeof target.closest !== "function") return false;
  const element = target;
  if (element.isContentEditable || element.closest("[contenteditable=''], [contenteditable='true']")) return true;
  const tag = element.tagName;
  if (tag === "TEXTAREA" || tag === "SELECT") return true;
  if (tag === "INPUT") return TEXT_INPUT_TYPES.has((element.type || "text").toLowerCase());
  return element.getAttribute("role") === "textbox" || element.getAttribute("role") === "combobox";
}
function decisionShortcut(event) {
  if (event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return null;
  if (isTextEntryTarget(event.target)) return null;
  const key = event.key;
  if (key.length === 1 && key >= "1" && key <= "9") return { kind: "option", index: Number(key) - 1 };
  switch (key) {
    case "Enter": {
      const tag = event.target?.tagName;
      if (tag === "BUTTON" || tag === "A") return null;
      return { kind: "send" };
    }
    case "j":
    case "J":
      return { kind: "next" };
    case "k":
    case "K":
      return { kind: "previous" };
    case "s":
    case "S":
      return { kind: "snooze" };
    case "?":
      return { kind: "help" };
    case "Escape":
      return { kind: "close-help" };
    default:
      return null;
  }
}
function isTouchDevice() {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia("(pointer: coarse)").matches && !window.matchMedia("(any-pointer: fine)").matches;
}
var OPTION_SELECTOR = "[role='radio'], [role='checkbox'], input[type='radio'], input[type='checkbox']";
var BUTTON_SELECTOR = "button[data-slot='button']";
var KBD_HINT_ATTRIBUTE = "data-microvac-kbd";
function enabled(element) {
  return !element.disabled && element.getAttribute("aria-disabled") !== "true";
}
function answerOptions(container) {
  return [...container.querySelectorAll(OPTION_SELECTOR)].filter(enabled);
}
function sendButton(container) {
  const primaries = [...container.querySelectorAll(`${BUTTON_SELECTOR}[data-variant='default']`)];
  return primaries.length > 0 ? primaries[primaries.length - 1] : null;
}
function markKeyHints(container, show) {
  const wanted = /* @__PURE__ */ new Map();
  if (show) {
    answerOptions(container).slice(0, 9).forEach((option, index) => wanted.set(option, String(index + 1)));
    const send = sendButton(container);
    if (send && !wanted.has(send)) wanted.set(send, "\u21B5");
  }
  for (const element of container.querySelectorAll(`[${KBD_HINT_ATTRIBUTE}]`)) {
    if (!wanted.has(element)) element.removeAttribute(KBD_HINT_ATTRIBUTE);
  }
  for (const [element, hint] of wanted) {
    if (element.getAttribute(KBD_HINT_ATTRIBUTE) !== hint) element.setAttribute(KBD_HINT_ATTRIBUTE, hint);
  }
}

// src/model.ts
var import_ui2 = require("@microvac/ui");
var DECISION_SOURCE_KINDS = Object.freeze([
  "issue_thread_interaction",
  "decision",
  "approval",
  "budget_alert",
  "join_request"
]);
var DECISION_FEED_VIEWS = ["mine", "unassigned", "company"];
function decisionKey(item) {
  return `${item.companyId ? `${item.companyId}:` : ""}${item.sourceKind}:${item.subject.id}`;
}
function parseCardParam(value) {
  if (!value) return null;
  const at = value.indexOf(":");
  return at > 0 && at < value.length - 1 ? value : null;
}
function time(value) {
  if (!value) return 0;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
}
function isDecisionItem(item) {
  return DECISION_SOURCE_KINDS.includes(item.sourceKind);
}
function isAutomatic(item) {
  return Boolean(item.providerLimit && item.providerLimit.state !== "needs_retry");
}
function toDecision(item, marker, now) {
  if (!isDecisionItem(item) || item.archivedAt || isAutomatic(item)) return null;
  let snoozedUntil = null;
  let snoozeSource = null;
  if (item.snoozedUntil && time(item.snoozedUntil) > now) {
    snoozedUntil = item.snoozedUntil;
    snoozeSource = "triage";
  }
  const dismissal = item.dismissal;
  if (dismissal?.isActive) {
    if (dismissal.kind !== "snooze") return null;
    if (!snoozedUntil && dismissal.snoozedUntil && time(dismissal.snoozedUntil) > now) {
      snoozedUntil = dismissal.snoozedUntil;
      snoozeSource = "inbox";
    }
  }
  return { key: decisionKey(item), item, marker, snoozedUntil, snoozeSource };
}
function collectDecisions(feeds, now, fold = (items) => ({ cards: [...items] })) {
  const byKey = /* @__PURE__ */ new Map();
  for (const view of DECISION_FEED_VIEWS) {
    const items = feeds[view];
    if (!items) continue;
    const marker = view === "mine" ? "for-you" : "anyone";
    for (const item of fold(items).cards) {
      const decision = toDecision(item, marker, now);
      if (!decision || byKey.has(decision.key)) continue;
      byKey.set(decision.key, decision);
    }
  }
  const open = [];
  const snoozed = [];
  for (const decision of byKey.values()) (decision.snoozedUntil ? snoozed : open).push(decision);
  snoozed.sort((a, b) => time(a.snoozedUntil) - time(b.snoozedUntil) || a.key.localeCompare(b.key));
  return { open, snoozed };
}
var INTERACTION_TYPE_KEYS = {
  ask_user_questions: "question",
  request_confirmation: "confirmation",
  request_checkbox_confirmation: "confirmation",
  request_item_verdicts: "verdicts",
  suggest_tasks: "suggestedTasks",
  connection_intent: "connection",
  plugin_card: "card"
};
var APPROVAL_TYPE_KEYS = {
  hire_agent: "hire",
  budget_override_required: "budget"
};
function decisionTypeLabel(item) {
  switch (item.sourceKind) {
    case "issue_thread_interaction": {
      if (item.detail?.kind === "plan_approval") return t("type.planReview");
      const kind = item.subject.metadata?.kind;
      return t(`type.${typeof kind === "string" && INTERACTION_TYPE_KEYS[kind] || "question"}`);
    }
    case "decision":
      return t("type.choice");
    case "approval": {
      const type = item.detail?.kind === "approval" ? item.detail.approvalType : item.subject.metadata?.type;
      return t(`type.${typeof type === "string" && APPROVAL_TYPE_KEYS[type] || "approval"}`);
    }
    case "budget_alert":
      return t("type.budget");
    case "join_request":
      return t("type.joinRequest");
    default:
      return t("type.decision");
  }
}
function decisionAgentName(item) {
  const name2 = item.originAgentName ?? item.requester?.name ?? null;
  return name2 && name2.trim() ? name2.trim() : null;
}
var DECISION_CATEGORIES = ["question", "review", "other"];
function decisionCategory(item) {
  if (item.sourceKind === "issue_thread_interaction") return "question";
  if (["decision", "approval", "join_request"].includes(item.sourceKind)) return "review";
  return "other";
}
function categoryLabel(category) {
  return t(`category.${category}`);
}
var DECISION_EFFORTS = ["quick", "medium", "deep", "unknown"];
var decisionEffort = (item) => import_ui2.decisions.responseEffort(item);
var effortLabel = (effort) => t(`effort.${effort}`);
var DECISION_GROUPINGS = ["subject", "project", "type", "agent", "category", "effort", "none"];
var DEFAULT_GROUPING = "subject";
var DECISION_SORTS = ["oldest", "newest"];
var DEFAULT_SORT = "oldest";
function groupingLabel(grouping) {
  return t(`grouping.${grouping}`);
}
var NO_GROUP_KEY = "__none__";
function decisionTaskId(item) {
  const taskId = item.subject.metadata?.issueId;
  return typeof taskId === "string" ? taskId : item.relatedIssue?.id ?? null;
}
function availableGroupings(subjects) {
  return subjects ? DECISION_GROUPINGS : DECISION_GROUPINGS.filter((grouping) => grouping !== "subject");
}
function decisionAskedAt(decision) {
  return decision.item.createdAt || decision.item.activityAt;
}
function sortDecisions(decisions4, order) {
  const direction = order === "oldest" ? 1 : -1;
  return [...decisions4].sort(
    (a, b) => direction * (time(decisionAskedAt(a)) - time(decisionAskedAt(b))) || a.key.localeCompare(b.key)
  );
}
function groupOf(decision, grouping, subjects) {
  const { item } = decision;
  switch (grouping) {
    case "subject": {
      const subject = subjects[decisionTaskId(item) ?? ""];
      return subject ? { key: subject.id, label: subject.title, project: null } : { key: NO_GROUP_KEY, label: t("grouping.noSubject"), project: null };
    }
    case "project":
      return item.project ? { key: item.project.id, label: item.project.name, project: item.project } : { key: NO_GROUP_KEY, label: t("grouping.noProject"), project: null };
    case "type": {
      const label = decisionTypeLabel(item);
      return { key: label, label, project: null };
    }
    case "category": {
      const category = decisionCategory(item);
      return { key: category, label: categoryLabel(category), project: null };
    }
    case "effort": {
      const effort = decisionEffort(item);
      return { key: effort, label: effortLabel(effort), project: null };
    }
    case "agent": {
      const name2 = decisionAgentName(item);
      return name2 ? { key: name2, label: name2, project: null } : { key: NO_GROUP_KEY, label: t("grouping.noAgent"), project: null };
    }
    default:
      return { key: NO_GROUP_KEY, label: "", project: null };
  }
}
function groupDecisions(decisions4, grouping, order, subjects = {}) {
  const groups = /* @__PURE__ */ new Map();
  for (const decision of sortDecisions(decisions4, order)) {
    const head = groupOf(decision, grouping, subjects);
    let group = groups.get(head.key);
    if (!group) {
      group = { ...head, decisions: [] };
      groups.set(head.key, group);
    }
    group.decisions.push(decision);
  }
  const list = [...groups.values()];
  if (grouping === "none") return list;
  if (grouping === "effort") return list.sort((a, b) => DECISION_EFFORTS.indexOf(a.key) - DECISION_EFFORTS.indexOf(b.key));
  if (grouping === "category") return list.sort((a, b) => DECISION_CATEGORIES.indexOf(a.key) - DECISION_CATEGORIES.indexOf(b.key));
  const rest = list.filter((group) => group.key !== NO_GROUP_KEY);
  const missing = list.find((group) => group.key === NO_GROUP_KEY);
  return missing ? [...rest, missing] : rest;
}
function displayOrder(groups) {
  return groups.flatMap((group) => group.decisions);
}
function nextOpenKey(previousOrder, answeredKey, remaining) {
  const left = new Set(remaining);
  const at = previousOrder.indexOf(answeredKey);
  if (at >= 0) {
    for (let index = at + 1; index < previousOrder.length; index++) if (left.has(previousOrder[index])) return previousOrder[index];
    for (let index = at - 1; index >= 0; index--) if (left.has(previousOrder[index])) return previousOrder[index];
  }
  return remaining[0] ?? null;
}
var HOUR_MS = 36e5;
function snoozePresets(now) {
  const inThreeHours = new Date(now.getTime() + 3 * HOUR_MS);
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  tomorrow.setHours(9, 0, 0, 0);
  const monday = new Date(now);
  const daysToMonday = (8 - monday.getDay()) % 7 || 7;
  monday.setDate(monday.getDate() + daysToMonday);
  monday.setHours(9, 0, 0, 0);
  const week = new Date(now.getTime() + 7 * 24 * HOUR_MS);
  return [
    { key: "3h", label: t("snooze.3h"), until: inThreeHours },
    { key: "tomorrow", label: t("snooze.tomorrow"), until: tomorrow },
    { key: "monday", label: t("snooze.monday"), until: monday },
    { key: "week", label: t("snooze.week"), until: week }
  ];
}

// src/preferences.ts
var import_react2 = require("react");
var GROUPING_STORAGE_KEY = "microvac.decisions.grouping";
var SORT_STORAGE_KEY = "microvac.decisions.sort";
function storage() {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}
function readStoredChoice(key, choices, fallback) {
  const value = storage()?.getItem(key);
  return value && choices.includes(value) ? value : fallback;
}
function writeStoredChoice(key, value) {
  try {
    storage()?.setItem(key, value);
  } catch {
  }
}
function useStoredChoice(key, choices, fallback) {
  const [value, setValue] = (0, import_react2.useState)(() => readStoredChoice(key, choices, fallback));
  const update = (0, import_react2.useCallback)((next) => {
    setValue(next);
    writeStoredChoice(key, next);
  }, [key]);
  return [value, update];
}

// src/useDecisionSubjects.ts
var import_ui3 = require("@microvac/ui");
var REFRESH_MS = 6e4;
var PAGE = 100;
async function companySubjects(companyId, taskIds) {
  const found = {};
  try {
    for (let at = 0; at < taskIds.length; at += PAGE) {
      const ids = taskIds.slice(at, at + PAGE).join(",");
      Object.assign(found, (await import_ui3.api.get(`/companies/${encodeURIComponent(companyId)}/home-overview/task-subjects?taskIds=${ids}`)).subjects);
    }
    return found;
  } catch (error) {
    if (error instanceof import_ui3.ApiError && error.status === 404) return null;
    throw error;
  }
}
function useDecisionSubjects(decisions4, companyId) {
  const byCompany = /* @__PURE__ */ new Map();
  for (const { item } of decisions4) {
    const taskId = decisionTaskId(item);
    const owner = item.companyId ?? companyId;
    if (!taskId || !owner) continue;
    byCompany.set(owner, (byCompany.get(owner) ?? /* @__PURE__ */ new Set()).add(taskId));
  }
  const wanted = [...byCompany].map(([id, taskIds]) => [id, [...taskIds].sort()]).sort(([a], [b]) => a.localeCompare(b));
  const query = (0, import_ui3.useQuery)({
    queryKey: ["microvac", "subjects", "decisions", wanted],
    queryFn: async () => {
      const found = (await Promise.all(wanted.map(([id, taskIds]) => companySubjects(id, taskIds)))).filter((subjects) => subjects !== null);
      return found.length > 0 ? Object.assign({}, ...found) : null;
    },
    enabled: wanted.length > 0,
    refetchInterval: REFRESH_MS,
    refetchOnWindowFocus: true,
    placeholderData: (previous) => previous,
    retry: false
  });
  return { subjects: query.data ?? null, isLoading: wanted.length > 0 && query.isPending, error: query.error };
}

// src/useNativeDecisions.ts
var import_react3 = require("react");
var import_ui4 = require("@microvac/ui");
var REFRESH_MS2 = 6e4;
function nativeDecisionsQueryKey(companyId, view) {
  return [...import_ui4.queryKeys.attention(companyId), "microvac-native", view];
}
function useNativeDecisions(companyId, allCompanies = false) {
  const results = (0, import_ui4.useQueries)({
    queries: DECISION_FEED_VIEWS.map((view) => ({
      queryKey: nativeDecisionsQueryKey(companyId ?? "", view),
      queryFn: () => import_ui4.decisions.listAttention(companyId, { view, all: true, includeDismissed: true }),
      enabled: Boolean(companyId),
      refetchInterval: REFRESH_MS2,
      refetchOnWindowFocus: true
    }))
  });
  const allCompaniesFeed = (0, import_ui4.useQuery)({
    queryKey: ["microvac", "all-companies", "decisions", "native"],
    queryFn: () => import_ui4.api.get("/microvac/all-companies/decisions?includeDismissed=true"),
    enabled: allCompanies,
    refetchInterval: REFRESH_MS2,
    refetchOnWindowFocus: true
  });
  const mine = allCompanies ? void 0 : results[0]?.data?.items;
  const unassigned = allCompanies ? void 0 : results[1]?.data?.items;
  const company = allCompanies ? allCompaniesFeed.data?.items : results[2]?.data?.items;
  const fetchedAt = Math.max(0, ...results.map((result) => result.dataUpdatedAt));
  const list = (0, import_react3.useMemo)(() => {
    const feeds = { mine, unassigned, company };
    return collectDecisions(feeds, Math.max(fetchedAt, Date.now()), import_ui4.decisions.foldObligations);
  }, [mine, unassigned, company, fetchedAt]);
  const failed = allCompanies ? allCompaniesFeed.error : results.find((result) => result.error)?.error;
  const error = failed ? failed instanceof Error ? failed : new Error(String(failed)) : null;
  return {
    ...list,
    isLoading: allCompanies ? allCompaniesFeed.isPending : Boolean(companyId) && results.some((result) => result.isPending),
    error,
    failedCompanies: allCompanies ? allCompaniesFeed.data?.failedCompanies ?? [] : [],
    refetch: () => {
      if (allCompanies) void allCompaniesFeed.refetch();
      else for (const result of results) void result.refetch();
    }
  };
}
function useNativeDecisionCount({ companyId, allCompanies }) {
  const { open, isLoading, error } = useNativeDecisions(companyId, allCompanies);
  if (!allCompanies && !companyId || isLoading || error) return void 0;
  return open.length;
}

// src/page.tsx
var import_jsx_runtime = require("react/jsx-runtime");
var KEY_HINT_CSS = `
[${KBD_HINT_ATTRIBUTE}] { position: relative; }
[${KBD_HINT_ATTRIBUTE}]::after {
  content: attr(${KBD_HINT_ATTRIBUTE});
  margin-inline-start: 0.375rem;
  padding: 0 0.25rem;
  border: 1px solid var(--border);
  border-radius: 0.25rem;
  font: 500 0.625rem/1rem ui-monospace, monospace;
  color: var(--muted-foreground);
}
`;
function cardSelector(key) {
  return `[data-decision-key="${CSS.escape(key)}"]`;
}
function DecisionsPage() {
  const t2 = useT();
  const { companyId } = (0, import_ui5.useSelectedCompany)();
  const { pathname } = (0, import_ui5.useLocation)();
  const allCompanies = pathname.startsWith("/ALL-COMPANIES/");
  if (!companyId && !allCompanies) return /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { className: "p-4 text-sm text-muted-foreground", children: t2("page.selectCompany") });
  return /* @__PURE__ */ (0, import_jsx_runtime.jsx)(DecisionsList, { companyId: companyId ?? "", allCompanies });
}
function DecisionsList({ companyId, allCompanies }) {
  const t2 = useT();
  const viewerId = (0, import_ui5.useViewerId)();
  const toast = (0, import_ui5.useToast)();
  const queryClient = (0, import_ui5.useQueryClient)();
  const feed = useNativeDecisions(companyId || null, allCompanies);
  const { subjects, isLoading: subjectsLoading, error: subjectsError } = useDecisionSubjects(feed.open, companyId);
  const state = { ...feed, isLoading: feed.isLoading || subjectsLoading };
  const [chosenGrouping, setGrouping] = useStoredChoice(GROUPING_STORAGE_KEY, DECISION_GROUPINGS, DEFAULT_GROUPING);
  const groupings = availableGroupings(subjects);
  const grouping = groupings.includes(chosenGrouping) ? chosenGrouping : "project";
  const [sort, setSort] = useStoredChoice(SORT_STORAGE_KEY, DECISION_SORTS, DEFAULT_SORT);
  const [category, setCategory] = (0, import_react4.useState)("");
  const [efforts, setEfforts] = (0, import_react4.useState)([]);
  const filtered = (0, import_react4.useMemo)(() => state.open.filter((decision) => (!category || decisionCategory(decision.item) === category) && (!efforts.length || efforts.includes(decisionEffort(decision.item)))), [state.open, category, efforts]);
  const filteredSnoozed = (0, import_react4.useMemo)(() => state.snoozed.filter((decision) => (!category || decisionCategory(decision.item) === category) && (!efforts.length || efforts.includes(decisionEffort(decision.item)))), [state.snoozed, category, efforts]);
  const groups = (0, import_react4.useMemo)(() => groupDecisions(filtered, grouping, sort, subjects ?? void 0), [filtered, grouping, sort, subjects]);
  const keys = (0, import_react4.useMemo)(() => displayOrder(groups).map((decision) => decision.key), [groups]);
  const [openKey, setOpenKey] = (0, import_react4.useState)(null);
  const [snoozeMenuKey, setSnoozeMenuKey] = (0, import_react4.useState)(null);
  const [showSnoozed, setShowSnoozed] = (0, import_react4.useState)(false);
  const [showHelp, setShowHelp] = (0, import_react4.useState)(false);
  const [historyOpen, setHistoryOpen] = (0, import_react4.useState)(false);
  const [searchParams, setSearchParams] = (0, import_ui5.useSearchParams)();
  const touch = (0, import_react4.useMemo)(() => isTouchDevice(), []);
  const rootRef = (0, import_react4.useRef)(null);
  const previousKeys = (0, import_react4.useRef)([]);
  const started = (0, import_react4.useRef)(false);
  (0, import_react4.useEffect)(() => {
    if (state.isLoading) return;
    const previous = previousKeys.current;
    previousKeys.current = keys;
    if (openKey && previous.includes(openKey) && !keys.includes(openKey)) {
      setOpenKey(nextOpenKey(previous, openKey, keys));
    } else if (!started.current && !openKey && !searchParams.get("card")) {
      setOpenKey(keys[0] ?? null);
    }
    started.current = true;
  }, [keys, state.isLoading, openKey, searchParams]);
  const cardParam = searchParams.get("card");
  (0, import_react4.useEffect)(() => {
    if (!cardParam || state.isLoading) return;
    const parsed = parseCardParam(cardParam);
    const scoped = parsed && !allCompanies ? `${companyId}:${parsed}` : null;
    if ((category || efforts.length) && [...state.open, ...state.snoozed].some((decision) => decision.key === parsed || decision.key === scoped)) {
      setCategory("");
      setEfforts([]);
      return;
    }
    const wanted = scoped && [...keys, ...state.snoozed.map((decision) => decision.key)].includes(scoped) ? scoped : parsed;
    if (wanted && keys.includes(wanted)) {
      setOpenKey(wanted);
    } else if (wanted && state.snoozed.some((decision) => decision.key === wanted)) {
      setShowSnoozed(true);
      setOpenKey(wanted);
    } else {
      toast({ title: t2("toast.alreadyAnswered"), tone: "info" });
      setOpenKey(keys[0] ?? null);
    }
    const next = new URLSearchParams(searchParams);
    next.delete("card");
    setSearchParams(next, { replace: true });
  }, [cardParam, state.isLoading, state.open, category, efforts, keys, state.snoozed, searchParams, setSearchParams, toast, allCompanies, companyId]);
  (0, import_react4.useEffect)(() => {
    if (!openKey) return;
    const card = rootRef.current?.querySelector(cardSelector(openKey));
    card?.scrollIntoView?.({ block: "nearest" });
  }, [openKey]);
  (0, import_react4.useEffect)(() => {
    const root = rootRef.current;
    if (!root || typeof MutationObserver === "undefined") return;
    const mark = () => {
      for (const card of root.querySelectorAll("[data-decision-key]")) {
        markKeyHints(card, !touch && card.dataset.decisionKey === openKey);
      }
    };
    mark();
    const observer = new MutationObserver(mark);
    observer.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ["disabled", "aria-disabled", "data-variant"] });
    return () => observer.disconnect();
  }, [openKey, touch]);
  const refresh = (0, import_react4.useCallback)(() => queryClient.invalidateQueries({ queryKey: allCompanies ? ["microvac", "all-companies", "decisions", "native"] : import_ui5.queryKeys.attention(companyId) }), [queryClient, companyId, allCompanies]);
  const snooze = (0, import_react4.useCallback)(
    async (decision, until) => {
      try {
        await import_ui5.decisions.snooze(decision.item.companyId ?? companyId, decision.item, until.toISOString());
        await refresh();
      } catch (error) {
        toast({ title: t2("toast.snoozeFailed"), body: error instanceof Error ? error.message : void 0, tone: "error" });
      }
    },
    [companyId, refresh, toast]
  );
  const wake = (0, import_react4.useCallback)(
    async (decision) => {
      try {
        await import_ui5.decisions.wake(decision.item.companyId ?? companyId, decision.item);
        await refresh();
      } catch (error) {
        toast({ title: t2("toast.wakeFailed"), body: error instanceof Error ? error.message : void 0, tone: "error" });
      }
    },
    [companyId, refresh, toast]
  );
  (0, import_react4.useEffect)(() => {
    if (touch) return;
    const onKey = (event) => {
      const shortcut = decisionShortcut(event);
      if (!shortcut) return;
      const card = openKey ? rootRef.current?.querySelector(cardSelector(openKey)) : null;
      const move = (step) => {
        if (keys.length === 0) return;
        const at = openKey ? keys.indexOf(openKey) : -1;
        const target = at < 0 ? 0 : Math.min(keys.length - 1, Math.max(0, at + step));
        setOpenKey(keys[target]);
      };
      switch (shortcut.kind) {
        case "option": {
          const option = card ? answerOptions(card)[shortcut.index] : void 0;
          if (!option) return;
          option.click();
          break;
        }
        case "send": {
          const send = card ? sendButton(card) : null;
          if (!send || send.disabled) return;
          send.click();
          break;
        }
        case "next":
          move(1);
          break;
        case "previous":
          move(-1);
          break;
        case "snooze":
          if (!openKey) return;
          setSnoozeMenuKey(openKey);
          break;
        case "help":
          setShowHelp((shown) => !shown);
          break;
        case "close-help":
          if (!showHelp) return;
          setShowHelp(false);
          break;
      }
      event.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [touch, openKey, keys, showHelp]);
  const toggle = (key) => setOpenKey((current) => current === key ? null : key);
  const cardProps = (decision) => ({
    decision,
    companyId: decision.item.companyId ?? companyId,
    showCompanyIdentity: allCompanies,
    viewerId,
    open: openKey === decision.key,
    onToggle: () => toggle(decision.key),
    snoozeMenuOpen: snoozeMenuKey === decision.key,
    onSnoozeMenuChange: (open) => setSnoozeMenuKey(open ? decision.key : null),
    onSnooze: (until) => void snooze(decision, until),
    onWake: () => void wake(decision)
  });
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { ref: rootRef, className: "max-w-3xl space-y-4", "data-microvac-decisions": "native", children: [
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("style", { children: KEY_HINT_CSS }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "flex flex-wrap items-center justify-between gap-2", children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "flex items-baseline gap-2", children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("h1", { className: "text-xl font-bold", children: t2("page.title") }),
        !state.isLoading ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "text-sm text-muted-foreground", "data-testid": "decisions-left", children: t2("page.left", { count: state.open.length }) }) : null
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "flex flex-wrap items-center gap-2", children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("label", { className: "flex items-center gap-1 text-xs text-muted-foreground", children: [
          t2("page.groupBy"),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
            "select",
            {
              className: "rounded-md border bg-background px-2 py-1 text-xs text-foreground",
              value: grouping,
              onChange: (event) => setGrouping(event.target.value),
              children: groupings.map((choice) => /* @__PURE__ */ (0, import_jsx_runtime.jsx)("option", { value: choice, children: groupingLabel(choice) }, choice))
            }
          )
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("label", { className: "flex items-center gap-1 text-xs text-muted-foreground", children: [
          t2("category.filter"),
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("select", { "aria-label": t2("category.filter"), className: "rounded-md border bg-background px-2 py-1 text-xs text-foreground", value: category, onChange: (event) => setCategory(event.target.value), children: [
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("option", { value: "", children: t2("category.all") }),
            DECISION_CATEGORIES.map((choice) => /* @__PURE__ */ (0, import_jsx_runtime.jsx)("option", { value: choice, children: categoryLabel(choice) }, choice))
          ] })
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("details", { className: "text-xs text-muted-foreground", children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("summary", { children: t2("effort.filter") }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("fieldset", { className: "flex flex-wrap gap-2", children: [
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("legend", { className: "sr-only", children: t2("effort.filter") }),
            DECISION_EFFORTS.filter((level) => level !== "unknown" || efforts.includes(level) || [...state.open, ...state.snoozed].some((decision) => decisionEffort(decision.item) === level)).map((level) => /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("label", { className: "flex items-center gap-1", children: [
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", { type: "checkbox", value: level, checked: efforts.includes(level), onChange: (event) => setEfforts((current) => event.target.checked ? [...current, level] : current.filter((entry) => entry !== level)) }),
              effortLabel(level)
            ] }, level))
          ] })
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)(import_ui5.Button, { variant: "ghost", size: "sm", onClick: () => setSort(sort === "oldest" ? "newest" : "oldest"), children: sort === "oldest" ? t2("page.oldestFirst") : t2("page.newestFirst") }),
        !allCompanies ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)(import_ui5.Button, { variant: "ghost", size: "sm", onClick: () => setHistoryOpen(true), children: t2("page.history") }) : null,
        !touch ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)(import_ui5.Button, { variant: "ghost", size: "sm", "aria-label": t2("page.shortcuts"), onClick: () => setShowHelp((shown) => !shown), children: "?" }) : null
      ] })
    ] }),
    showHelp && !touch ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)(ShortcutHelp, { onClose: () => setShowHelp(false) }) : null,
    state.failedCompanies.length > 0 ? /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { role: "alert", className: "flex items-center gap-2 rounded-md border border-destructive/40 p-3 text-sm", children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { children: t2("page.partialError", { companies: state.failedCompanies.map((company) => `${company.name} (${company.issuePrefix})`).join(", ") }) }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)(import_ui5.Button, { variant: "outline", size: "sm", onClick: state.refetch, children: t2("page.retry") })
    ] }) : null,
    state.error ? /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "flex items-center gap-2 rounded-md border border-destructive/40 p-3 text-sm", children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { children: t2("page.loadError", { error: state.error.message }) }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)(import_ui5.Button, { variant: "outline", size: "sm", onClick: state.refetch, children: t2("page.retry") })
    ] }) : null,
    subjectsError ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { role: "alert", className: "text-sm text-destructive", children: t2("grouping.subjectError") }) : null,
    state.isLoading ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { className: "text-sm text-muted-foreground", children: t2("page.loading") }) : null,
    !state.isLoading && !state.error && state.failedCompanies.length === 0 && state.open.length === 0 ? /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "rounded-lg border border-dashed p-8 text-center", "data-testid": "decisions-empty", children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { className: "text-sm font-medium", children: t2("page.emptyTitle") }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { className: "mt-1 text-xs text-muted-foreground", children: t2("page.emptyBody") })
    ] }) : null,
    !state.isLoading && !state.error && state.open.length > 0 && filtered.length === 0 ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { className: "text-sm text-muted-foreground", children: t2("category.empty") }) : null,
    groups.map((group) => /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("section", { className: "space-y-2", children: [
      group.label ? /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("h2", { className: "flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground", children: [
        group.project ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "inline-block h-2.5 w-2.5 rounded-sm", style: { backgroundColor: group.project.color ?? "currentColor" } }) : null,
        group.project && (!allCompanies || group.decisions[0]?.item.companyIssuePrefix) ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
          import_ui5.Link,
          {
            to: `${allCompanies ? `/${encodeURIComponent(group.decisions[0].item.companyIssuePrefix)}` : ""}/projects/${encodeURIComponent(group.project.id)}`,
            className: "underline-offset-2 hover:underline focus-visible:underline",
            children: group.label
          }
        ) : group.label,
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "font-normal", children: group.decisions.length })
      ] }) : null,
      group.decisions.map((decision) => /* @__PURE__ */ (0, import_jsx_runtime.jsx)(DecisionCard, { ...cardProps(decision) }, decision.key))
    ] }, group.key)),
    filteredSnoozed.length > 0 ? /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("section", { className: "space-y-2", children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(
        "button",
        {
          type: "button",
          className: "text-xs font-semibold uppercase tracking-wide text-muted-foreground",
          "aria-expanded": showSnoozed,
          onClick: () => setShowSnoozed((shown) => !shown),
          children: [
            showSnoozed ? "\u25BE" : "\u25B8",
            " ",
            t2("page.snoozed", { count: filteredSnoozed.length })
          ]
        }
      ),
      showSnoozed ? filteredSnoozed.map((decision) => /* @__PURE__ */ (0, import_jsx_runtime.jsx)(DecisionCard, { ...cardProps(decision) }, decision.key)) : null
    ] }) : null,
    !allCompanies ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)(import_ui5.decisions.History, { companyId, open: historyOpen, onOpenChange: setHistoryOpen }) : null
  ] });
}
function ShortcutHelp({ onClose }) {
  const t2 = useT();
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "rounded-lg border bg-card p-3 text-sm", role: "dialog", "aria-label": t2("page.shortcuts"), children: [
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "mb-2 flex items-center justify-between", children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "font-medium", children: t2("page.shortcuts") }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)(import_ui5.Button, { variant: "ghost", size: "sm", onClick: onClose, children: t2("page.close") })
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("ul", { className: "grid gap-1 sm:grid-cols-2", children: SHORTCUT_HELP.map((entry) => /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("li", { className: "flex items-center gap-2", children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "flex gap-1", children: entry.keys.map((key) => /* @__PURE__ */ (0, import_jsx_runtime.jsx)("kbd", { className: "rounded border px-1 font-mono text-[10px] text-muted-foreground", children: key }, key)) }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "text-muted-foreground", children: t2(entry.labelKey) })
    ] }, entry.labelKey)) })
  ] });
}
function DecisionCard({ decision, companyId, showCompanyIdentity, viewerId, open, onToggle: onToggle2, snoozeMenuOpen, onSnoozeMenuChange, onSnooze, onWake }) {
  const t2 = useT();
  const { item } = decision;
  const [showContext, setShowContext] = (0, import_react4.useState)(false);
  const bodyRef = (0, import_react4.useRef)(null);
  useQuestionFold(bodyRef, open);
  const agent = decisionAgentName(item);
  const title = item.subject.title ?? item.relatedIssue?.title ?? decisionTypeLabel(item);
  const issue = item.relatedIssue ?? (item.subject.href ? item.subject : null);
  const tone = import_ui5.decisions.tone(item);
  const source = import_ui5.decisions.sourceMeta(item.sourceKind);
  const SourceIcon = source.icon;
  const severity = import_ui5.decisions.severityBadge(item.severity);
  const { prefs: typeColorPrefs } = import_ui5.decisions.typeColor.useDecisionTypeColorPrefs();
  const cardType = item.sourceKind === "issue_thread_interaction" && typeof item.subject.metadata?.kind === "string" ? import_ui5.decisions.typeColor.cardTypeForKind(item.subject.metadata.kind) : null;
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(
    "article",
    {
      "data-decision-key": decision.key,
      "data-open": open || void 0,
      "data-decision-accent-type": typeColorPrefs.enabled && cardType ? cardType : void 0,
      style: typeColorPrefs.enabled && cardType ? import_ui5.decisions.typeColor.hueTintVars(typeColorPrefs.colors[cardType]) : void 0,
      className: (0, import_ui5.cn)(
        "relative overflow-hidden rounded-lg border bg-card",
        typeColorPrefs.enabled && cardType && "border",
        open && "ring-1 ring-primary/40"
      ),
      children: [
        !typeColorPrefs.enabled || !cardType ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { "aria-hidden": true, "data-decision-rail": true, className: (0, import_ui5.cn)("absolute inset-y-0 left-0 w-1", tone.accent) }) : null,
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "flex items-start gap-1 p-3 pl-4", children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("button", { type: "button", className: "min-w-0 flex-1 text-left", "aria-expanded": open, onClick: onToggle2, children: [
            /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground", children: [
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)(import_ui5.Badge, { variant: decision.marker === "for-you" ? "default" : "outline", children: decision.marker === "for-you" ? t2("card.forYou") : t2("card.anyone") }),
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)(SourceIcon, { "aria-hidden": true, className: (0, import_ui5.cn)("h-3.5 w-3.5", tone.icon) }),
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { children: decisionTypeLabel(item) }),
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { title: t2("effort.estimated"), className: "rounded-full border px-1.5 py-0.5", children: t2("effort.badge", { level: effortLabel(decisionEffort(item)) }) }),
              showCompanyIdentity ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)(import_ui5.CompanyChip, { name: item.companyName, issuePrefix: item.companyIssuePrefix, logoUrl: item.companyLogoUrl }) : null,
              typeColorPrefs.enabled && cardType ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
                "span",
                {
                  "aria-hidden": true,
                  "data-testid": "decision-type-color-dot",
                  className: "inline-block h-2 w-2 shrink-0 rounded-full",
                  style: { backgroundColor: import_ui5.decisions.typeColor.hueColorVar(typeColorPrefs.colors[cardType]) }
                }
              ) : null,
              severity ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { "data-testid": "decision-severity-badge", className: (0, import_ui5.cn)("rounded-full border px-1.5 py-0.5 text-[10px] font-medium", severity.className), children: severity.label }) : null,
              agent ? /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { children: [
                "\xB7 ",
                agent
              ] }) : null,
              /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { children: [
                "\xB7 ",
                (0, import_ui5.relativeTime)(decisionAskedAt(decision))
              ] }),
              decision.snoozedUntil ? /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { children: [
                "\xB7 ",
                t2("card.snoozedUntil", { date: new Date(decision.snoozedUntil).toLocaleString() })
              ] }) : null
            ] }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("h3", { className: "mt-1 text-sm font-medium leading-snug", children: title })
          ] }),
          decision.snoozedUntil ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)(import_ui5.Button, { variant: "outline", size: "sm", onClick: onWake, children: t2("card.wake") }) : /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(import_ui5.DropdownMenu, { open: snoozeMenuOpen, onOpenChange: onSnoozeMenuChange, children: [
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)(import_ui5.DropdownMenuTrigger, { asChild: true, children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)(import_ui5.Button, { variant: "ghost", size: "sm", "aria-label": t2("card.moreActions"), children: "\u2026" }) }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(import_ui5.DropdownMenuContent, { align: "end", children: [
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)(import_ui5.DropdownMenuLabel, { children: t2("card.snooze") }),
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)(import_ui5.DropdownMenuSeparator, {}),
              snoozePresets(/* @__PURE__ */ new Date()).map((preset) => /* @__PURE__ */ (0, import_jsx_runtime.jsx)(import_ui5.DropdownMenuItem, { onSelect: () => onSnooze(preset.until), children: preset.label }, preset.key))
            ] })
          ] })
        ] }),
        open ? /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { ref: bodyRef, className: "space-y-3 border-t px-3 pb-3 pt-3", children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)(import_ui5.decisions.AnswerForm, { item, companyId, currentUserId: viewerId }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "flex flex-wrap items-center gap-3 text-xs", children: [
            item.whyNow ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", className: "text-muted-foreground underline-offset-2 hover:underline", onClick: () => setShowContext((shown) => !shown), children: showContext ? t2("card.hideContext") : t2("card.showContext") }) : null,
            issue?.href ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)(import_ui5.Link, { to: issue.href, className: "text-muted-foreground underline-offset-2 hover:underline", children: issue.identifier ?? t2("card.openIssue") }) : null
          ] }),
          showContext && item.whyNow ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)(import_ui5.MarkdownBody, { className: "text-sm", children: item.whyNow }) : null
        ] }) : null
      ]
    }
  );
}

// src/client.tsx
var import_jsx_runtime2 = require("react/jsx-runtime");
var name = "@microvac/plugin-decisions-native";
var inject = ["pages"];
function AnswerFirstInteractionCard(props) {
  const pending = props.interaction?.status === "pending";
  const ref = (0, import_react5.useRef)(null);
  useQuestionFold(ref, pending);
  if (props.interaction?.kind === "plugin_card") return /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(import_ui6.cards.PluginCard, { interaction: props.interaction });
  return /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("div", { ref, className: "contents", children: /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(import_ui6.upstream.InteractionCard, { ...props, presentationVariant: pending ? "coordinator-decision" : props.presentationVariant }) });
}
function apply(ctx) {
  ctx.pages.provide("decisions", { id: name, component: DecisionsPage, useCount: useNativeDecisionCount });
  ctx.pages.provide("interaction-card", { id: name, component: AnswerFirstInteractionCard });
}

    return module.exports;
  },
});
