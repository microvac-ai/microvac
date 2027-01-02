/**
 * A stand-in for Microvac UI in tests: the surface `src/microvac-ui.d.ts`
 * declares, with plain elements (MON-2241, suite of MON-1840). Tests alias
 * `@microvac/ui` to this file (vitest.config.ts) instead of the real Radix
 * primitives Publications.tsx used to import straight from
 * `ui/src/components/ui/*`.
 */
import { createElement, useEffect, useState, type ReactNode } from "react";

export const version = "1.16.0";
export function requireVersion() {}

export const icons = {
  FileText: () => createElement("svg", { "data-icon": "FileText" }),
  Calendar: () => createElement("svg", { "data-icon": "Calendar" }),
  CalendarClock: () => createElement("svg", { "data-icon": "CalendarClock" }),
  Check: () => createElement("svg", { "data-icon": "Check" }),
  Pencil: () => createElement("svg", { "data-icon": "Pencil" }),
  X: () => createElement("svg", { "data-icon": "X" }),
};

export const upstream = {
  Planning: () => createElement("div", { "data-upstream": "Planning" }),
};

// --- Data access -------------------------------------------------------------------

type Listener = () => void;

export const fake = {
  /** Keyed by path (`api.get`/`post`/`patch` call argument) for tests to script responses. */
  responses: new Map<string, unknown>(),
  /** Every `api.post`/`api.patch` call, in order, for assertions. */
  calls: [] as { method: "get" | "post" | "patch"; path: string; body?: unknown }[],
  /** Every `copyTextToClipboard` call, in order. */
  copied: [] as string[],
  listeners: new Set<Listener>(),
  reset() {
    this.responses.clear();
    this.calls = [];
    this.copied = [];
  },
  /** Re-renders every live `useQuery`, like a refetch after an invalidation. */
  publish() {
    for (const listener of this.listeners) listener();
  },
};

async function call(method: "get" | "post" | "patch", path: string, body?: unknown): Promise<unknown> {
  fake.calls.push(body === undefined ? { method, path } : { method, path, body });
  if (fake.responses.has(path)) return fake.responses.get(path);
  throw new Error(`fake-ui: no response scripted for ${method} ${path}`);
}

export const api = {
  get: <T,>(path: string) => call("get", path) as Promise<T>,
  post: <T,>(path: string, body: unknown) => call("post", path, body) as Promise<T>,
  patch: <T,>(path: string, body: unknown) => call("patch", path, body) as Promise<T>,
};

export const queryKeys = {
  publications: {
    list: (companyId: string) => ["publications", companyId] as const,
    detail: (id: string) => ["publications", "detail", id] as const,
    verdicts: (id: string) => ["publications", "verdicts", id] as const,
  },
};

export function useQuery<T>(options: { queryKey: readonly unknown[]; queryFn: () => Promise<T>; enabled?: boolean }) {
  const [state, setState] = useState<{ data?: T; error: unknown; status: "pending" | "error" | "success"; fetchStatus: "fetching" | "idle" }>(
    { data: undefined, error: null, status: "pending", fetchStatus: options.enabled === false ? "idle" : "fetching" },
  );
  const key = JSON.stringify(options.queryKey);
  const run = () => {
    if (options.enabled === false) return;
    setState((previous) => ({ ...previous, fetchStatus: "fetching" }));
    options.queryFn().then(
      (data) => setState({ data, error: null, status: "success", fetchStatus: "idle" }),
      (error) => setState((previous) => ({ data: previous.data, error, status: "error", fetchStatus: "idle" })),
    );
  };
  useEffect(() => {
    run();
    const listener = () => run();
    fake.listeners.add(listener);
    return () => void fake.listeners.delete(listener);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, options.enabled]);
  return { ...state, failureReason: undefined, isPending: state.status === "pending", refetch: async () => run() };
}

export function useMutation<TData, TVariables = void>(options: {
  mutationFn: (variables: TVariables) => Promise<TData>;
  onSuccess?: (data: TData, variables: TVariables) => void;
  onError?: (error: unknown, variables: TVariables) => void;
}) {
  const [isPending, setIsPending] = useState(false);
  return {
    isPending,
    mutate: (...args: TVariables extends void ? [] : [TVariables]) => {
      const variables = args[0] as TVariables;
      setIsPending(true);
      options.mutationFn(variables).then(
        (data) => { setIsPending(false); options.onSuccess?.(data, variables); },
        (error) => { setIsPending(false); options.onError?.(error, variables); },
      );
    },
  };
}

export function useQueryClient() {
  return { invalidateQueries: async () => void fake.publish() };
}

/** Runs one query per entry, for a per-item fetch (e.g. lot review verdicts, MON-2241 suite).
 * Unlike mapping `useQuery` per entry, a single state holds every result: the query *count*
 * can change between renders (e.g. once a lot is selected) without breaking the Rules of Hooks. */
