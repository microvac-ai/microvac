/**
 * A stand-in for Microvac UI in tests: the surface `src/microvac-ui.d.ts`
 * declares, with plain elements. Modeled on
 * `packages/microvac-openui-cards/test/fake-ui.tsx`.
 */
import { createElement, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";

type AnyProps = Record<string, any> & { children?: ReactNode };

export const api = {
  get: async (_path: string): Promise<any> => { throw new Error("unmocked api.get"); },
  post: async (_path: string, _body?: unknown): Promise<any> => { throw new Error("unmocked api.post"); },
  put: async (_path: string, _body?: unknown): Promise<any> => { throw new Error("unmocked api.put"); },
};
export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
export const queryKeys = { agents: { list: (companyId: string) => ["agents", companyId] as const } };
export { useMutation, useQuery, useQueryClient };
export function invalidateInteractionRecordViews(_client: QueryClient, _companyId: string, _interaction: unknown) {}

export const Button = ({ children, variant, size, asChild, ...rest }: AnyProps) =>
  createElement("button", { ...rest, "data-ui": "button", "data-variant": variant }, children);
export const Input = (props: AnyProps) => createElement("input", props);
export function Checkbox({ checked, onCheckedChange, ...rest }: AnyProps) {
  return createElement("input", { ...rest, type: "checkbox", checked, onChange: () => onCheckedChange?.(!checked) });
}
export function MarkdownBody({ children }: { children: string }) {
  return createElement("div", { "data-markdown": "render" }, children);
}

export const registeredKinds: [string, unknown][] = [];
export const cards = {
  registerKind(kind: string, renderer: unknown) {
    const row: [string, unknown] = [kind, renderer];
    registeredKinds.push(row);
    return () => void registeredKinds.splice(registeredKinds.indexOf(row), 1);
  },
  lookupKind(kind: string) {
    return registeredKinds.find(([k]) => k === kind)?.[1] ?? null;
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
