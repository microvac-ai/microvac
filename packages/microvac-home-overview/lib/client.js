window.__ModuleLoader__.load({
  id: "@microvac/plugin-home-overview",
  factory: (require) => {
    require("@microvac/ui").requireVersion("^1.11.0", "@microvac/plugin-home-overview");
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
var import_ui2 = require("@microvac/ui");

// src/SubjectPicker.tsx
var import_ui = require("@microvac/ui");

// src/messages.ts
var NAMESPACE = "home-overview";
var messages = {
  en: {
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

// src/client.tsx
var name = "@microvac/plugin-home-overview";
var inject = ["pages", "slots"];
var TASK_DETAIL_VIEW_SLOT = "paperclip.taskDetailView";
function apply(ctx) {
  ctx.pages.provide("home", { id: name, component: import_ui2.upstream.HomePage });
  ctx.pages.provide("home-all-companies", { id: name, component: import_ui2.upstream.AllCompaniesHomePage });
  ctx.effect(() => ctx.slots.register({ name: TASK_DETAIL_VIEW_SLOT, id: name }, SubjectPicker), "home-overview: subject of a task");
}

    return module.exports;
  },
});
