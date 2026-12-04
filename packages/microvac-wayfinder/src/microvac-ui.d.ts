/**
 * The part of Microvac UI (`ui/src/microvac/ui-module`) this plugin uses; the
 * page provides the module at run time. `tsconfig.json` maps `@microvac/ui`
 * here for type checking; the build keeps it external.
 */
import type { ComponentType } from "react";

type AnyComponent = ComponentType<any>;

export declare const version: string;
export declare function requireVersion(range: string, plugin?: string): void;

export declare function useQuery<T>(options: {
  queryKey: readonly unknown[];
  queryFn: () => Promise<T>;
  enabled?: boolean;
}): { data?: T; error: unknown; isPending: boolean; refetch(): Promise<unknown> };

export declare const api: {
  get<T>(path: string): Promise<T>;
};

export declare const Badge: AnyComponent;
export declare function cn(...classes: unknown[]): string;
