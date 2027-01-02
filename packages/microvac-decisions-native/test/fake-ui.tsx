/**
 * A stand-in for Microvac UI in tests: the surface `src/microvac-ui.d.ts`
 * declares, with plain elements and a controllable attention feed.
 */
import { createElement, useEffect, useState, type ReactNode } from "react";
import type { AttentionFeed, AttentionItem } from "../src/types.js";
import { attentionResponseEffort } from "../../../ui/src/microvac/attention-response-effort.js";

type Listener = () => void;
type Feeds = { mine: AttentionItem[]; unassigned: AttentionItem[]; company: AttentionItem[] };

export const fake = {
  feeds: { mine: [], unassigned: [], company: [] } as Feeds,
  locationPath: "/MON/decisions",
  multiCompanyItems: [] as (AttentionItem & { companyId?: string })[],
  failedCompanies: [] as { id: string; name: string; issuePrefix: string }[],
  snoozedCompanies: [] as string[],
  /** The subject of each task; null while the plugin that owns subjects is off. */
  subjects: null as Record<string, { id: string; title: string }> | null,
  search: new URLSearchParams(),
  toasts: [] as { title: string }[],
  snoozed: [] as [string, string][],
  woken: [] as string[],
  listeners: new Set<Listener>(),
  decisionTypeColorPrefs: { enabled: false, colors: { grill_question: "blue", gate_confirmation: "violet", artifact_validation: "green" } as Record<string, string> },
  reset() {
    this.feeds = { mine: [], unassigned: [], company: [] };
    this.locationPath = "/MON/decisions";
    this.multiCompanyItems = [];
    this.failedCompanies = [];
    this.snoozedCompanies = [];
    this.subjects = null;
    this.search = new URLSearchParams();
    this.toasts = [];
    this.snoozed = [];
    this.woken = [];
    this.decisionTypeColorPrefs = { enabled: false, colors: { grill_question: "blue", gate_confirmation: "violet", artifact_validation: "green" } };
  },
  /** Replaces the feed and re-renders the readers, like a refetch. */
  publish(feeds: Partial<Feeds>) {
    this.feeds = { ...this.feeds, ...feeds };
    for (const listener of this.listeners) listener();
  },
};

export const version = "1.8.0";
export function requireVersion() {}

export const queryKeys = { attention: (companyId: string) => ["attention", companyId] as const };
export const api = { get: async <T,>(_path: string) => ({ items: fake.multiCompanyItems }) as T };

export function useQueries(options: { queries: readonly { queryKey: readonly unknown[] }[] }) {
  const [, setTick] = useState(0);
  useEffect(() => {
    const listener = () => setTick((tick) => tick + 1);
    fake.listeners.add(listener);
    return () => void fake.listeners.delete(listener);
  }, []);
  return options.queries.map((query) => {
    const view = query.queryKey[query.queryKey.length - 1] as keyof Feeds;
    const data: AttentionFeed = { items: fake.feeds[view] };
    return { data, error: null, isPending: false, dataUpdatedAt: 1, refetch: async () => undefined };
  });
}
export class ApiError extends Error {
  status = 404;
}
export function useQuery<T>(options: { queryKey: readonly unknown[] }) {
  const [, setTick] = useState(0);
  useEffect(() => {
    const listener = () => setTick((tick) => tick + 1);
    fake.listeners.add(listener);
    return () => void fake.listeners.delete(listener);
  }, []);
  if (options.queryKey[1] === "subjects") return { data: fake.subjects as T, error: null, isPending: false, dataUpdatedAt: 1, refetch: async () => undefined };
  return { data: { items: fake.multiCompanyItems, failedCompanies: fake.failedCompanies } as T, error: null, isPending: false, dataUpdatedAt: 1, refetch: async () => undefined };
}
export function useQueryClient() {
  return { invalidateQueries: async () => undefined };
}
export function useSelectedCompany() {
  return fake.locationPath.startsWith("/ALL-COMPANIES/") ? { companyId: null, company: null } : { companyId: "c1", company: { issuePrefix: "MON" } };
}
export function useLocation() { return { pathname: fake.locationPath }; }
export function useViewerId() {
  return "user-1";
}
export function useToast() {
  return (input: { title: string }) => void fake.toasts.push(input);
}
export function useSearchParams(): [URLSearchParams, (next: URLSearchParams) => void] {
  const [search, setSearch] = useState(fake.search);
  return [search, (next) => ((fake.search = next), setSearch(next))];
}

type Props = { children?: ReactNode } & Record<string, unknown>;
const passthrough =
  (tag: string) =>
  ({ children, asChild: _asChild, variant, size: _size, onSelect, open: _open, onOpenChange: _change, align: _align, ...rest }: Props) =>
    createElement(tag, { ...rest, "data-variant": variant, onClick: onSelect ?? rest.onClick }, children);