export function useQueries<T>(options: {
  queries: readonly { queryKey: readonly unknown[]; queryFn: () => Promise<T>; enabled?: boolean }[];
}) {
  const [resultsByKey, setResultsByKey] = useState<Record<string, { data?: T; error: unknown; status: "pending" | "error" | "success" }>>({});
  const keys = options.queries.map((query) => JSON.stringify(query.queryKey));
  useEffect(() => {
    for (const [index, query] of options.queries.entries()) {
      if (query.enabled === false) continue;
      const key = keys[index]!;
      query.queryFn().then(
        (data) => setResultsByKey((previous) => ({ ...previous, [key]: { data, error: null, status: "success" } })),
        (error) => setResultsByKey((previous) => ({ ...previous, [key]: { data: previous[key]?.data, error, status: "error" } })),
      );
    }
    const listener = () => {
      for (const [index, query] of options.queries.entries()) {
        if (query.enabled === false) continue;
        const key = keys[index]!;
        query.queryFn().then(
          (data) => setResultsByKey((previous) => ({ ...previous, [key]: { data, error: null, status: "success" } })),
          (error) => setResultsByKey((previous) => ({ ...previous, [key]: { data: previous[key]?.data, error, status: "error" } })),
        );
      }
    };
    fake.listeners.add(listener);
    return () => void fake.listeners.delete(listener);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keys.join("|")]);
  return keys.map((key) => {
    const result = resultsByKey[key] ?? { data: undefined, error: null, status: "pending" as const };
    return { ...result, failureReason: undefined, isPending: result.status === "pending", fetchStatus: "idle" as const, refetch: async () => undefined };
  });
}

// --- Company / navigation -----------------------------------------------------------

export const fakeCompany = { companyId: "c1" as string | null, company: { issuePrefix: "MON" } as { issuePrefix: string } | null };
export function useSelectedCompany() {
  return fakeCompany;
}

