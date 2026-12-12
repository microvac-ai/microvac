window.__ModuleLoader__.load({
  id: "@microvac/plugin-task-routing",
  factory: (require) => {
    require("@microvac/ui").requireVersion("^1.5.0", "@microvac/plugin-task-routing");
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
  AGENT_SETTINGS_SLOT: () => AGENT_SETTINGS_SLOT,
  AgentSettingsOccupant: () => AgentSettingsOccupant,
  PLUGIN_SETTINGS_SLOT: () => PLUGIN_SETTINGS_SLOT,
  SettingsOccupant: () => SettingsOccupant,
  apply: () => apply,
  inject: () => inject,
  name: () => name
});
module.exports = __toCommonJS(client_exports);

// src/reserved-projects-panel.tsx
var import_react = require("react");

// src/i18n.ts
var import_ui = require("@microvac/ui");

// src/messages.ts
var NAMESPACE = "microvac-task-routing";
var en = {
  selectCompany: "Select a company to set up task routing.",
  loadError: "Task routing settings could not be loaded: {{error}}",
  loading: "Loading task routing settings\u2026",
  saved: "Task routing settings saved",
  notSaved: "Task routing settings not saved",
  section: "Task routing",
  title: "Task routing for this company",
  description: "Assigns todo tasks created without assignee to an agent from their routing cards (the agent's capabilities), with a project and run settings. Uses this company's decision model.",
  readOnly: "You need the right to manage AI connections to change these settings.",
  enabled: "Route unassigned tasks",
  projectRouting: "Also choose a project for root tasks without one",
  routeModelForAssigned: "Also choose the model and effort of tasks created already assigned to an agent, when nobody set them (never the agent)",
  reservedProjects: "Reserved projects: keep agents to the projects set on their page, and let routed agents refuse a task",
  reserved: {
    section: "Reserved projects",
    title: "Reserved projects",
    description: "Projects {{agent}} works on. Task routing sends it neither tasks of other projects nor tasks without project, and agents may not assign it a task of another project. None: any project.",
    disabled: "Reserved projects are off for this company (Settings \u203A Plugins \u203A Task routing).",
    readOnly: "You need the right to manage AI connections to change reserved projects.",
    any: "Any project",
    loadError: "Reserved projects could not be loaded: {{error}}",
    loading: "Loading reserved projects\u2026",
    save: "Save reserved projects",
    saving: "Saving\u2026",
    saved: "Reserved projects saved",
    notSaved: "Reserved projects not saved"
  },
  minProbability: "Minimum confidence",
  minMargin: "Minimum margin over the next agent",
  decisionOrder: "Decision order",
  decisionOrderProjectFirst: "Project first, then the agent among that project's agents",
  decisionOrderTogether: "Project and agent in one call",
  hesitation: "When routing hesitates",
  hesitationCard: "Ask on the task (top 3 agents)",
  hesitationFallback: "Assign a fallback agent",
  fallbackAgent: "Fallback agent",
  chooseAgent: "Choose an agent",
  allowlist: "Model allowlist",
  allowlistHint: "Models and efforts routing may pick, and the only ones agents may set on a task. Empty: routing keeps each agent's model and agents are not limited. A model reserved to some agents is only picked for them, except to rescue a run when every model the agent may use is over its quota.",
  model: "Model",
  effort: "Effort",
  effortPlaceholder: "Effort (optional)",
  whenToUse: "When to use",
  entryAgentsAll: "All agents",
  entryAgentsSome: "{{count}} agent(s) only",
  remove: "Remove",
  addModel: "Add a model",
  saving: "Saving\u2026",
  save: "Save task routing"
};
var fr = {
  selectCompany: "Choisissez une entreprise pour configurer l'aiguillage des t\xE2ches.",
  loadError: "Les r\xE9glages d'aiguillage n'ont pas pu \xEAtre charg\xE9s : {{error}}",
  loading: "Chargement des r\xE9glages d'aiguillage\u2026",
  saved: "R\xE9glages d'aiguillage enregistr\xE9s",
  notSaved: "R\xE9glages d'aiguillage non enregistr\xE9s",
  section: "Aiguillage des t\xE2ches",
  title: "Aiguillage des t\xE2ches de cette entreprise",
  description: "Assigne les t\xE2ches \xE0 faire cr\xE9\xE9es sans responsable \xE0 un agent d'apr\xE8s ses fiches d'aiguillage (ses comp\xE9tences), avec un projet et des r\xE9glages de run. Utilise le mod\xE8le de d\xE9cision de cette entreprise.",
  readOnly: "Il vous faut le droit de g\xE9rer les connexions IA pour modifier ces r\xE9glages.",
  enabled: "Aiguiller les t\xE2ches sans responsable",
  projectRouting: "Choisir aussi un projet pour les t\xE2ches racines qui n'en ont pas",
  routeModelForAssigned: "Choisir aussi le mod\xE8le et l'effort des t\xE2ches cr\xE9\xE9es d\xE9j\xE0 assign\xE9es \xE0 un agent, quand personne ne les a fix\xE9s (jamais l'agent)",
  reservedProjects: "Projets r\xE9serv\xE9s : garder les agents sur les projets choisis sur leur page, et laisser un agent aiguill\xE9 refuser une t\xE2che",
  reserved: {
    section: "Projets r\xE9serv\xE9s",
    title: "Projets r\xE9serv\xE9s",
    description: "Les projets sur lesquels {{agent}} travaille. L'aiguillage ne lui envoie ni t\xE2che d'un autre projet ni t\xE2che sans projet, et aucun agent ne peut lui assigner une t\xE2che d'un autre projet. Aucun : tout projet.",
    disabled: "Les projets r\xE9serv\xE9s sont d\xE9sactiv\xE9s pour cette entreprise (R\xE9glages \u203A Plugins \u203A Aiguillage des t\xE2ches).",
    readOnly: "Il vous faut le droit de g\xE9rer les connexions IA pour modifier les projets r\xE9serv\xE9s.",
    any: "Tout projet",
    loadError: "Les projets r\xE9serv\xE9s n'ont pas pu \xEAtre charg\xE9s : {{error}}",
    loading: "Chargement des projets r\xE9serv\xE9s\u2026",
    save: "Enregistrer les projets r\xE9serv\xE9s",
    saving: "Enregistrement\u2026",
    saved: "Projets r\xE9serv\xE9s enregistr\xE9s",
    notSaved: "Projets r\xE9serv\xE9s non enregistr\xE9s"
  },
  minProbability: "Confiance minimale",
  minMargin: "Marge minimale sur l'agent suivant",
  decisionOrder: "Ordre de d\xE9cision",
  decisionOrderProjectFirst: "Le projet d'abord, puis l'agent parmi ceux du projet",
  decisionOrderTogether: "Projet et agent en un seul appel",
  hesitation: "Quand l'aiguillage h\xE9site",
  hesitationCard: "Demander sur la t\xE2che (3 meilleurs agents)",
  hesitationFallback: "Assigner un agent de repli",
  fallbackAgent: "Agent de repli",
  chooseAgent: "Choisir un agent",
  allowlist: "Mod\xE8les autoris\xE9s",
  allowlistHint: "Les mod\xE8les et niveaux d'effort que l'aiguillage peut choisir, et les seuls que les agents peuvent mettre sur une t\xE2che. Vide : l'aiguillage garde le mod\xE8le de chaque agent et les agents ne sont pas limit\xE9s. Un mod\xE8le r\xE9serv\xE9 \xE0 certains agents n'est choisi que pour eux, sauf en secours quand tous les mod\xE8les permis \xE0 l'agent ont d\xE9pass\xE9 leur quota.",
  model: "Mod\xE8le",
  effort: "Effort",
  effortPlaceholder: "Effort (facultatif)",
  whenToUse: "Quand l'utiliser",
  entryAgentsAll: "Tous les agents",
  entryAgentsSome: "{{count}} agent(s) seulement",
  remove: "Retirer",
  addModel: "Ajouter un mod\xE8le",
  saving: "Enregistrement\u2026",
  save: "Enregistrer l'aiguillage"
};
var messages = { en, fr };

// src/i18n.ts
var t = import_ui.i18n.register(NAMESPACE, messages);
function useT() {
  return import_ui.i18n.useTranslation(NAMESPACE).t;
}

// src/settings-model.ts
function reservedProjectsPath(companyId, agentId) {
  return `${settingsPath(companyId)}/agents/${agentId}/reserved-projects`;
}
function toggleEntryAgent(entry, agentId) {
  const current = entry.agentIds ?? [];
  const agentIds = current.includes(agentId) ? current.filter((id) => id !== agentId) : [...current, agentId];
  const { agentIds: _previous, ...rest } = entry;
  return agentIds.length > 0 ? { ...rest, agentIds } : rest;
}
function toggleProject(projectIds, projectId) {
  return projectIds.includes(projectId) ? projectIds.filter((id) => id !== projectId) : [...projectIds, projectId];
}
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
      ...entry.provider?.trim() ? { provider: entry.provider.trim() } : {},
      ...entry.whenToUse?.trim() ? { whenToUse: entry.whenToUse.trim() } : {},
      ...entry.agentIds && entry.agentIds.length > 0 ? { agentIds: [...new Set(entry.agentIds)] } : {}
    })).filter((entry) => entry.model)
  };
}

