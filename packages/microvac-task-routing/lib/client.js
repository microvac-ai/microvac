window.__ModuleLoader__.load({
  id: "@microvac/plugin-task-routing",
  factory: (require) => {
    require("@microvac/ui").requireVersion("^1.2.0", "@microvac/plugin-task-routing");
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
  PLUGIN_SETTINGS_SLOT: () => PLUGIN_SETTINGS_SLOT,
  SettingsOccupant: () => SettingsOccupant,
  apply: () => apply,
  inject: () => inject,
  name: () => name
});
module.exports = __toCommonJS(client_exports);

// src/settings-panel.tsx
var import_react = require("react");

// src/settings-model.ts
function settingsPath(companyId) {
  return `/companies/${companyId}/microvac/task-routing`;
}
function cleanSettings(draft) {
  return {
    ...draft,
    fallbackAgentId: draft.hesitation === "fallback-agent" ? draft.fallbackAgentId : null,
    allowlist: draft.allowlist.map((entry) => ({
      model: entry.model.trim(),
      effort: entry.effort?.trim() ? entry.effort.trim() : null,
      ...entry.whenToUse?.trim() ? { whenToUse: entry.whenToUse.trim() } : {}
    })).filter((entry) => entry.model)
  };
}

// src/settings-panel.tsx
var import_ui = require("@microvac/ui");
var import_jsx_runtime = require("react/jsx-runtime");
var SELECT_CLASS = "h-9 rounded-md border border-input bg-background px-2 text-sm text-foreground";
function TaskRoutingSettingsPanel() {
  const { companyId } = (0, import_ui.useSelectedCompany)();
  const queryClient = (0, import_ui.useQueryClient)();
  const toast = (0, import_ui.useToast)();
  const query = (0, import_ui.useQuery)({
    queryKey: ["microvac", "task-routing", companyId],
    queryFn: () => import_ui.api.get(settingsPath(companyId)),
    enabled: Boolean(companyId)
  });
  const agentsQuery = (0, import_ui.useQuery)({
    queryKey: ["microvac", "task-routing", "agents", companyId],
    queryFn: () => import_ui.api.get(`/companies/${companyId}/agents`),
    enabled: Boolean(companyId)
  });
  const [draft, setDraft] = (0, import_react.useState)(null);
  const [saving, setSaving] = (0, import_react.useState)(false);
  (0, import_react.useEffect)(() => {
    if (query.data) setDraft(query.data.settings);
  }, [query.data]);
  if (!companyId) return /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { className: "text-sm text-muted-foreground", children: "Select a company to set up task routing." });
  if (query.error) {
    return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("p", { role: "alert", className: "text-sm text-destructive", children: [
      "Task routing settings could not be loaded: ",
      String(query.error.message ?? query.error)
    ] });
  }
  if (!draft || !query.data) return /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { className: "text-sm text-muted-foreground", children: "Loading task routing settings\u2026" });
  const readOnly = !query.data.canManage;
  const update = (patch) => setDraft({ ...draft, ...patch });
  const updateEntry = (index, patch) => update({ allowlist: draft.allowlist.map((entry, at) => at === index ? { ...entry, ...patch } : entry) });
  const save = async () => {
    setSaving(true);
    try {
      await import_ui.api.put(settingsPath(companyId), cleanSettings(draft));
      await queryClient.invalidateQueries({ queryKey: ["microvac", "task-routing", companyId] });
      toast({ title: "Task routing settings saved", tone: "success" });
    } catch (error) {
      toast({ title: "Task routing settings not saved", body: String(error.message ?? error), tone: "error" });
    } finally {
      setSaving(false);
    }
  };
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("section", { className: "flex flex-col gap-4", "aria-label": "Task routing", children: [
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "flex flex-col gap-1", children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("h3", { className: "text-sm font-medium", children: "Task routing for this company" }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { className: "text-sm text-muted-foreground", children: "Assigns todo tasks created without assignee to an agent from their routing cards (the agent's capabilities), with a project and run settings. Uses this company's decision model." }),
      readOnly ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { className: "text-sm text-muted-foreground", children: "You need the right to manage AI connections to change these settings." }) : null
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(import_ui.Label, { className: "flex items-center gap-2", children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)(import_ui.Checkbox, { checked: draft.enabled, disabled: readOnly, onCheckedChange: (value) => update({ enabled: value === true }) }),
      "Route unassigned tasks"
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(import_ui.Label, { className: "flex items-center gap-2", children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
        import_ui.Checkbox,
        {
          checked: draft.projectRouting,
          disabled: readOnly,
          onCheckedChange: (value) => update({ projectRouting: value === true })
        }
      ),
      "Also choose a project for root tasks without one"
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "flex flex-wrap gap-4", children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(import_ui.Label, { className: "flex flex-col gap-1", children: [
        "Minimum confidence",
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
          import_ui.Input,
          {
            type: "number",
            min: 0,
            max: 1,
            step: 0.05,
            value: draft.minProbability,
            disabled: readOnly,
            onChange: (event) => update({ minProbability: Number(event.target.value) })
          }
        )
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(import_ui.Label, { className: "flex flex-col gap-1", children: [
        "Minimum margin over the next agent",
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
          import_ui.Input,
          {
            type: "number",
            min: 0,
            max: 1,
            step: 0.05,
            value: draft.minMargin,
            disabled: readOnly,
            onChange: (event) => update({ minMargin: Number(event.target.value) })
          }
        )
      ] })
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "flex flex-wrap items-end gap-4", children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(import_ui.Label, { className: "flex flex-col gap-1", children: [
        "When routing hesitates",
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(
          "select",
          {
            className: SELECT_CLASS,
            value: draft.hesitation,
            disabled: readOnly,
            onChange: (event) => update({ hesitation: event.target.value }),
            children: [
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)("option", { value: "decision-card", children: "Ask on the task (top 3 agents)" }),
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)("option", { value: "fallback-agent", children: "Assign a fallback agent" })
            ]
          }
        )
      ] }),
      draft.hesitation === "fallback-agent" ? /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(import_ui.Label, { className: "flex flex-col gap-1", children: [
        "Fallback agent",
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(
          "select",
          {
            className: SELECT_CLASS,
            value: draft.fallbackAgentId ?? "",
            disabled: readOnly,
            onChange: (event) => update({ fallbackAgentId: event.target.value || null }),
            children: [
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)("option", { value: "", children: "Choose an agent" }),
              (agentsQuery.data ?? []).filter((agent) => agent.status !== "terminated").map((agent) => /* @__PURE__ */ (0, import_jsx_runtime.jsx)("option", { value: agent.id, children: agent.name }, agent.id))
            ]
          }
        )
      ] }) : null
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "flex flex-col gap-2", children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("h4", { className: "text-sm font-medium", children: "Model allowlist" }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { className: "text-sm text-muted-foreground", children: "Models and efforts routing may pick, and the only ones agents may set on a task. Empty: routing keeps each agent's model and agents are not limited." }),
      draft.allowlist.map((entry, index) => /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "flex flex-wrap items-center gap-2", "data-testid": "allowlist-row", children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
          import_ui.Input,
          {
            "aria-label": "Model",
            placeholder: "Model",
            value: entry.model,
            disabled: readOnly,
            onChange: (event) => updateEntry(index, { model: event.target.value })
          }
        ),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
          import_ui.Input,
          {
            "aria-label": "Effort",
            placeholder: "Effort (optional)",
            value: entry.effort ?? "",
            disabled: readOnly,
            onChange: (event) => updateEntry(index, { effort: event.target.value })
          }
        ),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
          import_ui.Input,
          {
            "aria-label": "When to use",
            placeholder: "When to use",
            value: entry.whenToUse ?? "",
            disabled: readOnly,
            onChange: (event) => updateEntry(index, { whenToUse: event.target.value })
          }
        ),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
          import_ui.Button,
          {
            variant: "ghost",
            size: "sm",
            disabled: readOnly,
            onClick: () => update({ allowlist: draft.allowlist.filter((_, at) => at !== index) }),
            children: "Remove"
          }
        )
      ] }, index)),
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
        import_ui.Button,
        {
          variant: "outline",
          size: "sm",
          disabled: readOnly,
          onClick: () => update({ allowlist: [...draft.allowlist, { model: "", effort: null }] }),
          children: "Add a model"
        }
      ) })
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "flex items-center justify-end gap-2", children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)(import_ui.Button, { disabled: readOnly || saving, onClick: () => void save(), children: saving ? "Saving\u2026" : "Save task routing" }) })
  ] });
}

// src/client.tsx
var import_jsx_runtime2 = require("react/jsx-runtime");
var name = "@microvac/plugin-task-routing";
var inject = ["slots"];
var PLUGIN_SETTINGS_SLOT = "microvac.plugin-settings";
function SettingsOccupant(props) {
  return props.owner?.context?.pluginName === name ? /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(TaskRoutingSettingsPanel, {}) : null;
}
function apply(ctx) {
  ctx.effect(() => ctx.slots.register({ name: PLUGIN_SETTINGS_SLOT, id: name }, SettingsOccupant), "task-routing: settings panel");
}

    return module.exports;
  },
});
