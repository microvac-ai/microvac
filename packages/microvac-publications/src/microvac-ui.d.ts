/**
 * The part of Microvac UI (`ui/src/microvac/ui-module`) this plugin uses; the
 * page provides the module at run time. `tsconfig.json` maps `@microvac/ui`
 * here for type checking; the build keeps it external.
 */
import type { ComponentType } from "react";

type AnyComponent = ComponentType<any>;

export declare const upstream: {
  readonly Publications: AnyComponent;
  readonly Planning: AnyComponent;
};
export declare const icons: {
  readonly FileText: AnyComponent;
  readonly Calendar: AnyComponent;
};

export type PluginMessages = { [key: string]: string | PluginMessages };
export type PluginTranslate = (key: string, values?: Record<string, unknown>) => string;
export declare const i18n: {
  register(namespace: string, messages: Record<string, PluginMessages>): PluginTranslate;
};
export declare function requireVersion(range: string, plugin?: string): void;
