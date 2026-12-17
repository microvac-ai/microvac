/**
 * The part of Microvac UI (`ui/src/microvac/ui-module`) this plugin uses; the
 * page provides the module at run time. `tsconfig.json` maps `@microvac/ui`
 * here for type checking; the build keeps it external.
 */
import type { ComponentType } from "react";

type AnyComponent = ComponentType<any>;

export declare const version: string;

export type PluginMessages = { [key: string]: string | PluginMessages };
export type PluginTranslate = (key: string, values?: Record<string, unknown>) => string;
export declare const i18n: {
  register(namespace: string, messages: Record<string, PluginMessages>): PluginTranslate;
  useTranslation(namespace: string): { t: PluginTranslate; language: string };
  language(): string;
};
export declare function requireVersion(range: string, plugin?: string): void;

export declare function useQuery<T>(options: {
  queryKey: readonly unknown[];
  queryFn: () => Promise<T>;
  enabled?: boolean;
  refetchInterval?: number;
}): { data?: T; error: unknown; isPending: boolean; refetch(): Promise<unknown> };
export declare function useQueryClient(): { invalidateQueries(filters: { queryKey: readonly unknown[] }): Promise<void> };
export declare function useSelectedCompany(): { companyId: string | null; company: { issuePrefix?: string | null } | null };
/** Sets the board's top bar trail; `href` is a board path, company prefix added by the host (Microvac UI 1.12). */
export declare function useBreadcrumbs(crumbs: readonly { label: string; href?: string }[]): void;
export declare function useToast(): (input: { title: string; body?: string; tone?: "info" | "success" | "warn" | "error" }) => void;

export declare const api: {
  get<T>(path: string): Promise<T>;
  post<T>(path: string, body: unknown): Promise<T>;
  put<T>(path: string, body: unknown): Promise<T>;
};

/** The host's company-prefixed router link and location (Microvac UI 1.0). */
export declare const Link: AnyComponent;
export declare function useLocation(): { pathname: string };

export declare const Button: AnyComponent;
export declare const Badge: AnyComponent;
export declare function cn(...classes: unknown[]): string;
export declare function relativeTime(value: string | Date): string;