// src/reserved-projects-panel.tsx
var import_ui2 = require("@microvac/ui");
var import_jsx_runtime = require("react/jsx-runtime");
function ReservedProjectsPanel({ companyId, agentId, agentName }) {
  const t2 = useT();
  const queryClient = (0, import_ui2.useQueryClient)();
  const toast = (0, import_ui2.useToast)();
  const key = ["microvac", "task-routing", "reserved-projects", companyId, agentId];
  const query = (0, import_ui2.useQuery)({
    queryKey: key,
    queryFn: () => import_ui2.api.get(reservedProjectsPath(companyId, agentId))
  });
  const projectsQuery = (0, import_ui2.useQuery)({
    queryKey: ["microvac", "task-routing", "projects", companyId],
    queryFn: () => import_ui2.api.get(`/companies/${companyId}/projects`)
  });
  const [draft, setDraft] = (0, import_react.useState)(null);
  const [saving, setSaving] = (0, import_react.useState)(false);
  (0, import_react.useEffect)(() => {
    if (query.data) setDraft(query.data.projectIds);
  }, [query.data]);
  const error = query.error ?? projectsQuery.error;
  if (error) {
    return /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { role: "alert", className: "text-sm text-destructive", children: t2("reserved.loadError", { error: String(error.message ?? error) }) });
  }
  if (!draft || !query.data || !projectsQuery.data) return /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { className: "text-sm text-muted-foreground", children: t2("reserved.loading") });
  const readOnly = !query.data.canManage;
  const projects = projectsQuery.data.filter((project) => !project.archivedAt || draft.includes(project.id));
  const dirty = draft.join("\n") !== query.data.projectIds.join("\n");
  const save = async () => {
    setSaving(true);
    try {
      await import_ui2.api.put(reservedProjectsPath(companyId, agentId), { projectIds: draft });
      await queryClient.invalidateQueries({ queryKey: key });
      toast({ title: t2("reserved.saved"), tone: "success" });
    } catch (failure) {
      toast({ title: t2("reserved.notSaved"), body: String(failure.message ?? failure), tone: "error" });
    } finally {
      setSaving(false);
    }
  };
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("section", { className: "flex flex-col gap-3 rounded-lg border border-border p-4", "aria-label": t2("reserved.section"), children: [
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "flex flex-col gap-1", children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("h3", { className: "text-sm font-medium", children: t2("reserved.title") }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { className: "text-sm text-muted-foreground", children: t2("reserved.description", { agent: agentName }) }),
      !query.data.enabled ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { className: "text-sm text-muted-foreground", children: t2("reserved.disabled") }) : null,
      readOnly ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { className: "text-sm text-muted-foreground", children: t2("reserved.readOnly") }) : null
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "flex flex-col gap-2", "data-testid": "reserved-projects", children: [
      projects.map((project) => /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(import_ui2.Label, { className: "flex items-center gap-2", children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
          import_ui2.Checkbox,
          {
            checked: draft.includes(project.id),
            disabled: readOnly,
            onCheckedChange: () => setDraft(toggleProject(draft, project.id))
          }
        ),
        project.name
      ] }, project.id)),
      draft.length === 0 ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { className: "text-sm text-muted-foreground", children: t2("reserved.any") }) : null
    ] }),
    readOnly ? null : /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "flex items-center justify-end gap-2", children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)(import_ui2.Button, { disabled: saving || !dirty, onClick: () => void save(), children: saving ? t2("reserved.saving") : t2("reserved.save") }) })
  ] });
}

