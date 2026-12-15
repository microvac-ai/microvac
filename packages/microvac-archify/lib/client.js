window.__ModuleLoader__.load({
  id: "@microvac/plugin-archify",
  factory: (require) => {
    require("@microvac/ui").requireVersion("^1.5.0", "@microvac/plugin-archify");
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

// src/i18n.ts
var import_ui = require("@microvac/ui");

// src/messages.ts
var NAMESPACE = "microvac-archify";
var en = {
  nav: { archify: "Archify" },
  page: {
    title: "Archify",
    selectCompany: "Select a company to see its Archify reports.",
    loading: "Loading reports\u2026",
    loadError: "Reports could not load: {{error}}",
    retry: "Retry",
    project: "Project",
    selectProject: "Select a project\u2026",
    workspace: "Workspace",
    selectWorkspace: "Select a workspace\u2026",
    noWorkspace: "This project has no workspace with a local git checkout yet.",
    runAnalysis: "Run a new analysis",
    running: "Analysis running\u2026",
    empty: "No analysis yet.",
    provenance: "Provenance",
    repository: "Repository",
    commit: "Commit analyzed",
    commitUnknown: "unknown (not a git checkout)",
    archifyVersion: "Archify version",
    analyzedAt: "Analyzed at",
    status: "Status",
    statusOk: "Succeeded",
    statusRefused: "Refused",
    refusalReason: "Reason: {{reason}}",
    viewDiagram: "View diagram",
    diagramLoading: "Loading diagram\u2026",
    diagramLoadError: "The diagram could not load: {{error}}",
    close: "Close",
    licenses: {
      title: "Licenses and provenance",
      summary: "Archify 3.3.5 is distributed under Apache-2.0 (with MIT-licensed portions and third-party dependencies); full inventory, notices and unresolved items:",
      link: "server/doc/archify-distribution/README.md"
    }
  },
  error: {
    title: "Archify analysis refused",
    generic: "The analysis request failed: {{error}}"
  }
};
var fr = {
  nav: { archify: "Archify" },
  page: {
    title: "Archify",
    selectCompany: "Choisissez une entreprise pour voir ses rapports Archify.",
    loading: "Chargement des rapports\u2026",
    loadError: "Les rapports n'ont pas pu \xEAtre charg\xE9s : {{error}}",
    retry: "R\xE9essayer",
    project: "Projet",
    selectProject: "Choisir un projet\u2026",
    workspace: "Espace de travail",
    selectWorkspace: "Choisir un espace de travail\u2026",
    noWorkspace: "Ce projet n'a pas encore d'espace de travail avec un d\xE9p\xF4t git local.",
    runAnalysis: "Lancer une nouvelle analyse",
    running: "Analyse en cours\u2026",
    empty: "Aucune analyse pour l'instant.",
    provenance: "Provenance",
    repository: "D\xE9p\xF4t",
    commit: "Commit analys\xE9",
    commitUnknown: "inconnu (pas un d\xE9p\xF4t git)",
    archifyVersion: "Version d'Archify",
    analyzedAt: "Analys\xE9 le",
    status: "Statut",
    statusOk: "R\xE9ussi",
    statusRefused: "Refus\xE9",
    refusalReason: "Raison : {{reason}}",
    viewDiagram: "Voir le diagramme",
    diagramLoading: "Chargement du diagramme\u2026",
    diagramLoadError: "Le diagramme n'a pas pu \xEAtre charg\xE9 : {{error}}",
    close: "Fermer",
    licenses: {
      title: "Licences et provenance",
      summary: "Archify 3.3.5 est distribu\xE9 sous Apache-2.0 (avec des portions sous licence MIT et des d\xE9pendances tierces) ; inventaire complet, notices et \xE9l\xE9ments non r\xE9solus :",
      link: "server/doc/archify-distribution/README.md"
    }
  },
  error: {
    title: "Analyse Archify refus\xE9e",
    generic: "La demande d'analyse a \xE9chou\xE9 : {{error}}"
  }
};
var messages = { en, fr };

// src/i18n.ts
var t = import_ui.i18n.register(NAMESPACE, messages);
function useT() {
  return import_ui.i18n.useTranslation(NAMESPACE).t;
}

// src/icon.tsx
var import_jsx_runtime = require("react/jsx-runtime");
function ArchifyIcon({ className }) {
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(
    "svg",
    {
      className,
      viewBox: "0 0 24 24",
      fill: "none",
      stroke: "currentColor",
      strokeWidth: 2,
      strokeLinecap: "round",
      strokeLinejoin: "round",
      "aria-hidden": "true",
      children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("rect", { x: "3", y: "3", width: "10", height: "7", rx: "1" }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("rect", { x: "3", y: "13", width: "10", height: "7", rx: "1" }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("circle", { cx: "18", cy: "17", r: "3" }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("path", { d: "m20.5 19.5 2 2" })
      ]
    }
  );
}

// src/page.tsx
var import_react = require("react");
var import_ui2 = require("@microvac/ui");
var import_jsx_runtime2 = require("react/jsx-runtime");
var LICENSE_DOC_URL = "https://github.com/microvac-ai/microvac/blob/rc/server/doc/archify-distribution/README.md";
var reportsKey = (companyId) => ["microvac-archify", "reports", companyId];
var reportsPath = (companyId) => `/companies/${companyId}/archify/reports`;
var reportPath = (companyId, reportId) => `/companies/${companyId}/archify/reports/${reportId}`;
var projectsKey = (companyId) => ["microvac-archify", "projects", companyId];
var projectsPath = (companyId) => `/companies/${companyId}/projects`;
var workspacesKey = (projectId) => ["microvac-archify", "workspaces", projectId];
var workspacesPath = (projectId) => `/projects/${projectId}/workspaces`;
function errorText(error) {
  return error instanceof Error ? error.message : String(error);
}
function DiagramModal({ companyId, reportId, onClose }) {
  const t2 = useT();
  const query = (0, import_ui2.useQuery)({
    queryKey: ["microvac-archify", "report", companyId, reportId],
    queryFn: () => import_ui2.api.get(reportPath(companyId, reportId))
  });
  return /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("div", { className: "fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4", children: /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { className: "flex h-[85vh] w-full max-w-5xl flex-col rounded-lg bg-background shadow-lg", children: [
    /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { className: "flex items-center justify-between border-b border-border p-3", children: [
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("h2", { className: "text-sm font-semibold", children: t2("page.title") }),
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(import_ui2.Button, { size: "sm", variant: "secondary", onClick: onClose, children: t2("page.close") })
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("div", { className: "flex-1 overflow-hidden", children: query.isPending ? /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("p", { className: "p-4 text-sm text-muted-foreground", children: t2("page.diagramLoading") }) : query.error ? /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("p", { role: "alert", className: "p-4 text-sm text-destructive", children: t2("page.diagramLoadError", { error: errorText(query.error) }) }) : query.data?.html ? /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("iframe", { title: "archify-diagram", srcDoc: query.data.html, className: "h-full w-full border-0" }) : null })
  ] }) });
}
function ReportRow({ companyId, report, onView }) {
  const t2 = useT();
  return /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("li", { "data-archify-report": report.id, className: "rounded-md border border-border p-3", children: [
    /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { className: "flex flex-wrap items-center gap-2", children: [
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(import_ui2.Badge, { variant: report.ok ? "default" : "secondary", children: report.ok ? t2("page.statusOk") : t2("page.statusRefused") }),
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("span", { className: "text-xs text-muted-foreground", children: (0, import_ui2.relativeTime)(report.analyzedAt) }),
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("span", { className: "font-mono text-xs text-muted-foreground", children: report.archifyVersion }),
      report.ok ? /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(import_ui2.Button, { size: "sm", variant: "secondary", onClick: () => onView(report.id), children: t2("page.viewDiagram") }) : null
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("dl", { className: "mt-2 grid gap-1 text-sm sm:grid-cols-2", children: [
      /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { children: [
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("dt", { className: "text-xs text-muted-foreground", children: t2("page.repository") }),
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("dd", { className: "font-mono text-xs", children: report.repository })
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { children: [
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("dt", { className: "text-xs text-muted-foreground", children: t2("page.commit") }),
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("dd", { className: "font-mono text-xs", children: report.commitSha ?? t2("page.commitUnknown") })
      ] })
    ] }),
    !report.ok ? /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("p", { role: "alert", className: "mt-2 text-sm text-destructive", children: t2("page.refusalReason", { reason: report.refusalReason }) }) : null
  ] });
}
function ArchifyPage() {
  const t2 = useT();
  const { companyId } = (0, import_ui2.useSelectedCompany)();
  const queryClient = (0, import_ui2.useQueryClient)();
  const toast = (0, import_ui2.useToast)();
  const [projectId, setProjectId] = (0, import_react.useState)(null);
  const [workspaceId, setWorkspaceId] = (0, import_react.useState)(null);
  const [running, setRunning] = (0, import_react.useState)(false);
  const [actionError, setActionError] = (0, import_react.useState)(null);
  const [viewingReportId, setViewingReportId] = (0, import_react.useState)(null);
  const projectsQuery = (0, import_ui2.useQuery)({
    queryKey: projectsKey(companyId),
    queryFn: () => import_ui2.api.get(projectsPath(companyId)),
    enabled: Boolean(companyId)
  });
  const workspacesQuery = (0, import_ui2.useQuery)({
    queryKey: workspacesKey(projectId),
    queryFn: () => import_ui2.api.get(workspacesPath(projectId)),
    enabled: Boolean(projectId)
  });
  const reportsQuery = (0, import_ui2.useQuery)({
    queryKey: reportsKey(companyId),
    queryFn: () => import_ui2.api.get(reportsPath(companyId)),
    enabled: Boolean(companyId)
  });
  (0, import_react.useEffect)(() => {
    setWorkspaceId(null);
  }, [projectId]);
  (0, import_react.useEffect)(() => {
    const first = workspacesQuery.data?.find((workspace) => workspace.cwd);
    if (first) setWorkspaceId(first.id);
  }, [workspacesQuery.data]);
  if (!companyId) return /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("p", { className: "p-6 text-sm text-muted-foreground", children: t2("page.selectCompany") });
  const workspacesWithCheckout = workspacesQuery.data?.filter((workspace) => workspace.cwd) ?? [];
  const runAnalysis = async () => {
    if (!workspaceId) return;
    setRunning(true);
    setActionError(null);
    try {
      await import_ui2.api.post(reportsPath(companyId), { projectWorkspaceId: workspaceId });
      await queryClient.invalidateQueries({ queryKey: reportsKey(companyId) });
      toast({ title: t2("page.title"), tone: "success" });
    } catch (error) {
      const refusal = error?.body;
      const detail = refusal?.reason ?? errorText(error);
      setActionError(t2("error.generic", { error: detail }));
      toast({ title: t2("error.title"), body: detail, tone: "error" });
    } finally {
      setRunning(false);
    }
  };
  return /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { className: "space-y-4 p-6", children: [
    /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { className: "flex flex-wrap items-center justify-between gap-2", children: [
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("h1", { className: "text-lg font-semibold", children: t2("page.title") }),
      /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { className: "flex flex-wrap items-center gap-2", children: [
        /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)(
          "select",
          {
            "aria-label": t2("page.project"),
            className: "rounded-md border border-border bg-background px-2 py-1 text-sm",
            value: projectId ?? "",
            onChange: (event) => setProjectId(event.target.value || null),
            children: [
              /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("option", { value: "", children: t2("page.selectProject") }),
              (projectsQuery.data ?? []).map((project) => /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("option", { value: project.id, children: project.name }, project.id))
            ]
          }
        ),
        projectId ? /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)(
          "select",
          {
            "aria-label": t2("page.workspace"),
            className: "rounded-md border border-border bg-background px-2 py-1 text-sm",
            value: workspaceId ?? "",
            onChange: (event) => setWorkspaceId(event.target.value || null),
            children: [
              /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("option", { value: "", children: t2("page.selectWorkspace") }),
              workspacesWithCheckout.map((workspace) => /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("option", { value: workspace.id, children: workspace.name }, workspace.id))
            ]
          }
        ) : null,
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(import_ui2.Button, { size: "sm", disabled: running || !workspaceId, onClick: runAnalysis, children: running ? t2("page.running") : t2("page.runAnalysis") })
      ] })
    ] }),
    projectId && !workspacesQuery.isPending && workspacesWithCheckout.length === 0 ? /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("p", { className: "text-sm text-muted-foreground", children: t2("page.noWorkspace") }) : null,
    actionError ? /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("p", { role: "alert", className: "text-sm text-destructive", children: actionError }) : null,
    /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("section", { className: "rounded-lg border border-border bg-card p-4", children: [
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("h2", { className: "mb-2 text-sm font-semibold", children: t2("page.licenses.title") }),
      /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("p", { className: "text-sm text-muted-foreground", children: [
        t2("page.licenses.summary"),
        " ",
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("a", { href: LICENSE_DOC_URL, target: "_blank", rel: "noreferrer", className: (0, import_ui2.cn)("underline"), children: t2("page.licenses.link") })
      ] })
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("section", { className: "rounded-lg border border-border bg-card p-4", children: [
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("h2", { className: "mb-3 text-sm font-semibold", children: t2("page.provenance") }),
      reportsQuery.isPending ? /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("p", { className: "text-sm text-muted-foreground", children: t2("page.loading") }) : reportsQuery.error ? /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("p", { role: "alert", className: "text-sm text-destructive", children: t2("page.loadError", { error: errorText(reportsQuery.error) }) }) : !reportsQuery.data?.reports.length ? /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("p", { className: "text-sm text-muted-foreground", children: t2("page.empty") }) : /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("ul", { className: "space-y-2", children: reportsQuery.data.reports.map((report) => /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(ReportRow, { companyId, report, onView: setViewingReportId }, report.id)) })
    ] }),
    viewingReportId ? /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(DiagramModal, { companyId, reportId: viewingReportId, onClose: () => setViewingReportId(null) }) : null
  ] });
}

// src/client.tsx
var name = "@microvac/plugin-archify";
var inject = ["pages"];
function apply(ctx) {
  ctx.pages.provide("archify", {
    id: name,
    component: ArchifyPage,
    navigation: { label: () => t("nav.archify"), icon: ArchifyIcon, to: "/archify" }
  });
}

    return module.exports;
  },
});
