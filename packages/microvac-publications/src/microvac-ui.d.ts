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

/** A publication row as the board API returns it (mirrors `ui/src/api/publications.ts`). */
export interface Publication {
  id: string;
  status: string;
  requestedScheduledAt: string | null;
}

export declare const api: { get<T>(path: string): Promise<T> };
export declare const queryKeys: { publications: { list(companyId: string): readonly unknown[] } };
export declare function useQuery<T>(options: {
  queryKey: readonly unknown[];
  queryFn: () => Promise<T>;
  enabled?: boolean;
  refetchInterval?: number;
  refetchOnWindowFocus?: boolean;
}): { data?: T; error: unknown; isPending: boolean };

export type PluginMessages = { [key: string]: string | PluginMessages };
export type PluginTranslate = (key: string, values?: Record<string, unknown>) => string;
export declare const i18n: {
  register(namespace: string, messages: Record<string, PluginMessages>): PluginTranslate;
};
export declare function requireVersion(range: string, plugin?: string): void;
