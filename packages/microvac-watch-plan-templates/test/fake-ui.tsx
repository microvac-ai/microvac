/**
 * Test stand-in for `@microvac/ui` (the page provides the real module at run
 * time; `vitest.config.ts` aliases it here). Same surface as
 * `src/microvac-ui.d.ts`, no behaviour.
 */
import type { ReactNode } from "react";

export const version = "1.10.0";
export function requireVersion() {}
export function useQuery() {
  return { data: undefined, error: null, isPending: true, refetch: async () => undefined };
}
export function useQueryClient() {
  return { invalidateQueries: async () => {} };
}
export function useSelectedCompany() {
  return { companyId: null, company: null };
}
export function useToast() {
  return () => {};
}
export const api = {
  get: async () => undefined,
  post: async () => undefined,
  put: async () => undefined,
  patch: async () => undefined,
  delete: async () => undefined,
};
const Passthrough = ({ children }: { children?: ReactNode }) => <>{children}</>;
export const Button = Passthrough;
export const Input = Passthrough;
export const Checkbox = Passthrough;
export const Label = Passthrough;
export function cn(...classes: unknown[]) {
  return classes.filter(Boolean).join(" ");
}

/** Microvac UI 1.10 translation, English only: what the host gives when the UI is in English. */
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
