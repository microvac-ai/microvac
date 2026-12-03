import type { ComponentProps } from "react";
import { IssueThreadInteractionCard } from "@/components/IssueThreadInteractionCard";
import { PageSlot } from "./PageSlot";

export type InteractionCardProps = ComponentProps<typeof IssueThreadInteractionCard>;

/**
 * The card of an agent interaction: the `interaction-card` occupant, given
 * the upstream card's props, else the upstream card itself. The issue thread
 * renders this instead of `IssueThreadInteractionCard`, so the Decisions page
 * and the thread show the same card (`docs/microvac/decisions.md`).
 */
export function InteractionCardSlot(props: InteractionCardProps) {
  return <PageSlot slot="interaction-card" props={props} fallback={<IssueThreadInteractionCard {...props} />} />;
}
