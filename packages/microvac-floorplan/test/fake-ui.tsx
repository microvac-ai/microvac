/**
 * A stand-in for Microvac UI in tests: the surface `src/microvac-ui.d.ts`
 * declares, with plain elements and a scripted floorplan API.
 */
import { createElement, useEffect, useRef, useState, type ReactNode } from "react";

type Handler = (path: string, body?: unknown) => unknown;

export const fake = {
  calls: [] as unknown[][],
  toasts: [] as { title: string; body?: string; tone?: string }[],
  breadcrumbs: [] as { label: string; href?: string }[],
  get: (() => undefined) as Handler,
  post: (() => ({})) as Handler,
  put: (() => ({})) as Handler,
  pathname: "/MON/floorplan",
  reset() {
    this.pathname = "/MON/floorplan";
    this.calls = [];
    this.toasts = [];
    this.breadcrumbs = [];
    this.get = () => undefined;
    this.post = () => ({});
    this.put = () => ({});
  },
};

export const api = {
  async get(path: string) {
    fake.calls.push(["get", path]);
    return fake.get(path);
  },
  async post(path: string, body: unknown) {
    fake.calls.push(["post", path, body]);
    return fake.post(path, body);
  },
  async put(path: string, body: unknown) {
    fake.calls.push(["put", path, body]);
    return fake.put(path, body);
  },
};

export const version = "1.5.0";
export function requireVersion() {}

/** Runs the query function: resolved data after one tick, again on `refetch` or a new key. */
export function useQuery<T>(options: { queryKey: readonly unknown[]; queryFn: () => Promise<T>; enabled?: boolean }) {
  const [state, setState] = useState<{ data?: T; error: unknown; isPending: boolean }>({ error: null, isPending: true });
  const [tick, setTick] = useState(0);
  const queryFn = useRef(options.queryFn);
  queryFn.current = options.queryFn;
  const key = JSON.stringify(options.queryKey);
  useEffect(() => {
    if (options.enabled === false) return;
    let live = true;
    queryFn.current().then(
      (data) => live && setState({ data, error: null, isPending: false }),
      (error) => live && setState((current) => ({ ...current, error, isPending: false })),
    );
    return () => void (live = false);
  }, [tick, key, options.enabled]);
  return { ...state, refetch: async () => setTick((value) => value + 1) };
}
export function useQueryClient() {
  return { invalidateQueries: async () => undefined };
}
export function useSelectedCompany() {
  return { companyId: "c1", company: { issuePrefix: "MON" } };
}
export function useBreadcrumbs(crumbs: readonly { label: string; href?: string }[]) {
  fake.breadcrumbs = crumbs.map((crumb) => ({ ...crumb }));
}
export function useToast() {
  return (input: { title: string; body?: string; tone?: string }) => void fake.toasts.push(input);
}

type Props = { children?: ReactNode } & Record<string, unknown>;
/** The host router, scripted: `fake.pathname` is the current route; `Link` prefixes like the host's. */
export function useLocation() {
  return { pathname: fake.pathname };
}
export const Link = ({ to, children, ...rest }: Props & { to: string }) => createElement("a", { href: `/MON${to}`, ...rest }, children);
export const Button = ({ variant: _variant, size: _size, children, ...rest }: Props) => createElement("button", rest, children);
export const Badge = ({ variant: _variant, children, ...rest }: Props) => createElement("span", rest, children);
export function cn(...classes: unknown[]) {
  return classes.filter(Boolean).join(" ");
}
export function relativeTime() {
  return "2h ago";
}

/** Microvac UI 1.5 translation, English only: what the host gives when the UI is in English. */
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
