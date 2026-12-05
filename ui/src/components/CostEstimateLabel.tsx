import { t as T } from "@/i18n";
import type { CostByAgent } from "@paperclipai/shared";
import { Badge } from "./ui/badge";

/** Use this group's ledger counts, never the page-wide estimate count. */
export function CostEstimateLabel({
  eventCount,
  estimatedEventCount,
}: Partial<Pick<CostByAgent, "eventCount" | "estimatedEventCount">>) {
  if (!estimatedEventCount) return null;
  const allEstimated = estimatedEventCount === eventCount;
  return (
    <Badge
      variant="outline"
      className="font-normal text-muted-foreground"
      title={T("components.CostEstimateLabel.estimatedeventcountEstimatedValueCalculated", { estimatedEventCount, value: estimatedEventCount === 1 ? T("lib.words.charge") : T("lib.words.charges") })}
    >
      {allEstimated ? T("components.CostEstimateLabel.estimated") : T("components.CostEstimateLabel.partiallyEstimated")}
    </Badge>
  );
}
