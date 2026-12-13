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
    findings: "Findings",
    licenses: {
      title: "Licenses and provenance",
      summary: "Archify 3.3.5 is distributed under Apache-2.0 (with MIT-licensed portions and third-party dependencies); full inventory, notices and unresolved items:",
      link: "doc/archify-distribution/README.md"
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
    findings: "Constats",
    licenses: {
      title: "Licences et provenance",
      summary: "Archify 3.3.5 est distribu\xE9 sous Apache-2.0 (avec des portions sous licence MIT et des d\xE9pendances tierces) ; inventaire complet, notices et \xE9l\xE9ments non r\xE9solus :",
      link: "doc/archify-distribution/README.md"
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
var LICENSE_DOC_URL = "https://github.com/microvac-ai/microvac/blob/rc/doc/archify-distribution/README.md";
var reportsKey = (companyId) => ["microvac-archify", companyId];
var reportsPath = (companyId) => `/companies/${companyId}/archify/reports`;
function errorText(error) {
  return error instanceof Error ? error.message : String(error);
}
function ReportRow({ report }) {
  const t2 = useT();
  return /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("li", { "data-archify-report": report.id, className: "rounded-md border border-border p-3", children: [
    /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { className: "flex flex-wrap items-center gap-2", children: [
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(import_ui2.Badge, { variant: report.ok ? "default" : "secondary", children: report.ok ? t2("page.statusOk") : t2("page.statusRefused") }),
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("span", { className: "text-xs text-muted-foreground", children: (0, import_ui2.relativeTime)(report.analyzedAt) }),
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("span", { className: "font-mono text-xs text-muted-foreground", children: report.archifyVersion })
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
  const [running, setRunning] = (0, import_react.useState)(false);
  const [actionError, setActionError] = (0, import_react.useState)(null);
  const query = (0, import_ui2.useQuery)({
    queryKey: reportsKey(companyId),
    queryFn: () => import_ui2.api.get(reportsPath(companyId)),
    enabled: Boolean(companyId)
  });
  if (!companyId) return /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("p", { className: "p-6 text-sm text-muted-foreground", children: t2("page.selectCompany") });
  const runAnalysis = async () => {
    setRunning(true);
    setActionError(null);
    try {
      await import_ui2.api.post(reportsPath(companyId), {});
      await queryClient.invalidateQueries({ queryKey: reportsKey(companyId) });
      toast({ title: t2("page.title"), tone: "success" });
    } catch (error) {
      const refusal = error?.body;
      const detail = refusal?.detail ?? errorText(error);
      setActionError(t2("error.generic", { error: detail }));
      toast({ title: t2("error.title"), body: detail, tone: "error" });
    } finally {
      setRunning(false);
    }
  };
  return /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { className: "space-y-4 p-6", children: [
    /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { className: "flex items-center justify-between", children: [
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("h1", { className: "text-lg font-semibold", children: t2("page.title") }),
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(import_ui2.Button, { size: "sm", disabled: running, onClick: runAnalysis, children: running ? t2("page.running") : t2("page.runAnalysis") })
    ] }),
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
      query.isPending ? /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("p", { className: "text-sm text-muted-foreground", children: t2("page.loading") }) : query.error ? /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("p", { role: "alert", className: "text-sm text-destructive", children: t2("page.loadError", { error: errorText(query.error) }) }) : !query.data?.reports.length ? /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("p", { className: "text-sm text-muted-foreground", children: t2("page.empty") }) : /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("ul", { className: "space-y-2", children: query.data.reports.map((report) => /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(ReportRow, { report }, report.id)) })
    ] })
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
