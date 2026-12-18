/**
 * Minimal type surface of `@microvac/ui` this plugin uses (type-checking
 * only; the real module is provided by the host at runtime). Modeled on
 * `packages/microvac-openui-cards/src/microvac-ui.d.ts`.
 */
declare module "@microvac/ui" {
  import type { ComponentType, ReactNode } from "react";
  import type { QueryClient } from "@tanstack/react-query";

  export const api: {
    get<T>(path: string): Promise<T>;
    post<T>(path: string, body?: unknown): Promise<T>;
    put<T>(path: string, body?: unknown): Promise<T>;
  };
  export class ApiError extends Error {
    status: number;
  }
  export const queryKeys: {
    agents: { list(companyId: string): readonly unknown[] };
    [key: string]: any;
  };
  export function useQuery<T>(options: { queryKey: readonly unknown[]; queryFn: () => Promise<T>; enabled?: boolean; staleTime?: number }): {
    data: T | undefined;
    error: unknown;
    isLoading: boolean;
  };
  export function useMutation<T, V>(options: { mutationFn: (variables: V) => Promise<T>; onSuccess?: (data: T) => unknown }): {
    mutate(variables: V): void;
    data: T | undefined;
    error: unknown;
    isPending: boolean;
  };
  export function useQueryClient(): QueryClient;
  export function invalidateInteractionRecordViews(client: QueryClient, companyId: string, interaction: unknown): void;

  export const Button: ComponentType<Record<string, any> & { children?: ReactNode }>;
  export const Input: ComponentType<Record<string, any>>;
  export const Checkbox: ComponentType<Record<string, any>>;
  export const MarkdownBody: ComponentType<{ children: string; className?: string }>;

  export type KindRenderer = ComponentType<{ interaction: any }>;
  export const cards: {
    registerKind(kind: string, renderer: KindRenderer): () => void;
    lookupKind(kind: string): KindRenderer | null;
  };

  export interface PluginMessages {
    [key: string]: string | PluginMessages;
  }
  export type PluginTranslate = (key: string, values?: Record<string, unknown>) => string;
  export const i18n: {
    register(namespace: string, messages: Record<string, PluginMessages>): PluginTranslate;
    useTranslation(namespace: string): { t: PluginTranslate; language: string };
    language(): string;
  };
}
