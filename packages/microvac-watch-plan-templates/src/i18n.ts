import { i18n } from "@microvac/ui";
import { messages, NAMESPACE } from "./messages.js";

/** The plugin's `t`, for code outside components (labels, confirmations). */
export const t = i18n.register(NAMESPACE, messages);

/** The plugin's `t` in a component, which renders again when the UI language changes. */
export function useT() {
  return i18n.useTranslation(NAMESPACE).t;
}
