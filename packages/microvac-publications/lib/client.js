window.__ModuleLoader__.load({
  id: "@microvac/plugin-publications",
  factory: (require) => {
    require("@microvac/ui").requireVersion("^1.13.0", "@microvac/plugin-publications");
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
var NAMESPACE = "plugin-publications";
var messages = {
  en: {
    nav: {
      publications: "Publications",
      planning: "Planning"
    }
  },
  fr: {
    nav: {
      publications: "Publications",
      planning: "Planification"
    }
  }
};

// src/i18n.ts
var t = import_ui.i18n.register(NAMESPACE, messages);

// src/client.tsx
var name = "@microvac/plugin-publications";
var inject = ["pages"];
function apply(ctx) {
  ctx.pages.provide("publications", {
    id: name,
    component: import_ui2.upstream.Publications,
    navigation: { label: () => t("nav.publications"), icon: import_ui2.icons.FileText, to: "/publications" }
  });
  ctx.pages.provide("planning", {
    id: name,
    component: import_ui2.upstream.Planning,
    navigation: { label: () => t("nav.planning"), icon: import_ui2.icons.Calendar, to: "/planning" }
  });
}

    return module.exports;
  },
});