export const Link = ({ to, children, ...rest }: Props) => createElement("a", { href: to, ...rest }, children);
export const Button = ({ variant = "default", ...rest }: Props) =>
  passthrough("button")({ ...rest, variant, "data-slot": "button" });
export const Badge = passthrough("span");
export const MarkdownBody = ({ children }: Props) => createElement("div", { "data-markdown": true }, children);
export const DropdownMenu = ({ children, open }: Props) => createElement("div", { "data-menu-open": String(Boolean(open)) }, children);
export const DropdownMenuTrigger = passthrough("div");
export const DropdownMenuContent = passthrough("div");
export const DropdownMenuItem = passthrough("button");
export const DropdownMenuLabel = passthrough("span");
export const DropdownMenuSeparator = () => null;
export const cn = (...classes: unknown[]) => classes.filter(Boolean).join(" ");
export const relativeTime = () => "1h ago";
export const CompanyChip = ({
  name,
  issuePrefix,
  logoUrl: _logoUrl,
}: {
  name: string | null | undefined;
  issuePrefix: string | null | undefined;
  logoUrl?: string | null;
}) => (issuePrefix ? createElement("span", { "data-company-chip": issuePrefix, title: name ?? issuePrefix }, issuePrefix) : null);

/** An answer form like upstream's: two options and a primary Send button that answers the card. */
function AnswerForm({ item }: { item: AttentionItem }) {
  const [picked, setPicked] = useState<number | null>(null);
  const answer = () => {
    const keep = (items: AttentionItem[]) => items.filter((other) => other.id !== item.id);
    fake.publish({ mine: keep(fake.feeds.mine), unassigned: keep(fake.feeds.unassigned), company: keep(fake.feeds.company) });
  };
  const prompt = item.subject.metadata?.prompt;
  return createElement(
    "div",
    { "data-answer-form": item.id },
    typeof prompt === "string" ? createElement("div", { "data-decision-note": "" }, prompt) : null,
    ["Yes", "No"].map((label, index) =>
      createElement("button", { key: label, role: "radio", "aria-checked": picked === index, onClick: () => setPicked(index) }, label),
    ),
    createElement("button", { "data-slot": "button", "data-variant": "default", onClick: answer }, "Send"),
  );
}

export const decisions = {
  listAttention: async () => ({ items: [] }),
  foldObligations: (items: readonly AttentionItem[]) => ({ cards: [...items] }),
  responseEffort: (item: AttentionItem) => attentionResponseEffort(item as unknown as Parameters<typeof attentionResponseEffort>[0]),
  snooze: async (companyId: string, item: AttentionItem, until: string) => (fake.snoozedCompanies.push(companyId), fake.snoozed.push([item.id, until])),
  wake: async (_companyId: string, item: AttentionItem) => void fake.woken.push(item.id),
  AnswerForm,
  History: () => null,
  tone: (_item: AttentionItem) => ({ accent: "bg-sky-500", icon: "text-sky-600", chip: "border-sky-500/60" }),
  sourceMeta: (kind: string) => ({ label: kind, icon: (props: { className?: string }) => createElement("svg", { "data-source-icon": kind, className: props.className }) }),
  severityBadge: (severity: string) =>
    severity === "critical" || severity === "high" ? { label: severity, className: `severity-${severity}` } : null,
  typeColor: {
    useDecisionTypeColorPrefs: () => ({ prefs: fake.decisionTypeColorPrefs }),
    cardTypeForKind: (kind: string) =>
      kind === "ask_user_questions" ? "grill_question" : kind === "request_confirmation" ? "gate_confirmation" : kind === "artifact_validation" ? "artifact_validation" : null,
    hueColorVar: (hue: string) => `var(--fake-${hue})`,
    hueTintVars: (hue: string) => ({ backgroundColor: `var(--fake-${hue}-bg)`, borderColor: `var(--fake-${hue}-border)` }),
  },
};

export const upstream = {
  InteractionCard: (props: { presentationVariant?: string; interaction?: { prompt?: string } }) =>
    createElement(
      "div",
      { "data-variant": String(props.presentationVariant ?? "default") },
      props.interaction?.prompt ? createElement("div", { "data-decision-note": "" }, props.interaction.prompt) : null,
      createElement("button", { "data-slot": "button", "data-variant": "default" }, "Confirm"),
    ),
};

/** The card body registry's host frame, reduced to what the plugin passes it. */
export const cards = {
  PluginCard: (props: { interaction: { id: string; title?: string | null } }) =>
    createElement("div", { "data-plugin-card": props.interaction.id }, props.interaction.title ?? "Card"),
};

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
