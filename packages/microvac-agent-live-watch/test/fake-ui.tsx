/**
 * Test stand-in for `@microvac/ui` (the page provides the real module at run
 * time; `vitest.config.ts` aliases it here). Same surface as
 * `src/microvac-ui.d.ts`, with a controllable `useAgentRunWatch` mock.
 */
import type { ReactNode } from "react";

export const version = "1.7.0";
export function requireVersion() {}

export function Badge({ children, ...rest }: { children?: ReactNode; [key: string]: unknown }) {
  return (
    <span data-badge="" {...rest}>
      {children}
    </span>
  );
}
export function Button({ children, ...rest }: { children?: ReactNode; [key: string]: unknown }) {
  return <button {...rest}>{children}</button>;
}
export function cn(...classes: unknown[]) {
  return classes.filter(Boolean).join(" ");
}

/** Microvac UI 1.7 translation, English only: what the host gives when the UI is in English. */
type Messages = { [key: string]: string | Messages };
function lookup(bundle: Messages | undefined, key: string): string | undefined {
  let node: string | Messages | undefined = bundle;
  for (const part of key.split(".")) node = node && typeof node === "object" ? node[part] : undefined;
  return typeof node === "string" ? node : undefined;
}
function translate(bundle: Messages | undefined, key: string, values: Record<string, unknown> = {}): string {
  const plural = typeof values.count === "number" ? lookup(bundle, `${key}_${values.count === 1 ? "one" : "other"}`) : undefined;
  const message = plural ?? lookup(bundle, key);
  if (message === undefined) return key;
  return message.replace(/{{\s*([A-Za-z0-9_]+)\s*}}/g, (_, name: string) => String(values[name] ?? ""));
}
const bundles = new Map<string, Messages>();
export const i18n = {
  register(namespace: string, messages: Record<string, Messages>) {
    bundles.set(namespace, messages.en!);
    return (key: string, values?: Record<string, unknown>) => translate(messages.en, key, values);
  },
  useTranslation(namespace: string) {
    return { t: (key: string, values?: Record<string, unknown>) => translate(bundles.get(namespace), key, values), language: "en" };
  },
  language: () => "en",
};

/** Mirrors `AgentRunWatchResult` in `src/microvac-ui.d.ts`. */
export interface FakeAgentRunWatchResult {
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

const DEFAULT_RESULT: FakeAgentRunWatchResult = {
  issueFound: true,
  running: false,
  runId: null,
  issueStatus: null,
  events: [],
  hydrated: false,
  connected: false,
  accessLost: false,
  error: null,
};

/** The test configures this before mounting a component that calls the hook. */
export let fakeAgentRunWatchResult: FakeAgentRunWatchResult = { ...DEFAULT_RESULT };
export const agentRunWatchCalls: Array<{ issueId: string | null | undefined; options: { companyId?: string; enabled?: boolean } | undefined }> = [];

export function __setFakeAgentRunWatchResult(next: Partial<FakeAgentRunWatchResult>): void {
  fakeAgentRunWatchResult = { ...DEFAULT_RESULT, ...next };
}
export function __resetAgentRunWatchFake(): void {
  fakeAgentRunWatchResult = { ...DEFAULT_RESULT };
  agentRunWatchCalls.length = 0;
}

export function useAgentRunWatch(
  issueId: string | null | undefined,
  options?: { companyId?: string; enabled?: boolean },
): FakeAgentRunWatchResult {
  agentRunWatchCalls.push({ issueId, options });
  if (options?.enabled === false) return { ...DEFAULT_RESULT };
  return fakeAgentRunWatchResult;
}
