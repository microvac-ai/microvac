import type { i18n as I18n } from "i18next";
import en from "./en.json";
import fr from "./fr.json";

/**
 * Text of the upstream pages (ADR 0020), kept apart from `locales/*.json`:
 * only English and French carry it, and every other language falls back to
 * English through i18next instead of copying thousands of English strings
 * into 38 files. Keys follow the source path: `pages.audit.AuditFeed.exportFailed`.
 */
export const upstreamMessages = { en, fr } as const;

export const UPSTREAM_NAMESPACE = "upstream";

/**
 * Adds the upstream page text as its own namespace, looked up after the
 * default one, so `t("pages.…")` finds it without merging it into (and
 * mutating) the shared locale files.
 */
export function registerUpstreamMessages(i18n: I18n) {
  for (const [language, messages] of Object.entries(upstreamMessages)) {
    i18n.addResourceBundle(language, UPSTREAM_NAMESPACE, messages, true, false);
  }
  i18n.options.fallbackNS = [UPSTREAM_NAMESPACE];
}
