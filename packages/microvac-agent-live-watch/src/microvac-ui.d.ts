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

export declare const Badge: AnyComponent;
export declare const Button: AnyComponent;
export declare function cn(...classes: unknown[]): string;

/** Mirrors `PluginAgentRunWatchResult` in `ui/src/plugins/bridge.ts`. */
export interface AgentRunWatchResult {
  issueFound: boolean;
  running: boolean;
  runId: string | null;
  issueStatus: string | null;
  events: Array<Record<string, unknown>>;
  hydrated: boolean;
  connected: boolean;
  accessLost: boolean;
  error: string | null;
}

/** Watches an issue's live agent run output (since Microvac UI 1.7.0). */
export declare function useAgentRunWatch(
  issueId: string | null | undefined,
  options?: { companyId?: string; enabled?: boolean },
): AgentRunWatchResult;
