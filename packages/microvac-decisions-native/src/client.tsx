/**
 * Client face of the `decisions-native` plugin (`docs/microvac/decisions.md`):
 * the Microvac Decisions page and the answer-first interaction card, given to
 * the page slots, plus the page's navigation count. Answer forms are
 * upstream's, reached through Microvac UI (`decisions.AnswerForm`).
 */
import { useRef } from "react";
import { cards, upstream } from "@microvac/ui";
import { useQuestionFold } from "./fold.js";
import { DecisionsPage } from "./page.js";
import type { InteractionCardProps } from "./types.js";
import { useNativeDecisionCount } from "./useNativeDecisions.js";

export const name = "@microvac/plugin-decisions-native";
export const inject = ["pages"];

interface PagesContext {
  pages: {
    provide(
      slot: string,
      occupant: { id: string; component: unknown; useCount?: (context: { companyId: string | null; allCompanies?: boolean }) => number | undefined },
    ): () => void;
  };
}

/**
 * The issue thread card: a pending decision shows answer-first, as on the
 * Decisions page, its long question folded. The wrapper has no box of its own.
 */
export function AnswerFirstInteractionCard(props: InteractionCardProps) {
  const pending = props.interaction?.status === "pending";
  const ref = useRef<HTMLDivElement>(null);
  useQuestionFold(ref, pending);
  // A plugin card is drawn by its plugin, through the Microvac UI card body registry (ADR 0015).
  if (props.interaction?.kind === "plugin_card") return <cards.PluginCard interaction={props.interaction} />;
  return (
    <div ref={ref} className="contents">
      <upstream.InteractionCard {...props} presentationVariant={pending ? "coordinator-decision" : props.presentationVariant} />
    </div>
  );
}

export function apply(ctx: PagesContext) {
  ctx.pages.provide("decisions", { id: name, component: DecisionsPage, useCount: useNativeDecisionCount });
  ctx.pages.provide("interaction-card", { id: name, component: AnswerFirstInteractionCard });
}
