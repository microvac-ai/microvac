/**
 * The part of Microvac UI (`ui/src/microvac/ui-module`) this plugin uses; the
 * page provides the module at run time. `tsconfig.json` maps `@microvac/ui`
 * here for type checking; the build keeps it external.
 */
import type { ComponentType } from "react";
import type { AssigneeValue, BlockedTask, BlockReason } from "./types.js";

type AnyComponent = ComponentType<any>;
type Icon = ComponentType<{ className?: string }>;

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
  refetchOnWindowFocus?: boolean;
}): { data?: T; error: unknown; isPending: boolean; refetch(): Promise<unknown> };
export declare function useQueryClient(): { invalidateQueries(filters: { queryKey: readonly unknown[] }): Promise<void> };
export declare function useSelectedCompany(): { companyId: string | null; company: { issuePrefix?: string | null } | null };
export declare function useToast(): (input: { title: string; body?: string; tone?: "info" | "success" | "warn" | "error" }) => void;

export declare const api: { get<T>(path: string): Promise<T> };

export declare const Link: AnyComponent;
export declare const Button: AnyComponent;
export declare const Badge: AnyComponent;
export declare function cn(...classes: unknown[]): string;
export declare function relativeTime(value: string | Date): string;

export declare const tasks: {
  list(
    companyId: string,
    filters?: { status?: string; blockReason?: string | readonly string[]; includeBlockedBy?: boolean },
  ): Promise<BlockedTask[]>;
  update(id: string, patch: Record<string, unknown>): Promise<unknown>;
  create(companyId: string, data: Record<string, unknown>): Promise<{ id: string; identifier: string | null }>;
  retry(task: BlockedTask): Promise<{ started: boolean; message: string | null }>;
};
export declare const blockReasons: {
  label(reasonId: string, fallback?: string): string;
  description(reason: BlockReason): string;
};
export declare const AssigneePicker: ComponentType<{
  companyId: string;
  value: AssigneeValue;
  onChange: (next: AssigneeValue) => void;
  disabled?: boolean;
  className?: string;
}>;
export declare const StatusIcon: ComponentType<{
  status: string;
  displayStatus?: string | null;
  blockerAttention?: { state: "none" | "covered" | "stalled" | "needs_attention"; reason?: string | null } | null;
  className?: string;
  size?: "sm" | "md" | "lg";
}>;
export declare const icons: {
  LockOpen: Icon;
  MessageSquareWarning: Icon;
  OctagonAlert: Icon;
  RotateCcw: Icon;
  UserRoundPen: Icon;
};
