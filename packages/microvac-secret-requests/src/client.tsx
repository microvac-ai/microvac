import { cards } from "@microvac/ui";
import { SecretRequestCardBody } from "./SecretRequestCard.js";

/**
 * Secret request card client (ADR 0019 / MON-1853): registers under the
 * `request_secret` interaction kind. Stopping this plugin lets the renderer
 * go, so a `request_secret` interaction draws nothing until the plugin runs
 * again — the route already answers a clean 409 (MON-1842) while it is off.
 */
export const name = "@microvac/plugin-secret-requests/client";
export const inject = [];

type ClientContext = { effect(execute: () => () => void, label?: string): unknown };

export function apply(ctx: ClientContext) {
  ctx.effect(() => cards.registerKind("request_secret", SecretRequestCardBody), "secret-requests/card");
}
