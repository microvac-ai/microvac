/**
 * The part of Microvac UI (`ui/src/microvac/ui-module`) this plugin uses; the
 * page provides the module at run time. `tsconfig.json` maps `@microvac/ui`
 * here for type checking; the build keeps it external.
 */
import type { ComponentType } from "react";

type AnyComponent = ComponentType<any>;

export declare const upstream: {
  readonly HomePage: AnyComponent;
  readonly AllCompaniesHomePage: AnyComponent;
};
export declare function requireVersion(range: string, plugin?: string): void;
