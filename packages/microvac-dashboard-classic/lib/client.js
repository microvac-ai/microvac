window.__ModuleLoader__.load({
  id: "@microvac/plugin-dashboard-classic",
  factory: (require) => {
    require("@microvac/ui").requireVersion("^1.10.0", "@microvac/plugin-dashboard-classic");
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

// src/i18n.ts
var import_ui = require("@microvac/ui");

// src/messages.ts
var NAMESPACE = "plugin-dashboard-classic";
var messages = {
  en: {
    nav: {
      dashboard: "Dashboard"
    }
  },
  fr: {
    nav: {
      dashboard: "Dashboard"
    }
  }
};

// src/i18n.ts
var t = import_ui.i18n.register(NAMESPACE, messages);

// src/client.tsx
var name = "@microvac/plugin-dashboard-classic";
var inject = ["pages"];
function apply(ctx) {
  ctx.pages.provide("dashboard", {
    id: name,
    component: import_ui2.upstream.Dashboard,
    navigation: { label: () => t("nav.dashboard"), icon: import_ui2.icons.LayoutDashboard, to: "/dashboard" }
  });
}

    return module.exports;
  },
});
