window.__ModuleLoader__.load({
  id: "@microvac/plugin-decisions-classic",
  factory: (require) => {
    require("@microvac/ui").requireVersion("^1.0.0", "@microvac/plugin-decisions-classic");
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

// src/client.ts
var client_exports = {};
__export(client_exports, {
  apply: () => apply,
  inject: () => inject,
  name: () => name
});
module.exports = __toCommonJS(client_exports);
var import_ui = require("@microvac/ui");
var name = "@microvac/plugin-decisions-classic";
var inject = ["pages"];
function apply(ctx) {
  ctx.pages.provide("decisions", { id: name, component: import_ui.upstream.DecisionsPage });
  ctx.pages.provide("interaction-card", { id: name, component: import_ui.upstream.InteractionCard });
}

    return module.exports;
  },
});
