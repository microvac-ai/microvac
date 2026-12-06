window.__ModuleLoader__.load({
  id: "@microvac/plugin-sales",
  factory: (require) => {
    require("@microvac/ui").requireVersion("^1.5.0", "@microvac/plugin-sales");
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
var NAMESPACE = "microvac-sales";
var en = {
  nav: { sales: "Sales" },
  page: {
    title: "Sales",
    selectCompany: "Select a company to see its sales.",
    loading: "Loading sales\u2026",
    loadError: "Sales could not load: {{error}}",
    retry: "Retry",
    refresh: "Read Gumroad again"
  },
  sales: {
    title: "Sales and revenue",
    unconfigured: "No Gumroad token: add the secret GUMROAD_ACCESS_TOKEN to the company vault to read the sales.",
    error: "Gumroad could not be read: {{error}}",
    empty: "No sale yet.",
    sales: "Sales",
    net: "Net revenue",
    gross: "Gross",
    refunds: "Refunds",
    refunded: "Refunded",
    byProduct: "By product",
    byChannel: "By channel",
    byCampaign: "By campaign",
    otherProducts: "Other products",
    product: "Product",
    channel: "Channel",
    campaign: "Campaign"
  },
  channel: { bluesky: "Bluesky", youtube: "YouTube Shorts", direct: "Direct", other: "Other" },
  quotas: {
    title: "Quotas for {{month}}",
    elevenlabs: "ElevenLabs characters",
    agentRuns: "Sales agent runs",
    noAgent: "Choose the sales agent in the settings to count its runs.",
    level: { ok: "OK", alert: "Alert", exceeded: "Exceeded" }
  },
  mandates: {
    title: "Campaign mandates",
    empty: "No mandate yet.",
    new: "New mandate",
    product: "Product",
    target: "Target",
    offer: "Offer",
    tone: "Tone",
    channels: "Channels and maximum per week",
    calibration: "Calibration: a verdict on each of the first {{count}} contents",
    budget: "Budget: 0 \u20AC",
    create: "Create the draft",
    created: "Mandate drafted",
    issue: "Issue id for the validation card",
    submit: "Ask for validation",
    submitted: "Validation card sent",
    end: "End",
    ended: "Mandate ended",
    published: "{{count}} published",
    calibrationProgress: "Calibration {{done}}/{{size}}",
    verdicts: "{{approved}} approved, {{pending}} pending, {{rejected}} rejected",
    status: {
      draft: "Draft",
      pending_validation: "Awaiting validation",
      active: "Active",
      rejected: "Rejected",
      ended: "Ended"
    }
  },
  publications: {
    title: "Latest publications",
    empty: "Nothing published yet."
  },
  secrets: {
    title: "Vault secrets",
    present: "present",
    missing: "missing"
  },
  settings: {
    title: "Products and quotas",
    name: "Name",
    id: "Id",
    gumroad: "Gumroad product id",
    goal: "Goal id",
    page: "Product page URL",
    utm: "UTM prefix",
    addProduct: "Add a product",
    remove: "Remove",
    elevenlabs: "ElevenLabs characters per month",
    agentRuns: "Sales agent runs per month",
    alertRatio: "Alert ratio",
    salesAgent: "Sales agent id",
    save: "Save",
    saved: "Sales settings saved"
  },
  error: { title: "Sales action failed" }
};
var fr = {
  nav: { sales: "Ventes" },
  page: {
    title: "Ventes",
    selectCompany: "Choisissez une entreprise pour voir ses ventes.",
    loading: "Chargement des ventes\u2026",
    loadError: "Les ventes n'ont pas pu \xEAtre charg\xE9es : {{error}}",
    retry: "R\xE9essayer",
    refresh: "Relire Gumroad"
  },
  sales: {
    title: "Ventes et chiffre d'affaires",
    unconfigured: "Pas de jeton Gumroad : ajoutez le secret GUMROAD_ACCESS_TOKEN au coffre de l'entreprise pour lire les ventes.",
    error: "Gumroad n'a pas pu \xEAtre lu : {{error}}",
    empty: "Aucune vente pour l'instant.",
    sales: "Ventes",
    net: "CA net",
    gross: "Brut",
    refunds: "Remboursements",
    refunded: "Rembours\xE9",
    byProduct: "Par produit",
    byChannel: "Par canal",
    byCampaign: "Par campagne",
    otherProducts: "Autres produits",
    product: "Produit",
    channel: "Canal",
    campaign: "Campagne"
  },
  channel: { bluesky: "Bluesky", youtube: "YouTube Shorts", direct: "Direct", other: "Autre" },
  quotas: {
    title: "Quotas de {{month}}",
    elevenlabs: "Caract\xE8res ElevenLabs",
    agentRuns: "Runs de l'agent commercial",
    noAgent: "Choisissez l'agent commercial dans les r\xE9glages pour compter ses runs.",
    level: { ok: "OK", alert: "Alerte", exceeded: "D\xE9pass\xE9" }
  },
  mandates: {
    title: "Mandats de campagne",
    empty: "Aucun mandat pour l'instant.",
    new: "Nouveau mandat",
    product: "Produit",
    target: "Cible",
    offer: "Offre",
    tone: "Ton",
    channels: "Canaux et maximum par semaine",
    calibration: "Calibrage : un verdict sur chacun des {{count}} premiers contenus",
    budget: "Budget : 0 \u20AC",
    create: "Cr\xE9er le brouillon",
    created: "Mandat r\xE9dig\xE9",
    issue: "Id de l'issue de la carte de validation",
    submit: "Demander la validation",
    submitted: "Carte de validation envoy\xE9e",
    end: "Terminer",
    ended: "Mandat termin\xE9",
    published: "{{count}} publi\xE9s",
    calibrationProgress: "Calibrage {{done}}/{{size}}",
    verdicts: "{{approved}} approuv\xE9s, {{pending}} en attente, {{rejected}} refus\xE9s",
    status: {
      draft: "Brouillon",
      pending_validation: "En attente de validation",
      active: "Actif",
      rejected: "Refus\xE9",
      ended: "Termin\xE9"
    }
  },
  publications: {
    title: "Derni\xE8res publications",
    empty: "Rien de publi\xE9 pour l'instant."
  },
  secrets: {
    title: "Secrets du coffre",
    present: "pr\xE9sent",
    missing: "absent"
  },
  settings: {
    title: "Produits et quotas",
    name: "Nom",
    id: "Id",
    gumroad: "Id produit Gumroad",
    goal: "Id du goal",
    page: "URL de la page produit",
    utm: "Pr\xE9fixe UTM",
    addProduct: "Ajouter un produit",
    remove: "Retirer",
    elevenlabs: "Caract\xE8res ElevenLabs par mois",
    agentRuns: "Runs de l'agent commercial par mois",
    alertRatio: "Seuil d'alerte",
    salesAgent: "Id de l'agent commercial",
    save: "Enregistrer",
    saved: "R\xE9glages des ventes enregistr\xE9s"
  },
  error: { title: "L'action Ventes a \xE9chou\xE9" }
};
var messages = { en, fr };

// src/i18n.ts
var t = import_ui.i18n.register(NAMESPACE, messages);
function useT() {
  return import_ui.i18n.useTranslation(NAMESPACE).t;
}

// src/icon.tsx
var import_jsx_runtime = require("react/jsx-runtime");
function SalesIcon({ className }) {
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
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("path", { d: "M3 3v18h18" }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("path", { d: "m7 15 4-4 3 3 6-6" }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("path", { d: "M16 8h4v4" })
      ]
    }
  );
}

// src/page.tsx
var import_react = require("react");
var import_ui2 = require("@microvac/ui");
var import_jsx_runtime2 = require("react/jsx-runtime");
var CHANNELS = ["bluesky", "youtube"];
var CALIBRATION_SIZE = 5;
var overviewKey = (companyId) => ["microvac-sales", companyId];
var salesPath = (companyId) => `/companies/${companyId}/sales`;
function money(cents, currency, language) {
  const amount = cents / 100;
  if (!currency) return amount.toFixed(2);
  try {
    return new Intl.NumberFormat(language, { style: "currency", currency: currency.toUpperCase() }).format(amount);
  } catch {
    return `${amount.toFixed(2)} ${currency.toUpperCase()}`;
  }
}
function channelLabel(t2, channel) {
  return ["bluesky", "youtube", "direct"].includes(channel) ? t2(`channel.${channel}`) : channel === "other" ? t2("channel.other") : channel;
}
function errorText(error) {
  return error instanceof Error ? error.message : String(error);
}
function Section({ title, children, testId }) {
  return /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("section", { "data-sales-section": testId, className: "rounded-lg border border-border bg-card p-4", children: [
    /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("h2", { className: "mb-3 text-sm font-semibold text-foreground", children: title }),
    children
  ] });
}
function Table({ head, rows }) {
  return /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("table", { className: "w-full text-sm", children: [
    /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("thead", { children: /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("tr", { className: "text-left text-xs text-muted-foreground", children: head.map((cell) => /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("th", { className: "py-1 pr-3 font-medium", children: cell }, cell)) }) }),
    /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("tbody", { children: rows.map((row, index) => /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("tr", { className: "border-t border-border", children: row.map((cell, column) => /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("td", { className: (0, import_ui2.cn)("py-1 pr-3", column > 0 && "tabular-nums"), children: cell }, column)) }, index)) })
  ] });
}
function SalesSection({ overview, language }) {
  const t2 = useT();
  const sales = overview.sales;
  if (sales.state === "unconfigured") {
    return /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(Section, { title: t2("sales.title"), testId: "sales", children: /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("p", { className: "text-sm text-muted-foreground", children: t2("sales.unconfigured") }) });
  }
  if (sales.state === "error") {
    return /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(Section, { title: t2("sales.title"), testId: "sales", children: /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("p", { role: "alert", className: "text-sm text-destructive", children: t2("sales.error", { error: sales.message }) }) });
  }
  const { summary } = sales;
  const fmt = (cents) => money(cents, summary.currency, language);
  if (summary.totals.sales === 0 && summary.totals.refunds === 0) {
    return /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(Section, { title: t2("sales.title"), testId: "sales", children: /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("p", { className: "text-sm text-muted-foreground", children: t2("sales.empty") }) });
  }
  return /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)(Section, { title: t2("sales.title"), testId: "sales", children: [
    /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("dl", { className: "mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4", children: [
      [t2("sales.sales"), String(summary.totals.sales)],
      [t2("sales.net"), fmt(summary.totals.netCents)],
      [t2("sales.gross"), fmt(summary.totals.grossCents)],
      [t2("sales.refunds"), `${summary.totals.refunds} \xB7 ${fmt(summary.totals.refundedCents)}`]
    ].map(([label, value]) => /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { children: [
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("dt", { className: "text-xs text-muted-foreground", children: label }),
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("dd", { className: "text-lg font-semibold tabular-nums", children: value })
    ] }, label)) }),
    /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { className: "grid gap-4 md:grid-cols-2", children: [
      /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { children: [
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("h3", { className: "mb-1 text-xs font-medium text-muted-foreground", children: t2("sales.byProduct") }),
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
          Table,
          {
            head: [t2("sales.product"), t2("sales.sales"), t2("sales.refunds"), t2("sales.net")],
            rows: summary.products.map((row) => [
              row.productId === null ? t2("sales.otherProducts") : row.name,
              row.sales,
              row.refunds,
              fmt(row.netCents)
            ])
          }
        )
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { children: [
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("h3", { className: "mb-1 text-xs font-medium text-muted-foreground", children: t2("sales.byChannel") }),
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
          Table,
          {
            head: [t2("sales.channel"), t2("sales.sales"), t2("sales.refunds"), t2("sales.net")],
            rows: summary.channels.map((row) => [channelLabel(t2, row.channel), row.sales, row.refunds, fmt(row.netCents)])
          }
        )
      ] })
    ] }),
    summary.campaigns.length > 0 ? /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { className: "mt-4", children: [
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("h3", { className: "mb-1 text-xs font-medium text-muted-foreground", children: t2("sales.byCampaign") }),
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
        Table,
        {
          head: [t2("sales.campaign"), t2("sales.sales"), t2("sales.refunds"), t2("sales.net")],
          rows: summary.campaigns.map((row) => [/* @__PURE__ */ (0, import_jsx_runtime2.jsx)("code", { className: "font-mono text-xs", children: row.campaign }, "c"), row.sales, row.refunds, fmt(row.netCents)])
        }
      )
    ] }) : null
  ] });
}
function QuotaBar({ label, status }) {
  const t2 = useT();
  const percent = Math.min(100, Math.round(status.ratio * 100));
  return /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { "data-quota-level": status.level, children: [
    /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { className: "flex items-center justify-between text-sm", children: [
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("span", { children: label }),
      /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("span", { className: "tabular-nums text-muted-foreground", children: [
        status.used,
        "/",
        status.limit,
        " \xB7 ",
        t2(`quotas.level.${status.level}`)
      ] })
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("div", { className: "mt-1 h-1.5 rounded-full bg-muted", role: "progressbar", "aria-valuenow": percent, "aria-valuemin": 0, "aria-valuemax": 100, children: /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
      "div",
      {
        className: (0, import_ui2.cn)("h-1.5 rounded-full", status.level === "ok" ? "bg-primary" : status.level === "alert" ? "bg-(--status-task-todo)" : "bg-destructive"),
        style: { width: `${percent}%` }
      }
    ) })
  ] });
}
function QuotasSection({ overview }) {
  const t2 = useT();
  return /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)(Section, { title: t2("quotas.title", { month: overview.quotas.month }), testId: "quotas", children: [
    /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { className: "grid gap-3 md:grid-cols-2", children: [
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(QuotaBar, { label: t2("quotas.elevenlabs"), status: overview.quotas.elevenlabs }),
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(QuotaBar, { label: t2("quotas.agentRuns"), status: overview.quotas.agentRuns })
    ] }),
    overview.quotas.settings.salesAgentId ? null : /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("p", { className: "mt-2 text-xs text-muted-foreground", children: t2("quotas.noAgent") })
  ] });
}
function MandateRow({ mandate, products, onAction, busy }) {
  const t2 = useT();
  const [issueId, setIssueId] = (0, import_react.useState)(mandate.issueId ?? "");
  const product = products.find((entry) => entry.id === mandate.productId);
  const count = (status) => mandate.verdicts.filter((verdict) => verdict.status === status).length;
  return /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("li", { "data-mandate": mandate.id, className: "border-t border-border py-3 first:border-t-0", children: [
    /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { className: "flex flex-wrap items-center gap-2", children: [
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("span", { className: "font-medium", children: product?.name ?? mandate.productId }),
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(import_ui2.Badge, { variant: mandate.status === "active" ? "default" : "secondary", children: t2(`mandates.status.${mandate.status}`) }),
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("span", { className: "text-xs text-muted-foreground", children: mandate.channels.map((channel) => `${channelLabel(t2, channel)} \u2264 ${mandate.maxPerWeek[channel] ?? 0}`).join(" \xB7 ") }),
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("span", { className: "text-xs text-muted-foreground", children: t2("mandates.published", { count: mandate.published }) }),
      mandate.calibration ? /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("span", { className: "text-xs text-muted-foreground", children: [
        t2("mandates.calibrationProgress", { done: Math.min(mandate.published, mandate.calibrationSize), size: mandate.calibrationSize }),
        " \xB7",
        " ",
        t2("mandates.verdicts", { approved: count("approved"), pending: count("pending"), rejected: count("rejected") })
      ] }) : null
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("p", { className: "mt-1 text-sm text-muted-foreground", children: [
      mandate.target,
      " \u2014 ",
      mandate.offer
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { className: "mt-2 flex flex-wrap items-center gap-2", children: [
      mandate.status === "draft" || mandate.status === "rejected" ? /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)(import_jsx_runtime2.Fragment, { children: [
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
          import_ui2.Input,
          {
            "aria-label": t2("mandates.issue"),
            placeholder: t2("mandates.issue"),
            value: issueId,
            onChange: (event) => setIssueId(event.target.value),
            className: "h-8 max-w-xs font-mono text-xs"
          }
        ),
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
          import_ui2.Button,
          {
            size: "sm",
            disabled: busy || !issueId.trim(),
            onClick: () => onAction(`/mandates/${mandate.id}/submit`, { issueId: issueId.trim() }, t2("mandates.submitted")),
            children: t2("mandates.submit")
          }
        )
      ] }) : null,
      mandate.status !== "ended" ? /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(import_ui2.Button, { size: "sm", variant: "outline", disabled: busy, onClick: () => onAction(`/mandates/${mandate.id}/end`, {}, t2("mandates.ended")), children: t2("mandates.end") }) : null
    ] })
  ] });
}
function NewMandateForm({ products, onCreate, busy }) {
  const t2 = useT();
  const [productId, setProductId] = (0, import_react.useState)(products[0]?.id ?? "");
  const [target, setTarget] = (0, import_react.useState)("");
  const [offer, setOffer] = (0, import_react.useState)("");
  const [tone, setTone] = (0, import_react.useState)("");
  const [volume, setVolume] = (0, import_react.useState)({ bluesky: 3, youtube: 3 });
  const [channels, setChannels] = (0, import_react.useState)(["bluesky", "youtube"]);
  const [calibration, setCalibration] = (0, import_react.useState)(true);
  const valid = productId && target.trim() && offer.trim() && tone.trim() && channels.length > 0;
  return /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)(
    "form",
    {
      "data-sales-form": "mandate",
      className: "mt-4 grid gap-3 border-t border-border pt-4",
      onSubmit: (event) => {
        event.preventDefault();
        if (!valid) return;
        onCreate({
          productId,
          target: target.trim(),
          offer: offer.trim(),
          tone: tone.trim(),
          channels,
          maxPerWeek: Object.fromEntries(channels.map((channel) => [channel, volume[channel] ?? 0])),
          calibration
        });
      },
      children: [
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("h3", { className: "text-sm font-medium", children: t2("mandates.new") }),
        /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)(import_ui2.Label, { className: "grid gap-1 text-sm", children: [
          t2("mandates.product"),
          /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
            "select",
            {
              className: "h-9 rounded-md border border-input bg-background px-2 text-sm",
              value: productId,
              onChange: (event) => setProductId(event.target.value),
              children: products.map((product) => /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("option", { value: product.id, children: product.name }, product.id))
            }
          )
        ] }),
        [
          ["target", target, setTarget],
          ["offer", offer, setOffer],
          ["tone", tone, setTone]
        ].map(([key, value, set]) => /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)(import_ui2.Label, { className: "grid gap-1 text-sm", children: [
          t2(`mandates.${key}`),
          /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(import_ui2.Textarea, { rows: 2, name: key, value, onChange: (event) => set(event.target.value) })
        ] }, key)),
        /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("fieldset", { className: "grid gap-2", children: [
          /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("legend", { className: "text-sm", children: t2("mandates.channels") }),
          CHANNELS.map((channel) => /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { className: "flex items-center gap-2 text-sm", children: [
            /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
              import_ui2.Checkbox,
              {
                id: `sales-channel-${channel}`,
                checked: channels.includes(channel),
                onCheckedChange: (checked) => setChannels((current) => checked ? [...current, channel] : current.filter((entry) => entry !== channel))
              }
            ),
            /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("label", { htmlFor: `sales-channel-${channel}`, className: "w-32", children: channelLabel(t2, channel) }),
            /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
              import_ui2.Input,
              {
                type: "number",
                min: 0,
                max: 100,
                "aria-label": `${channelLabel(t2, channel)} / week`,
                value: volume[channel] ?? 0,
                onChange: (event) => setVolume((current) => ({ ...current, [channel]: Number(event.target.value) })),
                className: "h-8 w-20"
              }
            )
          ] }, channel))
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { className: "flex items-center gap-2 text-sm", children: [
          /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(import_ui2.Checkbox, { id: "sales-calibration", checked: calibration, onCheckedChange: (checked) => setCalibration(checked === true) }),
          /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("label", { htmlFor: "sales-calibration", children: t2("mandates.calibration", { count: CALIBRATION_SIZE }) })
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("p", { className: "text-xs text-muted-foreground", children: t2("mandates.budget") }),
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("div", { className: "flex justify-end", children: /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(import_ui2.Button, { type: "submit", size: "sm", disabled: busy || !valid, children: t2("mandates.create") }) })
      ]
    }
  );
}
function SettingsForm({ overview, onSave, busy }) {
  const t2 = useT();
  const [products, setProducts] = (0, import_react.useState)(overview.products);
  const [quotas, setQuotas] = (0, import_react.useState)(overview.quotas.settings);
  const update = (index, patch) => setProducts((current) => current.map((product, position) => position === index ? { ...product, ...patch } : product));
  const nullable = (value) => value.trim() ? value.trim() : null;
  const fields = [
    ["name", "settings.name"],
    ["id", "settings.id"],
    ["gumroadProductId", "settings.gumroad"],
    ["goalId", "settings.goal"],
    ["pageUrl", "settings.page"],
    ["utmPrefix", "settings.utm"]
  ];
  return /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)(
    "form",
    {
      "data-sales-form": "settings",
      className: "grid gap-4",
      onSubmit: (event) => {
        event.preventDefault();
        onSave({ products, quotas });
      },
      children: [
        products.map((product, index) => /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { "data-sales-product": product.id, className: "grid gap-2 rounded-md border border-border p-3 md:grid-cols-3", children: [
          fields.map(([field, label]) => /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)(import_ui2.Label, { className: "grid gap-1 text-xs", children: [
            t2(label),
            /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
              import_ui2.Input,
              {
                value: product[field] ?? "",
                className: (0, import_ui2.cn)("h-8", field !== "name" && "font-mono text-xs"),
                onChange: (event) => update(index, { [field]: field === "gumroadProductId" || field === "goalId" ? nullable(event.target.value) : event.target.value })
              }
            )
          ] }, field)),
          /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("div", { className: "flex items-end", children: /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(import_ui2.Button, { type: "button", size: "sm", variant: "ghost", onClick: () => setProducts((current) => current.filter((_, position) => position !== index)), children: t2("settings.remove") }) })
        ] }, index)),
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("div", { children: /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
          import_ui2.Button,
          {
            type: "button",
            size: "sm",
            variant: "outline",
            onClick: () => setProducts((current) => [...current, { id: "", name: "", gumroadProductId: null, goalId: null, pageUrl: "https://", utmPrefix: "" }]),
            children: t2("settings.addProduct")
          }
        ) }),
        /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { className: "grid gap-2 md:grid-cols-2", children: [
          [
            ["elevenlabsCharsPerMonth", "settings.elevenlabs"],
            ["agentRunsPerMonth", "settings.agentRuns"],
            ["alertRatio", "settings.alertRatio"]
          ].map(([field, label]) => /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)(import_ui2.Label, { className: "grid gap-1 text-xs", children: [
            t2(label),
            /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
              import_ui2.Input,
              {
                type: "number",
                step: field === "alertRatio" ? 0.05 : 1,
                value: quotas[field],
                className: "h-8",
                onChange: (event) => setQuotas((current) => ({ ...current, [field]: Number(event.target.value) }))
              }
            )
          ] }, field)),
          /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)(import_ui2.Label, { className: "grid gap-1 text-xs", children: [
            t2("settings.salesAgent"),
            /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
              import_ui2.Input,
              {
                value: quotas.salesAgentId ?? "",
                className: "h-8 font-mono text-xs",
                onChange: (event) => setQuotas((current) => ({ ...current, salesAgentId: nullable(event.target.value) }))
              }
            )
          ] })
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("div", { className: "flex justify-end", children: /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(import_ui2.Button, { type: "submit", size: "sm", disabled: busy, children: t2("settings.save") }) })
      ]
    }
  );
}
function SalesPage() {
  const t2 = useT();
  const { companyId } = (0, import_ui2.useSelectedCompany)();
  const queryClient = (0, import_ui2.useQueryClient)();
  const toast = (0, import_ui2.useToast)();
  const [busy, setBusy] = (0, import_react.useState)(false);
  const [refresh, setRefresh] = (0, import_react.useState)(false);
  const language = typeof document !== "undefined" ? document.documentElement.lang || "en" : "en";
  const query = (0, import_ui2.useQuery)({
    queryKey: [...overviewKey(companyId), refresh],
    queryFn: () => import_ui2.api.get(`${salesPath(companyId)}${refresh ? "?refresh=1" : ""}`),
    enabled: Boolean(companyId)
  });
  if (!companyId) return /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("p", { className: "p-6 text-sm text-muted-foreground", children: t2("page.selectCompany") });
  const run = async (action, done) => {
    setBusy(true);
    try {
      await action();
      toast({ title: done, tone: "success" });
      await queryClient.invalidateQueries({ queryKey: overviewKey(companyId) });
      await query.refetch();
    } catch (error) {
      toast({ title: t2("error.title"), body: errorText(error), tone: "error" });
    } finally {
      setBusy(false);
    }
  };
  const overview = query.data;
  return /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { className: "mx-auto grid max-w-5xl gap-4 p-4 md:p-6", children: [
    /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("header", { className: "flex items-center justify-between", children: [
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("h1", { className: "text-xl font-semibold", children: t2("page.title") }),
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(import_ui2.Button, { size: "sm", variant: "outline", disabled: query.isPending, onClick: () => setRefresh((value) => !value), children: t2("page.refresh") })
    ] }),
    query.isPending && !overview ? /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("p", { className: "text-sm text-muted-foreground", children: t2("page.loading") }) : null,
    query.error && !overview ? /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { role: "alert", className: "flex items-center gap-2 text-sm text-destructive", children: [
      t2("page.loadError", { error: errorText(query.error) }),
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(import_ui2.Button, { size: "sm", variant: "outline", onClick: () => void query.refetch(), children: t2("page.retry") })
    ] }) : null,
    overview ? /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)(import_jsx_runtime2.Fragment, { children: [
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(SalesSection, { overview, language }),
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(QuotasSection, { overview }),
      /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)(Section, { title: t2("mandates.title"), testId: "mandates", children: [
        overview.mandates.length === 0 ? /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("p", { className: "text-sm text-muted-foreground", children: t2("mandates.empty") }) : null,
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("ul", { children: overview.mandates.map((mandate) => /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
          MandateRow,
          {
            mandate,
            products: overview.products,
            busy,
            onAction: (path, body, done) => void run(() => import_ui2.api.post(`${salesPath(companyId)}${path}`, body), done)
          },
          mandate.id
        )) }),
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
          NewMandateForm,
          {
            products: overview.products,
            busy,
            onCreate: (body) => void run(() => import_ui2.api.post(`${salesPath(companyId)}/mandates`, body), t2("mandates.created"))
          }
        )
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(Section, { title: t2("publications.title"), testId: "publications", children: overview.publications.length === 0 ? /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("p", { className: "text-sm text-muted-foreground", children: t2("publications.empty") }) : /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("ul", { className: "grid gap-1 text-sm", children: overview.publications.map((publication) => /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("li", { className: "flex flex-wrap items-center gap-2", children: [
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(import_ui2.Badge, { variant: "secondary", children: channelLabel(t2, publication.channel) }),
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("a", { className: "underline", href: publication.url, target: "_blank", rel: "noreferrer", children: publication.contentId }),
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("code", { className: "font-mono text-xs text-muted-foreground", children: publication.utm.campaign }),
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("span", { className: "text-xs text-muted-foreground", children: (0, import_ui2.relativeTime)(publication.publishedAt) })
      ] }, publication.id)) }) }),
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(Section, { title: t2("secrets.title"), testId: "secrets", children: /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("ul", { className: "grid gap-1 text-sm sm:grid-cols-2", children: Object.entries(overview.secrets).map(([secretName, present]) => /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("li", { className: "flex items-center gap-2", children: [
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("code", { className: "font-mono text-xs", children: secretName }),
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("span", { className: (0, import_ui2.cn)("text-xs", present ? "text-muted-foreground" : "text-destructive"), children: present ? t2("secrets.present") : t2("secrets.missing") })
      ] }, secretName)) }) }),
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(Section, { title: t2("settings.title"), testId: "settings", children: /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
        SettingsForm,
        {
          overview,
          busy,
          onSave: (settings) => void run(() => import_ui2.api.put(`${salesPath(companyId)}/settings`, settings), t2("settings.saved"))
        },
        JSON.stringify([overview.products, overview.quotas.settings])
      ) })
    ] }) : null
  ] });
}

// src/client.tsx
var name = "@microvac/plugin-sales";
var inject = ["pages"];
function apply(ctx) {
  ctx.pages.provide("sales", {
    id: name,
    component: SalesPage,
    navigation: { label: () => t("nav.sales"), icon: SalesIcon, to: "/sales" }
  });
}

    return module.exports;
  },
});
