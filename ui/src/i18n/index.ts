import i18n, { type InitOptions, type TOptions } from "i18next";
import { initReactI18next, useTranslation as useReactI18nextTranslation } from "react-i18next";

import { DEFAULT_LOCALE, i18nextResources, supportedLocales } from "./locales";
import { registerUpstreamMessages } from "../microvac/i18n/upstream";

/**
 * Picks the best already-shipped locale for the browser's language list, or
 * `DEFAULT_LOCALE` when none matches. Tries an exact tag first ("pt-BR"),
 * then the base language ("pt"). Used on first visit, before any account
 * choice exists — see ADR 0020 and `useSyncAccountLocale`.
 */
export function resolveBrowserLocale(
  languages: readonly string[] = typeof navigator !== "undefined" ? navigator.languages ?? [navigator.language] : [],
): string {
  const available = new Set(supportedLocales);
  for (const tag of languages) {
    if (available.has(tag)) return tag;
    const base = tag.split("-")[0];
    if (available.has(base)) return base;
  }
  return DEFAULT_LOCALE;
}

const i18nextOptions: InitOptions = {
  resources: i18nextResources,
  lng: resolveBrowserLocale(),
  fallbackLng: DEFAULT_LOCALE,
  supportedLngs: supportedLocales,
  defaultNS: "translation",
  interpolation: { escapeValue: false },
  returnObjects: false,
  initAsync: false,
};

void i18n.use(initReactI18next).init(i18nextOptions).catch((error: unknown) => {
  console.error("Failed to initialize i18next", error);
});
// Microvac: text of the upstream pages, English and French (ADR 0020).
registerUpstreamMessages(i18n);

export function t(key: string, options: TOptions = {}) {
  return i18n.t(key, options);
}

/** Switches the active UI language. Pass `null` to follow the browser. */
export function setLocale(locale: string | null) {
  void i18n.changeLanguage(locale ?? resolveBrowserLocale());
}

// Screen readers and the browser's spell check read the page language.
i18n.on("languageChanged", (language) => {
  if (typeof document !== "undefined") document.documentElement.lang = language;
});

export const useTranslation = useReactI18nextTranslation;
export { i18n };