export const fakeBreadcrumbs: { label: string; href?: string }[][] = [];
export function useBreadcrumbs(crumbs: readonly { label: string; href?: string }[]) {
  useEffect(() => {
    fakeBreadcrumbs.push([...crumbs]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(crumbs)]);
}

// --- Errors ---------------------------------------------------------------------------

export type ErrorKind = "transient" | "auth" | "forbidden" | "not_found" | "conflict" | "invalid" | "aborted" | "unknown";

function status(err: unknown): number | null {
  const value = err && typeof err === "object" ? (err as Record<string, unknown>).status : undefined;
  return typeof value === "number" ? value : null;
}

export function classifyError(err: unknown): ErrorKind {
  if (err === null || err === undefined) return "unknown";
  const code = status(err);
  if (code === 401) return "auth";
  if (code === 403) return "forbidden";
  if (code === 404 || code === 410) return "not_found";
  if (code === 409 || code === 412) return "conflict";
  if (code !== null && code >= 400 && code < 500) return "invalid";
  if (code !== null && code >= 500) return "transient";
  return "unknown";
}

export function describeError(err: unknown, options: { action?: string } = {}): { title: string; body: string; retryable: boolean } {
  const kind = classifyError(err);
  const message = err instanceof Error ? err.message : String(err);
  return {
    title: options.action ? `Could not ${options.action}` : "Something went wrong",
    body: message,
    retryable: kind === "transient" || kind === "unknown",
  };
}

// --- QueryView --------------------------------------------------------------------------

export interface ReactQueryResult<T> {
  data?: T;
  error: unknown;
  status: "pending" | "error" | "success";
  fetchStatus: "fetching" | "paused" | "idle";
  failureReason?: unknown;
  isPending: boolean;
  refetch: () => unknown;
}

export function useQueryView<TData>(query: ReactQueryResult<TData>) {
  const kind: "loading" | "ready" | "stale" | "reconnecting" | "error" =
    query.error !== null && query.error !== undefined
      ? (query.data !== undefined ? "stale" : "error")
      : query.data !== undefined
        ? "ready"
        : "loading";
  return {
    kind,
    data: query.data,
    error: query.error ?? null,
    errorKind: kind === "error" ? classifyError(query.error) : null,
    retry: () => void query.refetch(),
    isFetching: query.fetchStatus === "fetching",
  };
}

export function PageSkeleton({ variant }: { variant?: string }) {
  return createElement("div", { role: "status", "aria-busy": "true", "data-page-skeleton": variant ?? "list" });
}

export function QueryErrorState({ error, action, onRetry, retrying }: {
  error: unknown;
  size?: string;
  action?: string;
  onRetry?: () => void;
  retrying?: boolean;
  className?: string;
}) {
  const { title, body } = describeError(error, { action });
  return createElement(
    "div",
    { role: "alert", "data-query-view": "error" },
    createElement("p", {}, title),
    createElement("p", {}, body),
    onRetry ? createElement("button", { type: "button", disabled: retrying, onClick: onRetry }, "Retry") : null,
  );
}

export function EmptyState({ title, message, description, action, onAction }: {
  title?: string;
  message: string;
  description?: string;
  action?: string;
  onAction?: () => void;
  hideActionIcon?: boolean;
  placement?: string;
}) {
  return createElement(
    "div",
    { "data-empty-state": true },
    title ? createElement("p", {}, title) : null,
    createElement("p", {}, message),
    description ? createElement("p", {}, description) : null,
    action && onAction ? createElement("button", { type: "button", onClick: onAction }, action) : null,
  );
}

// --- Base components ------------------------------------------------------------------

type Props = { children?: ReactNode } & Record<string, unknown>;

export const Button = ({ children, variant, size, ...rest }: Props) =>
  createElement("button", { type: "button", "data-slot": "button", "data-variant": variant, "data-size": size, ...rest }, children);

export const Badge = ({ children, variant, ...rest }: Props) =>
  createElement("span", { "data-slot": "badge", "data-variant": variant, ...rest }, children);

export const Input = ({ ...rest }: Props) => createElement("input", { "data-slot": "input", ...rest });

export const Textarea = ({ ...rest }: Props) => createElement("textarea", { "data-slot": "textarea", ...rest });

export const Checkbox = ({ checked, onCheckedChange, ...rest }: Props) =>
  createElement("input", {
    type: "checkbox",
    role: "checkbox",
    "data-slot": "checkbox",
    checked: Boolean(checked),
    "aria-checked": Boolean(checked),
    onChange: (event: { target: { checked: boolean } }) => (onCheckedChange as ((value: boolean) => void) | undefined)?.(event.target.checked),
    ...rest,
  });

export interface SelectPopoverOption {
  value: string;
  label: ReactNode;
}

export const SelectPopover = ({ value, onValueChange, options, "aria-label": ariaLabel, ...rest }: Props & {
  value: string;
  onValueChange?: (value: string) => void;
  options: SelectPopoverOption[];
}) =>
  createElement(
    "select",
    {
      "data-slot": "select-popover",
      "aria-label": ariaLabel,
      value,
      onChange: (event: { target: { value: string } }) => onValueChange?.(event.target.value),
      ...rest,
    },
    options.map((option) => createElement("option", { key: option.value, value: option.value }, option.label)),
  );

export const Tabs = ({ children, value, onValueChange, ...rest }: Props & { value?: string; onValueChange?: (value: string) => void }) =>
  createElement("div", { "data-slot": "tabs", "data-value": value, ...rest }, children);

export const TabsList = ({ children, ...rest }: Props) => createElement("div", { "data-slot": "tabs-list", role: "tablist", ...rest }, children);

export const TabsTrigger = ({ children, value, ...rest }: Props & { value: string }) =>
  createElement("button", { type: "button", role: "tab", "data-slot": "tabs-trigger", "data-value": value, ...rest }, children);

export const TabsContent = ({ children, value, ...rest }: Props & { value: string }) =>
  createElement("div", { role: "tabpanel", "data-slot": "tabs-content", "data-value": value, ...rest }, children);

export const ResizablePanelGroup = ({ children, ...rest }: Props) => createElement("div", { "data-slot": "resizable-panel-group", ...rest }, children);
export const ResizablePanel = ({ children, ...rest }: Props) => createElement("div", { "data-slot": "resizable-panel", ...rest }, children);
export const ResizableHandle = ({ ...rest }: Props) => createElement("div", { "data-slot": "resizable-handle", ...rest });

export const cn = (...classes: unknown[]) => classes.filter(Boolean).join(" ");

export async function copyTextToClipboard(text: string): Promise<void> {
  fake.copied.push(text);
}

// --- i18n --------------------------------------------------------------------------------

/** Mutable current locale (`en`, `fr`, ...), read by `i18n.language()` and every registered `t`. */
export const fakeLocale = { current: "en" as string };
export function setLocale(locale: string) {
  fakeLocale.current = locale;
}

type Messages = { [key: string]: string | Messages };
function lookup(bundle: Messages | undefined, key: string): string | undefined {
  let node: string | Messages | undefined = bundle;
  for (const part of key.split(".")) node = node && typeof node === "object" ? node[part] : undefined;
  return typeof node === "string" ? node : undefined;
}
function translate(bundle: Messages | undefined, key: string, values: Record<string, unknown> = {}): string {
  const message = lookup(bundle, key);
  if (message === undefined) return key;
  return message.replace(/\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g, (_, name: string) => String(values[name] ?? ""));
}
const bundles = new Map<string, Record<string, Messages>>();
export const i18n = {
  register(namespace: string, messages: Record<string, Messages>) {
    bundles.set(namespace, messages);
    return (key: string, values?: Record<string, unknown>) => translate(messages[fakeLocale.current] ?? messages.en, key, values);
  },
  useTranslation(namespace: string) {
    const namespaceBundles = bundles.get(namespace);
    return {
      t: (key: string, values?: Record<string, unknown>) =>
        translate(namespaceBundles?.[fakeLocale.current] ?? namespaceBundles?.en, key, values),
      language: fakeLocale.current,
    };
  },
  /** The current UI language (`en`, `fr`, ...), for locale-sensitive formatting (MON-2244). */
  language(): string {
    return fakeLocale.current;
  },
};
