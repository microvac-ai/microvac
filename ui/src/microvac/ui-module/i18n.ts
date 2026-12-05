import { i18n, useTranslation as useHostTranslation } from "@/i18n";

/**
 * Translation for client plugins (Microvac UI 1.5, ADR 0020). A plugin ships
 * its own messages, at least English, and registers them under a namespace
 * of its own: `register` returns the plugin's `t`, and components call
 * `useTranslation(namespace)` so they render again when the user changes
 * language. A language the plugin does not ship falls back to English.
 */

/** Nested messages, as in the host's locale files: `{ page: { title: "Blocked" } }`. */
export interface PluginMessages {
  [key: string]: string | PluginMessages;
}

export type PluginTranslate = (key: string, values?: Record<string, unknown>) => string;

function namespaceOf(namespace: string): string {
  if (!/^[a-z0-9][a-z0-9._-]*$/i.test(namespace)) throw new Error(`invalid translation namespace "${namespace}"`);
  return `plugin:${namespace}`;
}

/** Registers a plugin's messages by language (`{ en, fr }`) and returns its `t`. */
export function register(namespace: string, messages: Record<string, PluginMessages>): PluginTranslate {
  const ns = namespaceOf(namespace);
  if (!messages.en) throw new Error(`plugin messages "${namespace}" must include English`);
  for (const [language, bundle] of Object.entries(messages)) {
    i18n.addResourceBundle(language, ns, bundle, true, true);
  }
  return (key, values) => i18n.t(key, { ...values, ns });
}

/** The plugin's `t` and the current language; the component renders again on a language change. */
export function useTranslation(namespace: string): { t: PluginTranslate; language: string } {
  const ns = namespaceOf(namespace);
  const { t, i18n: instance } = useHostTranslation(ns);
  return { t: (key, values) => t(key, { ...values, ns }), language: instance.language };
}

/** The current UI language (`en`, `fr`, ...). */
export function language(): string {
  return i18n.language;
}

export const pluginI18n = Object.freeze({ register, useTranslation, language });
