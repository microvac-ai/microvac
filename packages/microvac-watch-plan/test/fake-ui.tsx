/**
 * Test stand-in for `@microvac/ui` (the page provides the real module at run
 * time; `vitest.config.ts` aliases it here). Same surface as
 * `src/microvac-ui.d.ts`, with a controllable `api.get` / `useQuery` fake
 * (no real react-query cache needed: the component only reads `data`).
 */
import type { ReactNode } from "react";

export const version = "1.9.0";
export function requireVersion() {}

export function Badge({ children, ...rest }: { children?: ReactNode; [key: string]: unknown }) {
  return (
    <span data-badge="" {...rest}>
      {children}
    </span>
  );
}
export function cn(...classes: unknown[]) {
  return classes.filter(Boolean).join(" ");
}

/** English-only translation, mirroring the real host's lookup/fallback behavior. */
type Messages = { [key: string]: string | Messages };
function lookup(bundle: Messages | undefined, key: string): string | undefined {
  let node: string | Messages | undefined = bundle;
  for (const part of key.split(".")) node = node && typeof node === "object" ? node[part] : undefined;
  return typeof node === "string" ? node : undefined;
}
function translate(bundle: Messages | undefined, key: string, values: Record<string, unknown> = {}): string {
  const message = lookup(bundle, key);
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

/** The test configures this before mounting a component that calls the hook. */
export let fakeQueryData: unknown = undefined;
let fakeQueryError: unknown = null;
export function __setFakeQueryError(error: unknown): void { fakeQueryError = error; }
export const queryCalls: Array<{ queryKey: readonly unknown[]; enabled?: boolean; refetchInterval?: number | false | ((query: { state: { error: unknown } }) => number | false) }> = [];
export const apiGetCalls: string[] = [];
export let fakeApiGetResult: unknown = { plan: null };

export function __setFakeQueryData(next: unknown): void {
  fakeQueryData = next;
}
export function __setFakeApiGetResult(next: unknown): void {
  fakeApiGetResult = next;
}
export function __resetWatchPlanFake(): void {
  fakeQueryData = undefined;
  fakeQueryError = null;
  queryCalls.length = 0;
  apiGetCalls.length = 0;
  fakeApiGetResult = { plan: null };
}

export const api = {
  get<T>(path: string): Promise<T> {
    apiGetCalls.push(path);
    return Promise.resolve(fakeApiGetResult as T);
  },
};

export function useQuery<T>(options: {
  queryKey: readonly unknown[];
  queryFn: () => Promise<T>;
  enabled?: boolean;
  refetchInterval?: number | false | ((query: { state: { error: unknown } }) => number | false);
}): { data?: T; error: unknown; isPending: boolean; refetch(): Promise<unknown> } {
  queryCalls.push({ queryKey: options.queryKey, enabled: options.enabled, refetchInterval: options.refetchInterval });
  if (options.enabled === false) return { data: undefined, error: null, isPending: false, refetch: () => Promise.resolve() };
  return { data: fakeQueryData as T, error: fakeQueryError, isPending: fakeQueryData === undefined, refetch: () => Promise.resolve() };
}
