/**
 * Client face of the `decisions-classic` plugin: the upstream Decisions page
 * and interaction card, wrapped untouched (ADR 0009). Its count is the
 * upstream one, so it gives no count hook.
 */
import { upstream } from "@microvac/ui";

export const name = "@microvac/plugin-decisions-classic";
export const inject = ["pages"];

interface PagesContext {
  pages: { provide(slot: string, occupant: { id: string; component: unknown }): () => void };
}

export function apply(ctx: PagesContext) {
  ctx.pages.provide("decisions", { id: name, component: upstream.DecisionsPage });
  ctx.pages.provide("interaction-card", { id: name, component: upstream.InteractionCard });
}
