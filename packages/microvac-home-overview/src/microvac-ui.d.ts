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

export declare const i18n: {
  register(namespace: string, messages: Record<string, unknown>): unknown;
  useTranslation(namespace: string): { t: (key: string, values?: Record<string, unknown>) => string };
};
export declare const api: { get<T>(path: string): Promise<T>; put<T>(path: string, body: unknown): Promise<T> };
export declare function useQuery<T>(options: { queryKey: readonly unknown[]; queryFn: () => Promise<T>; retry?: boolean }): { data?: T; error: unknown };
export declare function useMutation<T, V>(options: { mutationFn: (value: V) => Promise<T>; onSuccess?: () => unknown }): { mutate(value: V): void; isPending: boolean; error: unknown };
export declare function useQueryClient(): { invalidateQueries(options: { queryKey: readonly unknown[] }): Promise<void> };
export declare const Button: AnyComponent;
export declare const DropdownMenu: AnyComponent;
export declare const DropdownMenuTrigger: AnyComponent;
export declare const DropdownMenuContent: AnyComponent;
export declare const DropdownMenuItem: AnyComponent;
