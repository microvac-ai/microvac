window.__ModuleLoader__.load({
  id: "@microvac/plugin-agent-live-watch",
  factory: (require) => {
    require("@microvac/ui").requireVersion("^1.7.0", "@microvac/plugin-agent-live-watch");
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
  AgentLiveWatchOccupant: () => AgentLiveWatchOccupant,
  TASK_DETAIL_VIEW_SLOT: () => TASK_DETAIL_VIEW_SLOT,
  apply: () => apply,
  inject: () => inject,
  name: () => name
});
module.exports = __toCommonJS(client_exports);
var import_react = require("react");
var import_ui2 = require("@microvac/ui");

// src/i18n.ts
var import_ui = require("@microvac/ui");

// src/messages.ts
var NAMESPACE = "agent-live-watch";
var messages = {
  en: {
    toggle: {
      open: "Live",
      close: "Hide live"
    },
    panel: {
      title: "Agent output (live)",
      noRun: "No agent run is active on this task right now.",
      accessLost: "You no longer have access to this task's live output.",
      empty: "Waiting for the first event\u2026"
    }
  },
  fr: {
    toggle: {
      open: "En direct",
      close: "Masquer le direct"
    },
    panel: {
      title: "Sortie de l'agent (direct)",
      noRun: "Aucun run d'agent actif sur cette t\xE2che pour l'instant.",
      accessLost: "Vous n'avez plus acc\xE8s \xE0 la sortie en direct de cette t\xE2che.",
      empty: "En attente du premier \xE9v\xE9nement\u2026"
    }
  }
};

// src/i18n.ts
var t = import_ui.i18n.register(NAMESPACE, messages);
function useT() {
  return import_ui.i18n.useTranslation(NAMESPACE).t;
}

// src/client.tsx
var import_jsx_runtime = require("react/jsx-runtime");
var name = "@microvac/plugin-agent-live-watch";
var inject = ["slots"];
var TASK_DETAIL_VIEW_SLOT = "paperclip.taskDetailView";
function eventText(event) {
  if (typeof event.text === "string") return event.text;
  if (typeof event.message === "string") return event.message;
  return JSON.stringify(event);
}
function AgentLiveWatchOccupant(props) {
  const context = props.context;
  const t2 = useT();
  const [open, setOpen] = (0, import_react.useState)(false);
  const issueId = context?.entityType === "issue" ? context.entityId ?? null : null;
  const watch = (0, import_ui2.useAgentRunWatch)(issueId, { companyId: context?.companyId ?? void 0, enabled: open });
  if (!issueId) return null;
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "agent-live-watch", children: [
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
      import_ui2.Button,
      {
        type: "button",
        "aria-pressed": open,
        onClick: () => setOpen((current) => !current),
        className: (0, import_ui2.cn)("agent-live-watch-toggle"),
        children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)(import_ui2.Badge, { "data-live": open && watch.connected ? "on" : "off", children: open ? t2("toggle.close") : t2("toggle.open") })
      }
    ),
    open ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "agent-live-watch-panel", role: "log", "aria-label": t2("panel.title"), children: watch.accessLost ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { children: t2("panel.accessLost") }) : !watch.running ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { children: t2("panel.noRun") }) : watch.events.length === 0 ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { children: t2("panel.empty") }) : /* @__PURE__ */ (0, import_jsx_runtime.jsx)("ul", { children: watch.events.map((event, index) => /* @__PURE__ */ (0, import_jsx_runtime.jsx)("li", { children: eventText(event) }, index)) }) }) : null
  ] });
}
function apply(ctx) {
  ctx.effect(
    () => ctx.slots.register({ name: TASK_DETAIL_VIEW_SLOT, id: name }, AgentLiveWatchOccupant),
    "agent-live-watch: conversation live panel"
  );
}

    return module.exports;
  },
});
