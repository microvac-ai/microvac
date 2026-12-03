/**
 * A stand-in for Microvac UI in tests: the surface `src/microvac-ui.d.ts`
 * declares, with plain elements and a controllable attention feed.
 */
import { createElement, useEffect, useState, type ReactNode } from "react";
import type { AttentionFeed, AttentionItem } from "../src/types.js";

type Listener = () => void;
type Feeds = { mine: AttentionItem[]; unassigned: AttentionItem[]; company: AttentionItem[] };

export const fake = {
  feeds: { mine: [], unassigned: [], company: [] } as Feeds,
  search: new URLSearchParams(),
  toasts: [] as { title: string }[],
  snoozed: [] as [string, string][],
  woken: [] as string[],
  listeners: new Set<Listener>(),
  reset() {
    this.feeds = { mine: [], unassigned: [], company: [] };
    this.search = new URLSearchParams();
    this.toasts = [];
    this.snoozed = [];
    this.woken = [];
  },
  /** Replaces the feed and re-renders the readers, like a refetch. */
  publish(feeds: Partial<Feeds>) {
    this.feeds = { ...this.feeds, ...feeds };
    for (const listener of this.listeners) listener();
  },
};

export const version = "1.1.0";
export function requireVersion() {}

export const queryKeys = { attention: (companyId: string) => ["attention", companyId] as const };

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
export function useQueryClient() {
  return { invalidateQueries: async () => undefined };
}
export function useSelectedCompany() {
  return { companyId: "c1", company: { issuePrefix: "MON" } };
}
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
  snooze: async (_companyId: string, item: AttentionItem, until: string) => void fake.snoozed.push([item.id, until]),
  wake: async (_companyId: string, item: AttentionItem) => void fake.woken.push(item.id),
  AnswerForm,
  History: () => null,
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