// src/settings-panel.tsx
var import_react2 = require("react");
var import_ui3 = require("@microvac/ui");
var import_jsx_runtime2 = require("react/jsx-runtime");
var SELECT_CLASS = "h-9 rounded-md border border-input bg-background px-2 text-sm text-foreground";
function TaskRoutingSettingsPanel() {
  const t2 = useT();
  const { companyId } = (0, import_ui3.useSelectedCompany)();
  const queryClient = (0, import_ui3.useQueryClient)();
  const toast = (0, import_ui3.useToast)();
  const query = (0, import_ui3.useQuery)({
    queryKey: ["microvac", "task-routing", companyId],
    queryFn: () => import_ui3.api.get(settingsPath(companyId)),
    enabled: Boolean(companyId)
  });
  const agentsQuery = (0, import_ui3.useQuery)({
    queryKey: ["microvac", "task-routing", "agents", companyId],
    queryFn: () => import_ui3.api.get(`/companies/${companyId}/agents`),
    enabled: Boolean(companyId)
  });
  const [draft, setDraft] = (0, import_react2.useState)(null);
  const [saving, setSaving] = (0, import_react2.useState)(false);
  (0, import_react2.useEffect)(() => {
    if (query.data) setDraft(query.data.settings);
  }, [query.data]);
  if (!companyId) return /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("p", { className: "text-sm text-muted-foreground", children: t2("selectCompany") });
  if (query.error) {
    return /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("p", { role: "alert", className: "text-sm text-destructive", children: t2("loadError", { error: String(query.error.message ?? query.error) }) });
  }
  if (!draft || !query.data) return /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("p", { className: "text-sm text-muted-foreground", children: t2("loading") });
  const readOnly = !query.data.canManage;
  const activeAgents = (agentsQuery.data ?? []).filter((agent) => agent.status !== "terminated");
  const update = (patch) => setDraft({ ...draft, ...patch });
  const updateEntry = (index, patch) => update({ allowlist: draft.allowlist.map((entry, at) => at === index ? { ...entry, ...patch } : entry) });
  const save = async () => {
    setSaving(true);
    try {
      await import_ui3.api.put(settingsPath(companyId), cleanSettings(draft));
      await queryClient.invalidateQueries({ queryKey: ["microvac", "task-routing", companyId] });
      toast({ title: t2("saved"), tone: "success" });
    } catch (error) {
      toast({ title: t2("notSaved"), body: String(error.message ?? error), tone: "error" });
    } finally {
      setSaving(false);
    }
  };
  return /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("section", { className: "flex flex-col gap-4", "aria-label": t2("section"), children: [
    /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { className: "flex flex-col gap-1", children: [
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("h3", { className: "text-sm font-medium", children: t2("title") }),
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("p", { className: "text-sm text-muted-foreground", children: t2("description") }),
      readOnly ? /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("p", { className: "text-sm text-muted-foreground", children: t2("readOnly") }) : null
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)(import_ui3.Label, { className: "flex items-center gap-2", children: [
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(import_ui3.Checkbox, { checked: draft.enabled, disabled: readOnly, onCheckedChange: (value) => update({ enabled: value === true }) }),
      t2("enabled")
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)(import_ui3.Label, { className: "flex items-center gap-2", children: [
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
        import_ui3.Checkbox,
        {
          checked: draft.projectRouting,
          disabled: readOnly,
          onCheckedChange: (value) => update({ projectRouting: value === true })
        }
      ),
      t2("projectRouting")
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)(import_ui3.Label, { className: "flex items-center gap-2", children: [
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
        import_ui3.Checkbox,
        {
          checked: draft.routeModelForAssigned !== false,
          disabled: readOnly,
          onCheckedChange: (value) => update({ routeModelForAssigned: value === true })
        }
      ),
      t2("routeModelForAssigned")
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)(import_ui3.Label, { className: "flex items-center gap-2", children: [
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
        import_ui3.Checkbox,
        {
          checked: draft.reservedProjects !== false,
          disabled: readOnly,
          onCheckedChange: (value) => update({ reservedProjects: value === true })
        }
      ),
      t2("reservedProjects")
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { className: "flex flex-wrap gap-4", children: [
      /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)(import_ui3.Label, { className: "flex flex-col gap-1", children: [
        t2("minProbability"),
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
          import_ui3.Input,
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
      /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)(import_ui3.Label, { className: "flex flex-col gap-1", children: [
        t2("minMargin"),
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
          import_ui3.Input,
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
    /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)(import_ui3.Label, { className: "flex flex-col gap-1", children: [
      t2("decisionOrder"),
      /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)(
        "select",
        {
          className: SELECT_CLASS,
          value: draft.decisionOrder ?? "project-first",
          disabled: readOnly,
          onChange: (event) => update({ decisionOrder: event.target.value }),
          children: [
            /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("option", { value: "project-first", children: t2("decisionOrderProjectFirst") }),
            /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("option", { value: "together", children: t2("decisionOrderTogether") })
          ]
        }
      )
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { className: "flex flex-wrap items-end gap-4", children: [
      /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)(import_ui3.Label, { className: "flex flex-col gap-1", children: [
        t2("hesitation"),
        /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)(
          "select",
          {
            className: SELECT_CLASS,
            value: draft.hesitation,
            disabled: readOnly,
            onChange: (event) => update({ hesitation: event.target.value }),
            children: [
              /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("option", { value: "decision-card", children: t2("hesitationCard") }),
              /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("option", { value: "fallback-agent", children: t2("hesitationFallback") })
            ]
          }
        )
      ] }),
      draft.hesitation === "fallback-agent" ? /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)(import_ui3.Label, { className: "flex flex-col gap-1", children: [
        t2("fallbackAgent"),
        /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)(
          "select",
          {
            className: SELECT_CLASS,
            value: draft.fallbackAgentId ?? "",
            disabled: readOnly,
            onChange: (event) => update({ fallbackAgentId: event.target.value || null }),
            children: [
              /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("option", { value: "", children: t2("chooseAgent") }),
              (agentsQuery.data ?? []).filter((agent) => agent.status !== "terminated").map((agent) => /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("option", { value: agent.id, children: agent.name }, agent.id))
            ]
          }
        )
      ] }) : null
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { className: "flex flex-col gap-2", children: [
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("h4", { className: "text-sm font-medium", children: t2("allowlist") }),
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("p", { className: "text-sm text-muted-foreground", children: t2("allowlistHint") }),
      draft.allowlist.map((entry, index) => /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { className: "flex flex-wrap items-center gap-2", "data-testid": "allowlist-row", children: [
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
          import_ui3.Input,
          {
            "aria-label": t2("model"),
            placeholder: t2("model"),
            value: entry.model,
            disabled: readOnly,
            onChange: (event) => updateEntry(index, { model: event.target.value })
          }
        ),
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
          import_ui3.Input,
          {
            "aria-label": t2("effort"),
            placeholder: t2("effortPlaceholder"),
            value: entry.effort ?? "",
            disabled: readOnly,
            onChange: (event) => updateEntry(index, { effort: event.target.value })
          }
        ),
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
          import_ui3.Input,
          {
            "aria-label": t2("whenToUse"),
            placeholder: t2("whenToUse"),
            value: entry.whenToUse ?? "",
            disabled: readOnly,
            onChange: (event) => updateEntry(index, { whenToUse: event.target.value })
          }
        ),
        /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("details", { className: "relative text-sm", "data-testid": "allowlist-agents", children: [
          /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("summary", { className: "cursor-pointer select-none text-muted-foreground", children: entry.agentIds && entry.agentIds.length > 0 ? t2("entryAgentsSome", { count: String(entry.agentIds.length) }) : t2("entryAgentsAll") }),
          /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("div", { className: "absolute z-10 mt-1 flex max-h-64 flex-col gap-1 overflow-auto rounded-md border border-border bg-background p-2 shadow", children: activeAgents.map((agent) => /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)(import_ui3.Label, { className: "flex items-center gap-2 whitespace-nowrap", children: [
            /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
              import_ui3.Checkbox,
              {
                checked: entry.agentIds?.includes(agent.id) ?? false,
                disabled: readOnly,
                onCheckedChange: () => update({ allowlist: draft.allowlist.map((row, at) => at === index ? toggleEntryAgent(row, agent.id) : row) })
              }
            ),
            agent.name
          ] }, agent.id)) })
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
          import_ui3.Button,
          {
            variant: "ghost",
            size: "sm",
            disabled: readOnly,
            onClick: () => update({ allowlist: draft.allowlist.filter((_, at) => at !== index) }),
            children: t2("remove")
          }
        )
      ] }, index)),
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("div", { children: /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
        import_ui3.Button,
        {
          variant: "outline",
          size: "sm",
          disabled: readOnly,
          onClick: () => update({ allowlist: [...draft.allowlist, { model: "", effort: null }] }),
          children: t2("addModel")
        }
      ) })
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("div", { className: "flex items-center justify-end gap-2", children: /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(import_ui3.Button, { disabled: readOnly || saving, onClick: () => void save(), children: saving ? t2("saving") : t2("save") }) })
  ] });
}

// src/client.tsx
var import_jsx_runtime3 = require("react/jsx-runtime");
var name = "@microvac/plugin-task-routing";
var inject = ["slots"];
var PLUGIN_SETTINGS_SLOT = "microvac.plugin-settings";
var AGENT_SETTINGS_SLOT = "microvac.agent-settings";
function SettingsOccupant(props) {
  return props.context?.pluginName === name ? /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(TaskRoutingSettingsPanel, {}) : null;
}
function AgentSettingsOccupant(props) {
  const context = props.context;
  if (!context?.companyId || !context.agentId) return null;
  return /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(ReservedProjectsPanel, { companyId: context.companyId, agentId: context.agentId, agentName: context.agentName ?? "" });
}
function apply(ctx) {
  ctx.effect(() => ctx.slots.register({ name: PLUGIN_SETTINGS_SLOT, id: name }, SettingsOccupant), "task-routing: settings panel");
  ctx.effect(
    () => ctx.slots.register({ name: AGENT_SETTINGS_SLOT, id: name }, AgentSettingsOccupant),
    "task-routing: reserved projects panel"
  );
}

    return module.exports;
  },
});
