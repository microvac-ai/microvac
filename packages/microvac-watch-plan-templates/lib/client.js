window.__ModuleLoader__.load({
  id: "@microvac/plugin-watch-plan-templates",
  factory: (require) => {
    require("@microvac/ui").requireVersion("^1.10.0", "@microvac/plugin-watch-plan-templates");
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

// src/i18n.ts
var import_ui = require("@microvac/ui");

// src/messages.ts
var NAMESPACE = "microvac-watch-plan-templates";
var en = {
  section: "Watch plan templates",
  title: "Watch plan templates",
  description: "Named, ordered check lists a task arms with just a PR URL (`microvac issue monitor-plan --template`). A project's default template is armed instead of a plain `monitor-pr`. Only the board edits a template directly here; an agent may only propose one through a decision card.",
  selectCompany: "Select a company to edit watch plan templates.",
  project: "Project",
  chooseProject: "Choose a project",
  loadError: "Watch plan templates could not be loaded: {{error}}",
  loading: "Loading watch plan templates\u2026",
  noProjects: "This company has no project yet.",
  noTemplates: "No watch plan template yet for this project.",
  default: "Default",
  setDefault: "Set as default",
  edit: "Edit",
  duplicate: "Duplicate",
  delete: "Delete",
  deleteConfirm: 'Delete the template "{{name}}"? This cannot be undone.',
  newTemplate: "New template",
  checksCount: "{{count}} check(s)",
  name: "Name",
  isDefault: "Default template for this project",
  checks: "Checks",
  addCheck: "Add a check",
  removeCheck: "Remove",
  moveUp: "Move up",
  moveDown: "Move down",
  checkType: "Check type",
  maxAttempts: "Max attempts",
  timeoutAt: "Timeout at (ISO date)",
  workflowName: "Workflow name",
  branch: "Branch",
  appearTimeoutMs: "Appear timeout (ms)",
  completeTimeoutMs: "Complete timeout (ms)",
  intervalMs: "Poll interval (ms)",
  package: "npm package",
  distTag: "Dist tag",
  tagPrefix: "Tag prefix",
  versionTimeoutMs: "Version timeout (ms)",
  url: "URL",
  matchType: "Match type",
  matchLiteral: "Literal",
  matchRegex: "Regular expression",
  matchPattern: "Match pattern",
  matchHeader: "Match header (optional)",
  matchNegate: "Negate (fail when it matches)",
  serviceName: "Service name",
  notes: "Notes (optional)",
  cancel: "Cancel",
  save: "Save template",
  saving: "Saving\u2026",
  saveError: "The template was not saved: {{error}}",
  deleteError: "The template was not deleted: {{error}}",
  checkTypePrCi: "PR CI",
  checkTypePrMerge: "PR merge",
  checkTypeWorkflowOnSha: "Workflow on SHA",
  checkTypeNpmVersion: "npm version",
  checkTypeHttpContentMatch: "HTTP content match",
  checkTypeExternalService: "External service"
};
var fr = {
  section: "Mod\xE8les de watch plan",
  title: "Mod\xE8les de watch plan",
  description: "Listes de checks nomm\xE9es et ordonn\xE9es qu'une t\xE2che arme avec juste une URL de PR (`microvac issue monitor-plan --template`). Le mod\xE8le par d\xE9faut d'un projet est arm\xE9 \xE0 la place d'un simple `monitor-pr`. Seul le board \xE9dite un mod\xE8le directement ici ; un agent ne peut qu'en proposer un via une carte de d\xE9cision.",
  selectCompany: "Choisissez une entreprise pour \xE9diter les mod\xE8les de watch plan.",
  project: "Projet",
  chooseProject: "Choisir un projet",
  loadError: "Les mod\xE8les de watch plan n'ont pas pu \xEAtre charg\xE9s : {{error}}",
  loading: "Chargement des mod\xE8les de watch plan\u2026",
  noProjects: "Cette entreprise n'a pas encore de projet.",
  noTemplates: "Aucun mod\xE8le de watch plan pour ce projet pour l'instant.",
  default: "Par d\xE9faut",
  setDefault: "D\xE9finir par d\xE9faut",
  edit: "Modifier",
  duplicate: "Dupliquer",
  delete: "Supprimer",
  deleteConfirm: "Supprimer le mod\xE8le \xAB {{name}} \xBB ? Cette action est d\xE9finitive.",
  newTemplate: "Nouveau mod\xE8le",
  checksCount: "{{count}} check(s)",
  name: "Nom",
  isDefault: "Mod\xE8le par d\xE9faut pour ce projet",
  checks: "Checks",
  addCheck: "Ajouter un check",
  removeCheck: "Retirer",
  moveUp: "Monter",
  moveDown: "Descendre",
  checkType: "Type de check",
  maxAttempts: "Tentatives max",
  timeoutAt: "Expiration (date ISO)",
  workflowName: "Nom du workflow",
  branch: "Branche",
  appearTimeoutMs: "D\xE9lai d'apparition (ms)",
  completeTimeoutMs: "D\xE9lai de compl\xE9tion (ms)",
  intervalMs: "Intervalle de sondage (ms)",
  package: "Paquet npm",
  distTag: "Dist tag",
  tagPrefix: "Pr\xE9fixe de tag",
  versionTimeoutMs: "D\xE9lai de version (ms)",
  url: "URL",
  matchType: "Type de correspondance",
  matchLiteral: "Litt\xE9ral",
  matchRegex: "Expression r\xE9guli\xE8re",
  matchPattern: "Motif de correspondance",
  matchHeader: "En-t\xEAte \xE0 v\xE9rifier (facultatif)",
  matchNegate: "Inverser (\xE9choue quand \xE7a correspond)",
  serviceName: "Nom du service",
  notes: "Notes (facultatif)",
  cancel: "Annuler",
  save: "Enregistrer le mod\xE8le",
  saving: "Enregistrement\u2026",
  saveError: "Le mod\xE8le n'a pas \xE9t\xE9 enregistr\xE9 : {{error}}",
  deleteError: "Le mod\xE8le n'a pas \xE9t\xE9 supprim\xE9 : {{error}}",
  checkTypePrCi: "CI de PR",
  checkTypePrMerge: "Fusion de PR",
  checkTypeWorkflowOnSha: "Workflow sur un SHA",
  checkTypeNpmVersion: "Version npm",
  checkTypeHttpContentMatch: "Correspondance HTTP",
  checkTypeExternalService: "Service externe"
};
var messages = { en, fr };

// src/i18n.ts
var t = import_ui.i18n.register(NAMESPACE, messages);
function useT() {
  return import_ui.i18n.useTranslation(NAMESPACE).t;
}

// src/template-model.ts
var CHECK_TYPES = [
  "pr_ci",
  "pr_merge",
  "workflow_on_sha",
  "npm_version",
  "http_content_match",
  "external_service"
];
function emptyCheckDraft(type) {
  return {
    type,
    maxAttempts: "",
    timeoutAt: "",
    workflowName: "",
    branch: "",
    appearTimeoutMs: "",
    completeTimeoutMs: "",
    intervalMs: "",
    package: "",
    distTag: "",
    tagPrefix: "",
    versionTimeoutMs: "",
    url: "",
    matchType: "literal",
    matchPattern: "",
    matchHeader: "",
    matchNegate: false,
    serviceName: "",
    notes: ""
  };
}
function parseOptionalInt(value, field) {
  const trimmed = value.trim();
  if (!trimmed) return void 0;
  const parsed = Number(trimmed);
  if (!Number.isInteger(parsed) || parsed <= 0) return { error: `${field} must be a positive whole number` };
  return parsed;
}
function checkDraftToSpec(draft, index) {
  const at = `Check ${index + 1}`;
  switch (draft.type) {
    case "pr_ci": {
      const maxAttempts = parseOptionalInt(draft.maxAttempts, `${at}: max attempts`);
      if (typeof maxAttempts === "object") return maxAttempts;
      const params = {};
      if (maxAttempts !== void 0) params.maxAttempts = maxAttempts;
      if (draft.timeoutAt.trim()) params.timeoutAt = draft.timeoutAt.trim();
      return { type: "pr_ci", params };
    }
    case "pr_merge":
      return { type: "pr_merge", params: {} };
    case "workflow_on_sha": {
      if (!draft.workflowName.trim()) return { error: `${at}: workflow name is required` };
      if (!draft.branch.trim()) return { error: `${at}: branch is required` };
      const appearTimeoutMs = parseOptionalInt(draft.appearTimeoutMs, `${at}: appear timeout`);
      if (typeof appearTimeoutMs === "object") return appearTimeoutMs;
      const completeTimeoutMs = parseOptionalInt(draft.completeTimeoutMs, `${at}: complete timeout`);
      if (typeof completeTimeoutMs === "object") return completeTimeoutMs;
      const intervalMs = parseOptionalInt(draft.intervalMs, `${at}: interval`);
      if (typeof intervalMs === "object") return intervalMs;
      const params = { workflowName: draft.workflowName.trim(), branch: draft.branch.trim() };
      if (appearTimeoutMs !== void 0) params.appearTimeoutMs = appearTimeoutMs;
      if (completeTimeoutMs !== void 0) params.completeTimeoutMs = completeTimeoutMs;
      if (intervalMs !== void 0) params.intervalMs = intervalMs;
      return { type: "workflow_on_sha", params };
    }
    case "npm_version": {
      if (!draft.package.trim()) return { error: `${at}: package is required` };
      if (!draft.distTag.trim()) return { error: `${at}: dist tag is required` };
      const versionTimeoutMs = parseOptionalInt(draft.versionTimeoutMs, `${at}: version timeout`);
      if (typeof versionTimeoutMs === "object") return versionTimeoutMs;
      const intervalMs = parseOptionalInt(draft.intervalMs, `${at}: interval`);
      if (typeof intervalMs === "object") return intervalMs;
      const params = { package: draft.package.trim(), distTag: draft.distTag.trim() };
      if (draft.tagPrefix.trim()) params.tagPrefix = draft.tagPrefix.trim();
      if (versionTimeoutMs !== void 0) params.versionTimeoutMs = versionTimeoutMs;
      if (intervalMs !== void 0) params.intervalMs = intervalMs;
      return { type: "npm_version", params };
    }
    case "http_content_match": {
      if (!draft.url.trim()) return { error: `${at}: URL is required` };
      if (!draft.matchPattern.trim()) return { error: `${at}: match pattern is required` };
      const maxAttempts = parseOptionalInt(draft.maxAttempts, `${at}: max attempts`);
      if (typeof maxAttempts === "object") return maxAttempts;
      const match = { type: draft.matchType, pattern: draft.matchPattern.trim() };
      if (draft.matchHeader.trim()) match.header = draft.matchHeader.trim();
      if (draft.matchNegate) match.negate = true;
      const params = { url: draft.url.trim(), match };
      if (maxAttempts !== void 0) params.maxAttempts = maxAttempts;
      if (draft.timeoutAt.trim()) params.timeoutAt = draft.timeoutAt.trim();
      return { type: "http_content_match", params };
    }
    case "external_service": {
      if (!draft.serviceName.trim()) return { error: `${at}: service name is required` };
      const params = { serviceName: draft.serviceName.trim() };
      if (draft.notes.trim()) params.notes = draft.notes.trim();
      return { type: "external_service", params };
    }
  }
}
function specToCheckDraft(spec) {
  const draft = emptyCheckDraft(spec.type);
  const params = spec.params ?? {};
  const str = (value) => value === void 0 || value === null ? "" : String(value);
  switch (spec.type) {
    case "pr_ci":
      return { ...draft, maxAttempts: str(params.maxAttempts), timeoutAt: str(params.timeoutAt) };
    case "pr_merge":
      return draft;
    case "workflow_on_sha":
      return {
        ...draft,
        workflowName: str(params.workflowName),
        branch: str(params.branch),
        appearTimeoutMs: str(params.appearTimeoutMs),
        completeTimeoutMs: str(params.completeTimeoutMs),
        intervalMs: str(params.intervalMs)
      };
    case "npm_version":
      return {
        ...draft,
        package: str(params.package),
        distTag: str(params.distTag),
        tagPrefix: str(params.tagPrefix),
        versionTimeoutMs: str(params.versionTimeoutMs),
        intervalMs: str(params.intervalMs)
      };
    case "http_content_match": {
      const match = params.match ?? {};
      return {
        ...draft,
        url: str(params.url),
        maxAttempts: str(params.maxAttempts),
        timeoutAt: str(params.timeoutAt),
        matchType: match.type === "regex" ? "regex" : "literal",
        matchPattern: str(match.pattern),
        matchHeader: str(match.header),
        matchNegate: match.negate === true
      };
    }
    case "external_service":
      return { ...draft, serviceName: str(params.serviceName), notes: str(params.notes) };
  }
}
function buildChecksPayload(drafts) {
  if (drafts.length === 0) return { error: "At least one check is required" };
  const checks = [];
  for (const [index, draft] of drafts.entries()) {
    const result = checkDraftToSpec(draft, index);
    if ("error" in result) return result;
    checks.push(result);
  }
  return { checks };
}
function moveCheck(items, index, direction) {
  const target = index + direction;
  if (target < 0 || target >= items.length) return items;
  const next = [...items];
  const [moved] = next.splice(index, 1);
  next.splice(target, 0, moved);
  return next;
}
function templatesPath(projectId) {
  return `/projects/${projectId}/watch-plan-templates`;
}
function templatePath(projectId, templateId) {
  return `${templatesPath(projectId)}/${templateId}`;
}

// src/settings-panel.tsx
var import_ui2 = require("@microvac/ui");
var import_jsx_runtime = require("react/jsx-runtime");
var SELECT_CLASS = "h-9 rounded-md border border-input bg-background px-2 text-sm text-foreground";
function newForm() {
  return { templateId: null, name: "", isDefault: false, checks: [emptyCheckDraft("pr_ci")] };
}
function editForm(template) {
  return {
    templateId: template.id,
    name: template.name,
    isDefault: template.isDefault,
    checks: template.checks.map((check) => specToCheckDraft(check))
  };
}
function checkTypeLabel(t2, type) {
  const key = {
    pr_ci: "checkTypePrCi",
    pr_merge: "checkTypePrMerge",
    workflow_on_sha: "checkTypeWorkflowOnSha",
    npm_version: "checkTypeNpmVersion",
    http_content_match: "checkTypeHttpContentMatch",
    external_service: "checkTypeExternalService"
  }[type];
  return t2(key);
}
function CheckFields({
  draft,
  onChange,
  t: t2
}) {
  const text = (field, label) => /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(import_ui2.Label, { className: "flex flex-col gap-1 text-xs", children: [
    label,
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
      import_ui2.Input,
      {
        value: draft[field],
        onChange: (event) => onChange({ [field]: event.target.value })
      }
    )
  ] });
  switch (draft.type) {
    case "pr_ci":
      return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "flex flex-wrap gap-2", children: [
        text("maxAttempts", t2("maxAttempts")),
        text("timeoutAt", t2("timeoutAt"))
      ] });
    case "pr_merge":
      return null;
    case "workflow_on_sha":
      return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "flex flex-wrap gap-2", children: [
        text("workflowName", t2("workflowName")),
        text("branch", t2("branch")),
        text("appearTimeoutMs", t2("appearTimeoutMs")),
        text("completeTimeoutMs", t2("completeTimeoutMs")),
        text("intervalMs", t2("intervalMs"))
      ] });
    case "npm_version":
      return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "flex flex-wrap gap-2", children: [
        text("package", t2("package")),
        text("distTag", t2("distTag")),
        text("tagPrefix", t2("tagPrefix")),
        text("versionTimeoutMs", t2("versionTimeoutMs")),
        text("intervalMs", t2("intervalMs"))
      ] });
    case "http_content_match":
      return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "flex flex-wrap gap-2", children: [
        text("url", t2("url")),
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(import_ui2.Label, { className: "flex flex-col gap-1 text-xs", children: [
          t2("matchType"),
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(
            "select",
            {
              className: SELECT_CLASS,
              value: draft.matchType,
              onChange: (event) => onChange({ matchType: event.target.value }),
              children: [
                /* @__PURE__ */ (0, import_jsx_runtime.jsx)("option", { value: "literal", children: t2("matchLiteral") }),
                /* @__PURE__ */ (0, import_jsx_runtime.jsx)("option", { value: "regex", children: t2("matchRegex") })
              ]
            }
          )
        ] }),
        text("matchPattern", t2("matchPattern")),
        text("matchHeader", t2("matchHeader")),
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(import_ui2.Label, { className: "flex items-center gap-2 text-xs", children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)(import_ui2.Checkbox, { checked: draft.matchNegate, onCheckedChange: (value) => onChange({ matchNegate: value === true }) }),
          t2("matchNegate")
        ] }),
        text("maxAttempts", t2("maxAttempts")),
        text("timeoutAt", t2("timeoutAt"))
      ] });
    case "external_service":
      return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "flex flex-wrap gap-2", children: [
        text("serviceName", t2("serviceName")),
        text("notes", t2("notes"))
      ] });
  }
}
function TemplateEditor({
  form,
  onChange,
  onCancel,
  onSave,
  saving,
  error,
  t: t2
}) {
  const updateCheck = (index, patch) => onChange({ ...form, checks: form.checks.map((check, at) => at === index ? { ...check, ...patch } : check) });
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("section", { className: "flex flex-col gap-3 rounded-lg border border-border p-4", "data-testid": "template-editor", children: [
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(import_ui2.Label, { className: "flex flex-col gap-1", children: [
      t2("name"),
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)(import_ui2.Input, { value: form.name, onChange: (event) => onChange({ ...form, name: event.target.value }) })
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(import_ui2.Label, { className: "flex items-center gap-2", children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)(import_ui2.Checkbox, { checked: form.isDefault, onCheckedChange: (value) => onChange({ ...form, isDefault: value === true }) }),
      t2("isDefault")
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "flex flex-col gap-2", children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("h4", { className: "text-sm font-medium", children: t2("checks") }),
      form.checks.map((check, index) => /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "flex flex-col gap-2 rounded-md border border-border p-2", "data-testid": "check-row", children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "flex items-center gap-2", children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
            "select",
            {
              className: SELECT_CLASS,
              value: check.type,
              onChange: (event) => updateCheck(index, emptyCheckDraft(event.target.value)),
              children: CHECK_TYPES.map((type) => /* @__PURE__ */ (0, import_jsx_runtime.jsx)("option", { value: type, children: checkTypeLabel(t2, type) }, type))
            }
          ),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)(import_ui2.Button, { variant: "ghost", size: "sm", disabled: index === 0, onClick: () => onChange({ ...form, checks: moveCheck(form.checks, index, -1) }), children: t2("moveUp") }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
            import_ui2.Button,
            {
              variant: "ghost",
              size: "sm",
              disabled: index === form.checks.length - 1,
              onClick: () => onChange({ ...form, checks: moveCheck(form.checks, index, 1) }),
              children: t2("moveDown")
            }
          ),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
            import_ui2.Button,
            {
              variant: "ghost",
              size: "sm",
              onClick: () => onChange({ ...form, checks: form.checks.filter((_, at) => at !== index) }),
              children: t2("removeCheck")
            }
          )
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)(CheckFields, { draft: check, onChange: (patch) => updateCheck(index, patch), t: t2 })
      ] }, index)),
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)(import_ui2.Button, { variant: "outline", size: "sm", onClick: () => onChange({ ...form, checks: [...form.checks, emptyCheckDraft("pr_ci")] }), children: t2("addCheck") }) })
    ] }),
    error ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { role: "alert", className: "text-sm text-destructive", children: error }) : null,
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "flex items-center justify-end gap-2", children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)(import_ui2.Button, { variant: "ghost", disabled: saving, onClick: onCancel, children: t2("cancel") }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)(import_ui2.Button, { disabled: saving, onClick: onSave, children: saving ? t2("saving") : t2("save") })
    ] })
  ] });
}
function WatchPlanTemplatesPanel() {
  const t2 = useT();
  const { companyId } = (0, import_ui2.useSelectedCompany)();
  const queryClient = (0, import_ui2.useQueryClient)();
  const toast = (0, import_ui2.useToast)();
  const [projectId, setProjectId] = (0, import_react.useState)(null);
  const projectsQuery = (0, import_ui2.useQuery)({
    queryKey: ["microvac", "watch-plan-templates", "projects", companyId],
    queryFn: () => import_ui2.api.get(`/companies/${companyId}/projects`),
    enabled: Boolean(companyId)
  });
  const projects = (0, import_react.useMemo)(() => (projectsQuery.data ?? []).filter((project) => !project.archivedAt), [projectsQuery.data]);
  (0, import_react.useEffect)(() => {
    if (!projectId && projects.length > 0) setProjectId(projects[0].id);
  }, [projects, projectId]);
  const templatesKey = ["microvac", "watch-plan-templates", projectId];
  const templatesQuery = (0, import_ui2.useQuery)({
    queryKey: templatesKey,
    queryFn: () => import_ui2.api.get(templatesPath(projectId)),
    enabled: Boolean(projectId)
  });
  const [form, setForm] = (0, import_react.useState)(null);
  const [saving, setSaving] = (0, import_react.useState)(false);
  const [formError, setFormError] = (0, import_react.useState)(null);
  if (!companyId) return /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { className: "text-sm text-muted-foreground", children: t2("selectCompany") });
  if (projectsQuery.error) {
    return /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { role: "alert", className: "text-sm text-destructive", children: t2("loadError", { error: String(projectsQuery.error.message ?? projectsQuery.error) }) });
  }
  if (!projectsQuery.data) return /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { className: "text-sm text-muted-foreground", children: t2("loading") });
  if (projects.length === 0) return /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { className: "text-sm text-muted-foreground", children: t2("noProjects") });
  const save = async () => {
    if (!form || !projectId) return;
    const payload = buildChecksPayload(form.checks);
    if ("error" in payload) {
      setFormError(payload.error);
      return;
    }
    if (!form.name.trim()) {
      setFormError(t2("name"));
      return;
    }
    setSaving(true);
    setFormError(null);
    try {
      const body = { name: form.name.trim(), checks: payload.checks, isDefault: form.isDefault };
      if (form.templateId) await import_ui2.api.patch(templatePath(projectId, form.templateId), body);
      else await import_ui2.api.post(templatesPath(projectId), body);
      await queryClient.invalidateQueries({ queryKey: templatesKey });
      toast({ title: t2("save"), tone: "success" });
      setForm(null);
    } catch (error) {
      setFormError(String(error.message ?? error));
    } finally {
      setSaving(false);
    }
  };
  const setDefault = async (template) => {
    if (!projectId) return;
    try {
      await import_ui2.api.patch(templatePath(projectId, template.id), { isDefault: true });
      await queryClient.invalidateQueries({ queryKey: templatesKey });
      toast({ title: t2("setDefault"), tone: "success" });
    } catch (error) {
      toast({ title: t2("saveError", { error: String(error.message ?? error) }), tone: "error" });
    }
  };
  const remove = async (template) => {
    if (!projectId) return;
    if (!window.confirm(t2("deleteConfirm", { name: template.name }))) return;
    try {
      await import_ui2.api.delete(templatePath(projectId, template.id));
      await queryClient.invalidateQueries({ queryKey: templatesKey });
      toast({ title: t2("delete"), tone: "success" });
    } catch (error) {
      toast({ title: t2("deleteError", { error: String(error.message ?? error) }), tone: "error" });
    }
  };
  const templates = templatesQuery.data?.templates ?? [];
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("section", { className: "flex flex-col gap-4", "aria-label": t2("section"), children: [
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "flex flex-col gap-1", children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("h3", { className: "text-sm font-medium", children: t2("title") }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { className: "text-sm text-muted-foreground", children: t2("description") })
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(import_ui2.Label, { className: "flex flex-col gap-1 max-w-sm", children: [
      t2("project"),
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("select", { className: SELECT_CLASS, value: projectId ?? "", onChange: (event) => {
        setProjectId(event.target.value);
        setForm(null);
      }, children: projects.map((project) => /* @__PURE__ */ (0, import_jsx_runtime.jsx)("option", { value: project.id, children: project.name }, project.id)) })
    ] }),
    templatesQuery.error ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { role: "alert", className: "text-sm text-destructive", children: t2("loadError", { error: String(templatesQuery.error.message ?? templatesQuery.error) }) }) : !templatesQuery.data ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { className: "text-sm text-muted-foreground", children: t2("loading") }) : /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "flex flex-col gap-2", "data-testid": "templates-list", children: [
      templates.length === 0 ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { className: "text-sm text-muted-foreground", children: t2("noTemplates") }) : null,
      templates.map((template) => /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "flex items-center justify-between gap-2 rounded-md border border-border p-3", children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "flex items-center gap-2", children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "text-sm font-medium", children: template.name }),
          template.isDefault ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary", children: t2("default") }) : null,
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "text-xs text-muted-foreground", children: t2("checksCount", { count: String(template.checks.length) }) })
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "flex items-center gap-2", children: [
          !template.isDefault ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)(import_ui2.Button, { variant: "ghost", size: "sm", onClick: () => void setDefault(template), children: t2("setDefault") }) : null,
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)(import_ui2.Button, { variant: "ghost", size: "sm", onClick: () => {
            setForm(editForm(template));
            setFormError(null);
          }, children: t2("edit") }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)(import_ui2.Button, { variant: "ghost", size: "sm", onClick: () => void remove(template), children: t2("delete") })
        ] })
      ] }, template.id))
    ] }),
    form ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
      TemplateEditor,
      {
        form,
        onChange: setForm,
        onCancel: () => setForm(null),
        onSave: () => void save(),
        saving,
        error: formError,
        t: t2
      }
    ) : /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)(import_ui2.Button, { onClick: () => {
      setForm(newForm());
      setFormError(null);
    }, children: t2("newTemplate") }) })
  ] });
}

// src/client.tsx
var import_jsx_runtime2 = require("react/jsx-runtime");
var name = "@microvac/plugin-watch-plan-templates";
var inject = ["slots"];
var PLUGIN_SETTINGS_SLOT = "microvac.plugin-settings";
function SettingsOccupant(props) {
  return props.context?.pluginName === name ? /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(WatchPlanTemplatesPanel, {}) : null;
}
function apply(ctx) {
  ctx.effect(() => ctx.slots.register({ name: PLUGIN_SETTINGS_SLOT, id: name }, SettingsOccupant), "watch-plan-templates: settings panel");
}

    return module.exports;
  },
});
