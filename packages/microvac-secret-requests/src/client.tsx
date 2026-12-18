import { cards } from "@microvac/ui";
import { SecretRequestCardBody } from "./SecretRequestCard.js";
import { SecretScopeSection } from "./SecretScope.js";

/**
 * Secret request client (ADR 0019 / MON-1853, MON-1837): the card renderer
 * under the `request_secret` interaction kind, and a secret's scope on the
 * Secrets page (`microvac.secret-detail` slot). Stopping this plugin lets
 * both go: a `request_secret` interaction draws nothing and the Secrets page
 * shows no scope section until the plugin runs again — the route already
 * answers a clean 409 (MON-1842) while it is off.
 */
export const name = "@microvac/plugin-secret-requests/client";
export const inject = ["slots"];

/** `MICROVAC_SECRET_DETAIL_SLOT` in `@paperclipai/shared`. */
export const SECRET_DETAIL_SLOT = "microvac.secret-detail";

/** `SecretDetailContext` in `@paperclipai/shared`. */
interface SecretDetailOwner {
  context?: { companyId?: string; secretId?: string };
}

type ClientContext = {
  slots: { register(options: { name: string; id: string }, component: (props: never) => unknown): () => void };
  effect(execute: () => () => void, label?: string): unknown;
};

/** Renders the scope section when the page names the selected secret. */
export function SecretDetailOccupant(props: SecretDetailOwner) {
  const context = props.context;
  if (!context?.companyId || !context.secretId) return null;
  return <SecretScopeSection companyId={context.companyId} secretId={context.secretId} />;
}

export function apply(ctx: ClientContext) {
  ctx.effect(() => cards.registerKind("request_secret", SecretRequestCardBody), "secret-requests/card");
  ctx.effect(
    () => ctx.slots.register({ name: SECRET_DETAIL_SLOT, id: name }, SecretDetailOccupant),
    "secret-requests/secret-detail",
  );
}
