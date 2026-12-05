/**
 * The part of Microvac UI (`ui/src/microvac/ui-module`) this plugin uses; the
 * page provides the module at run time. `tsconfig.json` maps `@microvac/ui`
 * here for type checking; the build keeps it external.
 */
import type { ComponentType, ReactNode } from "react";
import type { AttentionFeed, AttentionItem } from "./types.js";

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

export declare const queryKeys: { attention(companyId: string): readonly unknown[] };
export declare function useQueries(options: {
  queries: readonly {
    queryKey: readonly unknown[];
    queryFn: () => Promise<AttentionFeed>;
    enabled?: boolean;
    refetchInterval?: number;
    refetchOnWindowFocus?: boolean;
  }[];
}): {
  data?: AttentionFeed;
  error: unknown;
  isPending: boolean;
  dataUpdatedAt: number;
  refetch(): Promise<unknown>;
}[];
export declare function useQueryClient(): { invalidateQueries(filters: { queryKey: readonly unknown[] }): Promise<void> };
export declare function useSelectedCompany(): { companyId: string | null; company: { issuePrefix?: string | null } | null };
export declare function useViewerId(): string | null;
export declare function useToast(): (input: { title: string; body?: string; tone?: "info" | "success" | "warn" | "error" }) => void;

export declare const Link: AnyComponent;
export declare function useSearchParams(): [URLSearchParams, (next: URLSearchParams, options?: { replace?: boolean }) => void];

export declare const Button: AnyComponent;
export declare const Badge: AnyComponent;
export declare const MarkdownBody: ComponentType<{ children: string; className?: string }>;
export declare const DropdownMenu: AnyComponent;
export declare const DropdownMenuTrigger: AnyComponent;
export declare const DropdownMenuContent: AnyComponent;
export declare const DropdownMenuItem: AnyComponent;
export declare const DropdownMenuLabel: AnyComponent;
export declare const DropdownMenuSeparator: AnyComponent;
export declare function cn(...classes: unknown[]): string;
export declare function relativeTime(value: string | Date): string;

export declare const decisions: {
  listAttention(
    companyId: string,
    query: { view?: string; all?: boolean; includeDismissed?: boolean },
  ): Promise<AttentionFeed>;
  foldObligations(items: readonly AttentionItem[]): { cards: AttentionItem[] };
  snooze(companyId: string, item: AttentionItem, until: string): Promise<void>;
  wake(companyId: string, item: AttentionItem): Promise<void>;
  AnswerForm: ComponentType<{ item: AttentionItem; companyId: string; currentUserId?: string | null; leading?: ReactNode }>;
  History: ComponentType<{ companyId: string; open: boolean; onOpenChange: (open: boolean) => void }>;
};

/** Card body registry (since 1.3.0, ADR 0015). Only the host frame is used here. */
export declare const cards: {
  PluginCard: ComponentType<{ interaction: any }>;
};

export declare const upstream: {
  readonly InteractionCard: AnyComponent;
};
