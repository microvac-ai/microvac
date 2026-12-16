import { i18n } from "@microvac/ui";
import { messages, NAMESPACE } from "./messages.js";

/** The plugin's `t`, for code outside components (labels). */
export const t = i18n.register(NAMESPACE, messages);
