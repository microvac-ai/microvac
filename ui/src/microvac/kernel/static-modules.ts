import * as Cordis from "@deepseek-ai/cordis";
import * as React from "react";
import * as ReactDom from "react-dom";
import * as ReactDomClient from "react-dom/client";
import * as ReactJsxRuntime from "react/jsx-runtime";
import { microvacUi } from "../ui-module";

/** One module the page provides to client plugin bundles (`require(id)` returns `factory()`). */
export interface PlatformModule {
  id: string;
  factory: () => unknown;
}

function platform(id: string, exports: object): PlatformModule {
  return { id, factory: () => exports };
}

/**
 * Modules whose identity must be shared between the Microvac UI and every
 * client plugin: one React, one ReactDOM, one Cordis, and the Microvac UI
 * module (ADR 0010). A client plugin bundle that requires one of them receives
 * the page's instance, never its own copy (see
 * `scripts/microvac/build-client-plugin.mjs`, which keeps them external).
 */
export function platformModules(): readonly PlatformModule[] {
  return [
    platform("react", React),
    platform("react/jsx-runtime", ReactJsxRuntime),
    platform("react-dom", ReactDom),
    platform("react-dom/client", ReactDomClient),
    platform("@deepseek-ai/cordis", Cordis),
    platform("@microvac/ui", microvacUi),
  ];
}
