window.__ModuleLoader__.load({
  id: "@microvac/plugin-floorplan",
  factory: (require) => {
    require("@microvac/ui").requireVersion("^1.5.0", "@microvac/plugin-floorplan");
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
  TOOLBAR_BUTTON_SLOT: () => TOOLBAR_BUTTON_SLOT,
  apply: () => apply,
  inject: () => inject,
  name: () => name
});
module.exports = __toCommonJS(client_exports);

// src/i18n.ts
var import_ui = require("@microvac/ui");

// src/messages.ts
var NAMESPACE = "microvac-floorplan";
var en = {
  nav: { floorplan: "Floorplan" },
  page: {
    title: "Floorplan",
    selectCompany: "Select a company to run Floorplan on one of its projects.",
    projectLabel: "Project",
    selectProject: "Select a project\u2026",
    noProjects: "This company has no projects yet.",
    loadingProjects: "Loading projects\u2026",
    loadProjectsError: "Projects could not load: {{error}}",
    selectProjectPrompt: "Choose a project to see or run its Floorplan map.",
    runFloorplan: "Run Floorplan",
    running: "Running Floorplan\u2026",
    loading: "Loading reports\u2026",
    loadError: "Reports could not load: {{error}}",
    empty: "No Floorplan map yet for this project.",
    provenance: "Provenance",
    repository: "Repository",
    commit: "Commit mapped",
    commitUnknown: "unknown (not a git checkout)",
    floorplanVersion: "Floorplan version",
    generatedAt: "Generated at",
    statusOk: "Succeeded",
    statusRefused: "Refused",
    refusalReason: "Reason: {{reason}}",
    map: "Map",
    viewMap: "View map",
    mapLoading: "Loading map\u2026",
    mapLoadError: "The map could not load: {{error}}",
    backToList: "\u2190 All maps",
    openNewTab: "Open in a new tab"
  },
  project: {
    latestReport: "Latest Floorplan map"
  },
  error: {
    title: "Floorplan generation refused",
    generic: "The Floorplan request failed: {{error}}"
  }
};
var fr = {
  nav: { floorplan: "Floorplan" },
  page: {
    title: "Floorplan",
    selectCompany: "Choisissez une entreprise pour lancer Floorplan sur un de ses projets.",
    projectLabel: "Projet",
    selectProject: "Choisissez un projet\u2026",
    noProjects: "Cette entreprise n'a pas encore de projet.",
    loadingProjects: "Chargement des projets\u2026",
    loadProjectsError: "Les projets n'ont pas pu \xEAtre charg\xE9s : {{error}}",
    selectProjectPrompt: "Choisissez un projet pour voir ou lancer sa carte Floorplan.",
    runFloorplan: "Lancer Floorplan",
    running: "Floorplan en cours\u2026",
    loading: "Chargement des rapports\u2026",
    loadError: "Les rapports n'ont pas pu \xEAtre charg\xE9s : {{error}}",
    empty: "Aucune carte Floorplan pour l'instant sur ce projet.",
    provenance: "Provenance",
    repository: "D\xE9p\xF4t",
    commit: "Commit cartographi\xE9",
    commitUnknown: "inconnu (pas un d\xE9p\xF4t git)",
    floorplanVersion: "Version de Floorplan",
    generatedAt: "G\xE9n\xE9r\xE9 le",
    statusOk: "R\xE9ussi",
    statusRefused: "Refus\xE9",
    refusalReason: "Raison : {{reason}}",
    map: "Carte",
    viewMap: "Voir la carte",
    mapLoading: "Chargement de la carte\u2026",
    mapLoadError: "La carte n'a pas pu \xEAtre charg\xE9e : {{error}}",
    backToList: "\u2190 Toutes les cartes",
    openNewTab: "Ouvrir dans un nouvel onglet"
  },
  project: {
    latestReport: "Dernier plan Floorplan"
  },
  error: {
    title: "G\xE9n\xE9ration Floorplan refus\xE9e",
    generic: "La demande Floorplan a \xE9chou\xE9 : {{error}}"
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
function FloorplanIcon({ className }) {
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
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("path", { d: "M3 6l6-3 6 3 6-3v15l-6 3-6-3-6 3V6z" }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("path", { d: "M9 3v15" }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("path", { d: "M15 6v15" })
      ]
    }
  );
}

// src/page.tsx
var import_react = require("react");
var import_ui3 = require("@microvac/ui");

// src/link.tsx
var import_ui2 = require("@microvac/ui");
var import_jsx_runtime2 = require("react/jsx-runtime");
function boardHref(prefix, path) {
  return prefix ? `/${prefix}${path}` : path;
}
function reportRoute(reportId) {
  return `/floorplan/reports/${encodeURIComponent(reportId)}`;
}
function useRouteReportId() {
  const match = /\/floorplan\/reports\/([^/?#]+)/.exec((0, import_ui2.useLocation)().pathname);
  if (!match) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return null;
  }
}
function NewTabLink({ to, label, className }) {
  return /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(import_ui2.Link, { to, target: "_blank", rel: "noopener", "aria-label": label, title: label, className, children: /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("svg", { "aria-hidden": "true", viewBox: "0 0 16 16", width: "14", height: "14", fill: "none", stroke: "currentColor", strokeWidth: "1.5", children: /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("path", { d: "M9 2.5h4.5V7M13.5 2.5 7 9M6 3.5H3.5a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1V10" }) }) });
}

// src/page.tsx
var import_jsx_runtime3 = require("react/jsx-runtime");
var projectsPath = (companyId) => `/companies/${companyId}/projects`;
var reportsPath = (companyId, projectId) => `/companies/${companyId}/floorplan/reports?projectId=${encodeURIComponent(projectId)}`;
var generatePath = (companyId) => `/companies/${companyId}/floorplan/reports`;
var reportPath = (companyId, reportId) => `/companies/${companyId}/floorplan/reports/${encodeURIComponent(reportId)}`;
var LIST_ROUTE = "/floorplan";
function errorText(error) {
  return error instanceof Error ? error.message : String(error);
}
function ReportView({ reportId }) {
  const t2 = useT();
  const { companyId } = (0, import_ui3.useSelectedCompany)();
  const query = (0, import_ui3.useQuery)({
    queryKey: ["microvac-floorplan-report", companyId, reportId],
    queryFn: () => import_ui3.api.get(reportPath(companyId, reportId)),
    enabled: Boolean(companyId)
  });
  if (!companyId) return /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("p", { className: "p-6 text-sm text-muted-foreground", children: t2("page.selectCompany") });
  const report = query.data;
  return /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)(
    "div",
    {
      "data-floorplan-report-view": reportId,
      className: "flex h-[calc(100dvh-7rem)] min-h-(--sz-420px) flex-col gap-2 md:h-full md:min-h-0",
      children: [
        /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("div", { className: "flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground", children: [
          /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(import_ui3.Link, { "data-floorplan-back": "", to: LIST_ROUTE, className: "font-medium text-foreground underline", children: t2("page.backToList") }),
          report ? /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)(import_jsx_runtime3.Fragment, { children: [
            /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("span", { className: "font-mono", children: report.repository }),
            /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("span", { className: "font-mono", children: report.commitSha ? report.commitSha.slice(0, 12) : t2("page.commitUnknown") }),
            /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("span", { className: "font-mono", children: report.floorplanVersion }),
            /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("span", { children: (0, import_ui3.relativeTime)(report.generatedAt) })
          ] }) : null,
          /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("span", { className: "ml-auto inline-flex items-center gap-1", children: /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(NewTabLink, { to: reportRoute(reportId), label: t2("page.openNewTab"), className: "text-foreground" }) })
        ] }),
        query.isPending ? /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("p", { className: "text-sm text-muted-foreground", children: t2("page.mapLoading") }) : query.error ? /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("p", { role: "alert", className: "text-sm text-destructive", children: t2("page.mapLoadError", { error: errorText(query.error) }) }) : report && !report.ok ? /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("p", { role: "alert", className: "text-sm text-destructive", children: t2("page.refusalReason", { reason: report.refusalReason }) }) : report?.findings?.html ? /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(
          "iframe",
          {
            title: t2("page.map"),
            "data-floorplan-map": report.id,
            srcDoc: report.findings.html,
            sandbox: "allow-scripts",
            referrerPolicy: "no-referrer",
            allow: "camera 'none'; microphone 'none'; geolocation 'none'; clipboard-read 'none'; clipboard-write 'none'",
            className: "min-h-0 w-full flex-1 rounded-md border border-border"
          }
        ) : null
      ]
    }
  );
}
function ReportCard({ report }) {
  const t2 = useT();
  return /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("div", { "data-floorplan-report": report.id, className: "space-y-3 rounded-md border border-border p-3", children: [
    /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("div", { className: "flex flex-wrap items-center gap-2", children: [
      /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(import_ui3.Badge, { variant: report.ok ? "default" : "secondary", children: report.ok ? t2("page.statusOk") : t2("page.statusRefused") }),
      /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("span", { className: "text-xs text-muted-foreground", children: (0, import_ui3.relativeTime)(report.generatedAt) }),
      /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("span", { className: "font-mono text-xs text-muted-foreground", children: report.floorplanVersion }),
      report.ok ? /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("span", { className: "inline-flex items-center gap-1", children: [
        /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(
          import_ui3.Link,
          {
            "data-floorplan-view-report": report.id,
            to: reportRoute(report.id),
            className: "rounded-md border border-border px-2 py-1 text-xs font-medium hover:bg-accent",
            children: t2("page.viewMap")
          }
        ),
        /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(NewTabLink, { to: reportRoute(report.id), label: t2("page.openNewTab"), className: "text-muted-foreground hover:text-foreground" })
      ] }) : null
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("dl", { className: "grid gap-1 text-sm sm:grid-cols-2", children: [
      /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("div", { children: [
        /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("dt", { className: "text-xs text-muted-foreground", children: t2("page.repository") }),
        /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("dd", { className: "font-mono text-xs", children: report.repository })
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("div", { children: [
        /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("dt", { className: "text-xs text-muted-foreground", children: t2("page.commit") }),
        /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("dd", { className: "font-mono text-xs", children: report.commitSha ?? t2("page.commitUnknown") })
      ] })
    ] }),
    !report.ok ? /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("p", { role: "alert", className: "text-sm text-destructive", children: t2("page.refusalReason", { reason: report.refusalReason }) }) : null
  ] });
}
function FloorplanPage() {
  const reportId = useRouteReportId();
  return reportId ? /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(ReportView, { reportId }) : /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(ReportList, {});
}
function ReportList() {
  const t2 = useT();
  const { companyId } = (0, import_ui3.useSelectedCompany)();
  const queryClient = (0, import_ui3.useQueryClient)();
  const toast = (0, import_ui3.useToast)();
  const [projectId, setProjectId] = (0, import_react.useState)("");
  const [running, setRunning] = (0, import_react.useState)(false);
  const [actionError, setActionError] = (0, import_react.useState)(null);
  const projectsQuery = (0, import_ui3.useQuery)({
    queryKey: ["microvac-floorplan-projects", companyId],
    queryFn: () => import_ui3.api.get(projectsPath(companyId)),
    enabled: Boolean(companyId)
  });
  const reportsKey = ["microvac-floorplan-reports", companyId, projectId];
  const reportsQuery = (0, import_ui3.useQuery)({
    queryKey: reportsKey,
    queryFn: () => import_ui3.api.get(reportsPath(companyId, projectId)),
    enabled: Boolean(companyId) && Boolean(projectId)
  });
  if (!companyId) return /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("p", { className: "p-6 text-sm text-muted-foreground", children: t2("page.selectCompany") });
  const runFloorplan = async () => {
    if (!projectId) return;
    setRunning(true);
    setActionError(null);
    try {
      await import_ui3.api.post(generatePath(companyId), { projectId });
      await queryClient.invalidateQueries({ queryKey: reportsKey });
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
  const reports = reportsQuery.data?.reports ?? [];
  return /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("div", { className: "space-y-4 p-6", children: [
    /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("div", { className: "flex flex-wrap items-center justify-between gap-2", children: [
      /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("h1", { className: "text-lg font-semibold", children: t2("page.title") }),
      /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("div", { className: "flex items-center gap-2", children: [
        /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)(
          "select",
          {
            "aria-label": t2("page.projectLabel"),
            className: "rounded-md border border-border bg-background px-2 py-1 text-sm",
            value: projectId,
            onChange: (event) => setProjectId(event.target.value),
            children: [
              /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("option", { value: "", children: t2("page.selectProject") }),
              (projectsQuery.data ?? []).map((project) => /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("option", { value: project.id, children: project.name }, project.id))
            ]
          }
        ),
        /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(import_ui3.Button, { size: "sm", disabled: running || !projectId, onClick: runFloorplan, children: running ? t2("page.running") : t2("page.runFloorplan") })
      ] })
    ] }),
    actionError ? /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("p", { role: "alert", className: "text-sm text-destructive", children: actionError }) : null,
    projectsQuery.isPending ? /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("p", { className: "text-sm text-muted-foreground", children: t2("page.loadingProjects") }) : projectsQuery.error ? /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("p", { role: "alert", className: "text-sm text-destructive", children: t2("page.loadProjectsError", { error: errorText(projectsQuery.error) }) }) : !projectsQuery.data?.length ? /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("p", { className: "text-sm text-muted-foreground", children: t2("page.noProjects") }) : null,
    /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("section", { className: (0, import_ui3.cn)("rounded-lg border border-border bg-card p-4"), children: [
      /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("h2", { className: "mb-3 text-sm font-semibold", children: t2("page.provenance") }),
      !projectId ? /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("p", { className: "text-sm text-muted-foreground", children: t2("page.selectProjectPrompt") }) : reportsQuery.isPending ? /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("p", { className: "text-sm text-muted-foreground", children: t2("page.loading") }) : reportsQuery.error ? /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("p", { role: "alert", className: "text-sm text-destructive", children: t2("page.loadError", { error: errorText(reportsQuery.error) }) }) : !reports.length ? /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("p", { className: "text-sm text-muted-foreground", children: t2("page.empty") }) : /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("div", { className: "space-y-3", children: reports.map((report) => /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(ReportCard, { report }, report.id)) })
    ] })
  ] });
}

// src/project-shortcut.tsx
var import_ui4 = require("@microvac/ui");
var import_jsx_runtime4 = require("react/jsx-runtime");
function ProjectShortcut({ context }) {
  const toolbar = context ?? {};
  if (toolbar.entityType !== "project" || !toolbar.companyId || !toolbar.projectId) return null;
  return /* @__PURE__ */ (0, import_jsx_runtime4.jsx)(LatestReportLink, { companyId: toolbar.companyId, projectId: toolbar.projectId, prefix: toolbar.companyPrefix });
}
function LatestReportLink({ companyId, projectId, prefix }) {
  const t2 = useT();
  const { company } = (0, import_ui4.useSelectedCompany)();
  const query = (0, import_ui4.useQuery)({
    queryKey: ["microvac-floorplan", "latest-report", companyId, projectId],
    queryFn: () => import_ui4.api.get(`/companies/${companyId}/floorplan/latest-report?projectId=${encodeURIComponent(projectId)}`)
  });
  const report = query.data?.report;
  if (!report) return null;
  return /* @__PURE__ */ (0, import_jsx_runtime4.jsx)(
    "a",
    {
      "data-floorplan-project-shortcut": report.id,
      href: boardHref(prefix ?? company?.issuePrefix, reportRoute(report.id)),
      className: "inline-flex items-center rounded-md border border-border px-2 py-1 text-xs font-medium hover:bg-accent",
      children: t2("project.latestReport")
    }
  );
}

// src/client.tsx
var name = "@microvac/plugin-floorplan";
var inject = ["pages", "slots"];
var TOOLBAR_BUTTON_SLOT = "paperclip.toolbarButton";
function apply(ctx) {
  ctx.pages.provide("floorplan", {
    id: name,
    component: FloorplanPage,
    navigation: { label: () => t("nav.floorplan"), icon: FloorplanIcon, to: "/floorplan" }
  });
  ctx.effect(() => ctx.slots.register({ name: TOOLBAR_BUTTON_SLOT, id: name }, ProjectShortcut), "floorplan: project page shortcut");
}

    return module.exports;
  },
});
