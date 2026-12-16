window.__ModuleLoader__.load({
  id: "@microvac/plugin-home-overview",
  factory: (require) => {
    require("@microvac/ui").requireVersion("^1.11.0", "@microvac/plugin-home-overview");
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
var import_ui = require("@microvac/ui");
var name = "@microvac/plugin-home-overview";
var inject = ["pages"];
function apply(ctx) {
  ctx.pages.provide("home", { id: name, component: import_ui.upstream.HomePage });
  ctx.pages.provide("home-all-companies", { id: name, component: import_ui.upstream.AllCompaniesHomePage });
}

    return module.exports;
  },
});
