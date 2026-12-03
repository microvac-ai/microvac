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
