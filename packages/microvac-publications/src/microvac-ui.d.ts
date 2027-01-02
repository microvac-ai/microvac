/**
 * The part of Microvac UI (`ui/src/microvac/ui-module`) this plugin uses; the
 * page provides the module at run time. `tsconfig.json` maps `@microvac/ui`
 * here for type checking; the build keeps it external.
 */
import type { ComponentType, ReactNode } from "react";

type AnyComponent = ComponentType<any>;

export declare const upstream: {
  readonly Publications: AnyComponent;
  readonly Planning: AnyComponent;
};
export declare const icons: {
  readonly FileText: AnyComponent;
  readonly Calendar: AnyComponent;
  readonly CalendarClock: AnyComponent;
  readonly Check: AnyComponent;
  readonly Pencil: AnyComponent;
  readonly X: AnyComponent;
};

/** A publication row as the board API returns it (mirrors `src/publications-api.ts`). */
export interface Publication {
  id: string;
  companyId: string;
  type: string;
  status: string;
  stageApprovals: Record<string, unknown>;
  content: Record<string, unknown>;
  scheduledAt: string | null;
  proposedAt: string | null;
  requestedScheduledAt: string | null;
  outcomeLink: string | null;
  version: number;
  createdByAgentId: string | null;
  createdByUserId: string | null;
  createdByRunId: string | null;
  createdAt: string;
  updatedAt: string;
}

export declare const api: {
  get<T>(path: string): Promise<T>;
  post<T>(path: string, body: unknown): Promise<T>;
  patch<T>(path: string, body: unknown): Promise<T>;
};
export declare const queryKeys: {
  publications: {
    list(companyId: string): readonly unknown[];
    detail(id: string): readonly unknown[];
    verdicts(id: string): readonly unknown[];
  };
};
export interface ReactQueryResult<T> {
  data?: T;
  error: unknown;
  status: "pending" | "error" | "success";
  fetchStatus: "fetching" | "paused" | "idle";
  failureReason?: unknown;
  isPending: boolean;
  refetch: () => unknown;
}
export declare function useQuery<T>(options: {
  queryKey: readonly unknown[];
  queryFn: () => Promise<T>;
  enabled?: boolean;
  refetchInterval?: number;
  refetchOnWindowFocus?: boolean;
}): ReactQueryResult<T>;
export declare function useMutation<TData, TVariables = void>(options: {
  mutationFn: (variables: TVariables) => Promise<TData>;
  onSuccess?: (data: TData, variables: TVariables) => void;
  onError?: (error: unknown, variables: TVariables) => void;
}): { mutate: (...variables: TVariables extends void ? [] : [TVariables]) => void; isPending: boolean };
export declare function useQueryClient(): {
  invalidateQueries: (options: { queryKey: readonly unknown[] }) => Promise<void>;
};
/** Runs one query per item, e.g. per-item verdict fetches in a lot review grid (1.16, MON-2241). */
export declare function useQueries<T>(options: {
  queries: readonly { queryKey: readonly unknown[]; queryFn: () => Promise<T>; enabled?: boolean }[];
}): ReactQueryResult<T>[];

/** The selected company, or `null` outside the company tree (1.10). */
export declare function useSelectedCompany(): { companyId: string | null; company: { issuePrefix: string } | null };

/** Sets the board's top bar trail for a plugin page (1.12). */
export declare function useBreadcrumbs(crumbs: readonly { label: string; href?: string }[]): void;

export type PluginMessages = { [key: string]: string | PluginMessages };
export type PluginTranslate = (key: string, values?: Record<string, unknown>) => string;
export declare const i18n: {
  register(namespace: string, messages: Record<string, PluginMessages>): PluginTranslate;
  useTranslation(namespace: string): { t: PluginTranslate; language: string };
  /** The current UI language (`en`, `fr`, ...), for locale-sensitive formatting (MON-2244). */
  language(): string;
};
export declare function requireVersion(range: string, plugin?: string): void;

/** Base components and form controls, styled with the host's tokens (1.16, MON-1840). */
export declare const Button: AnyComponent;
export declare const Badge: AnyComponent;
export declare const Input: AnyComponent;
export declare const Textarea: AnyComponent;
export declare const Checkbox: AnyComponent;
export declare const Tabs: AnyComponent;
export declare const TabsList: AnyComponent;
export declare const TabsTrigger: AnyComponent;
export declare const TabsContent: AnyComponent;
export declare function cn(...classes: unknown[]): string;

/** A query's loading/stale/error presentation (1.16, MON-1840). */
export declare function useQueryView<TData>(query: {
  data?: TData;
  error: unknown;
  status: "pending" | "error" | "success";
  fetchStatus: "fetching" | "paused" | "idle";
  failureReason?: unknown;
  refetch: () => unknown;
}): {
  kind: "loading" | "ready" | "stale" | "reconnecting" | "error";
  data: TData | undefined;
  error: unknown;
  errorKind: string | null;
  retry: () => void;
  isFetching: boolean;
};
export declare const PageSkeleton: AnyComponent;
export declare const QueryErrorState: AnyComponent;
export declare const EmptyState: AnyComponent;

/** Error classification and user-facing copy (1.16, MON-1840; mirrors `ui/src/api/errors.ts`). */
export declare function classifyError(err: unknown): "transient" | "auth" | "forbidden" | "not_found" | "conflict" | "invalid" | "aborted" | "unknown";
export declare function describeError(err: unknown, options?: { action?: string }): { title: string; body: string; retryable: boolean };

/** A labelled popover select (1.16, MON-1840). */
export interface SelectPopoverOption {
  value: string;
  label: ReactNode;
  disabled?: boolean;
  suffix?: ReactNode;
  group?: string;
}
export declare const SelectPopover: AnyComponent;

/** A split/resizable pane layout (1.16, MON-1840). */
export declare const ResizablePanelGroup: AnyComponent;
export declare const ResizablePanel: AnyComponent;
export declare const ResizableHandle: AnyComponent;

/** Copies text to the clipboard, with the execCommand fallback the host itself uses (1.16, MON-1840). */
export declare function copyTextToClipboard(text: string): Promise<void>;
