/**
 * The part of Microvac UI (`ui/src/microvac/ui-module`) this plugin uses; the
 * page provides the module at run time. `tsconfig.json` maps `@microvac/ui`
 * here for type checking; the build keeps it external.
 */
import type { ComponentType, ReactNode } from "react";
import type { AttentionFeed, AttentionItem, AttentionSeverity, AttentionSourceKind } from "./types.js";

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
export declare class ApiError extends Error {
  status: number;
}
export declare const api: { get<T>(path: string): Promise<T> };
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
export declare function useQuery<T>(options: {
  queryKey: readonly unknown[];
  queryFn: () => Promise<T>;
  enabled?: boolean;
  refetchInterval?: number;
  refetchOnWindowFocus?: boolean;
  placeholderData?: (previous: T | undefined) => T | undefined;
  retry?: boolean;
}): { data?: T; error: unknown; isPending: boolean; dataUpdatedAt: number; refetch(): Promise<unknown> };
export declare function useQueryClient(): { invalidateQueries(filters: { queryKey: readonly unknown[] }): Promise<void> };
export declare function useSelectedCompany(): { companyId: string | null; company: { issuePrefix?: string | null } | null };
export declare function useLocation(): { pathname: string };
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
  responseEffort(item: AttentionItem): "quick" | "medium" | "deep" | "unknown";
  snooze(companyId: string, item: AttentionItem, until: string): Promise<void>;
  wake(companyId: string, item: AttentionItem): Promise<void>;
  AnswerForm: ComponentType<{ item: AttentionItem; companyId: string; currentUserId?: string | null; leading?: ReactNode }>;
  History: ComponentType<{ companyId: string; open: boolean; onOpenChange: (open: boolean) => void }>;
  /**
   * The 5-tone vocabulary (MON-1238, since Microvac UI 1.6.0): a card's
   * accent/icon/chip classes, its per-source label+icon, and the
   * Critical/High-only severity badge (`null` for medium/low).
   */
  tone(item: AttentionItem): { accent: string; icon: string; chip: string };
  sourceMeta(kind: AttentionSourceKind): { label: string; icon: ComponentType<{ className?: string }> };
  severityBadge(severity: AttentionSeverity): { label: string; className: string } | null;
  /**
   * The company-wide "colour by decision type" setting (MON-1244, since
   * Microvac UI 1.6.0): read it, map an interaction `kind` to its bucket, and
   * resolve a bucket's hue to a CSS `var(...)` for the accent dot.
   */
  typeColor: {
    useDecisionTypeColorPrefs(): {
      prefs: { enabled: boolean; colors: Record<"grill_question" | "gate_confirmation" | "artifact_validation", string> };
    };
    cardTypeForKind(kind: string): "grill_question" | "gate_confirmation" | "artifact_validation" | null;
    hueColorVar(hue: string): string;
    /** The full bg+border tint (MON-1410): same recipe the pending issue-thread card uses. */
    hueTintVars(hue: string): { backgroundColor: string; borderColor: string };
  };
};

/** Card body registry (since 1.3.0, ADR 0015). Only the host frame is used here. */
export declare const cards: {
  PluginCard: ComponentType<{ interaction: any }>;
};

export declare const upstream: {
  readonly InteractionCard: AnyComponent;
};

/** A company's icon + task prefix on an All companies row or card (since 1.8.0). */
export declare const CompanyChip: ComponentType<{
  name: string | null | undefined;
  issuePrefix: string | null | undefined;
  logoUrl?: string | null;
  className?: string;
}>;
