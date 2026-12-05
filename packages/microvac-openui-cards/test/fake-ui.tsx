/**
 * A stand-in for Microvac UI in tests: the surface `src/microvac-ui.d.ts`
 * declares, with plain elements.
 */
import { createElement, type ReactNode } from "react";

type AnyProps = Record<string, any> & { children?: ReactNode };

function plain(tag: string, marker: string) {
  return function Plain({ children, variant, size, asChild, ...rest }: AnyProps) {
    return createElement(tag, { ...rest, [`data-ui`]: marker, "data-variant": variant }, children);
  };
}

export const version = "1.4.0";
export function requireVersion() {}
export const cn = (...classes: unknown[]) => classes.filter(Boolean).join(" ");

export const Button = plain("button", "button");
export const Badge = plain("span", "badge");
export const Label = plain("label", "label");
export const Input = (props: AnyProps) => createElement("input", props);
export const Textarea = (props: AnyProps) => createElement("textarea", props);
export function Checkbox({ checked, onCheckedChange, ...rest }: AnyProps) {
  return createElement("input", { ...rest, type: "checkbox", checked, onChange: () => onCheckedChange?.(!checked) });
}
export function MarkdownBody({ children, mediaMode }: { children: string; mediaMode?: string }) {
  return createElement("div", { "data-markdown": mediaMode ?? "render" }, children);
}
export const Tabs = plain("div", "tabs");
export const TabsList = plain("div", "tabs-list");
export const TabsTrigger = plain("button", "tabs-trigger");
export const TabsContent = plain("div", "tabs-content");
export function Collapsible({ children, open }: AnyProps) {
  return createElement("div", { "data-ui": "collapsible", "data-open": open ? "true" : "false" }, children);
}
export const CollapsibleTrigger = plain("button", "collapsible-trigger");
export const CollapsibleContent = plain("div", "collapsible-content");

export const registered: [string, string, unknown][] = [];
export const cards = {
  register(plugin: string, type: string, renderer: unknown) {
    const row: [string, string, unknown] = [plugin, type, renderer];
    registered.push(row);
    return () => void registered.splice(registered.indexOf(row), 1);
  },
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
