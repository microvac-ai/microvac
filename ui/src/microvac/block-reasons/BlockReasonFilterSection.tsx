import { Checkbox } from "@/components/ui/checkbox";
import { useTranslation } from "@/i18n";
import { blockReasonLabel } from "./BlockReasonBadge";
import { FILTERABLE_BLOCK_REASONS } from "./filter";

/** "Waiting on" section of the task filter popover. */
export function BlockReasonFilterSection({
  selected,
  onChange,
}: {
  selected: readonly string[] | undefined;
  onChange: (blockReasons: string[]) => void;
}) {
  const { t } = useTranslation();
  const current = selected ?? [];
  const toggle = (id: string) => onChange(current.includes(id) ? current.filter((entry) => entry !== id) : [...current, id]);
  return (
    <div className="space-y-1" data-slot="block-reason-filter">
      <span className="text-xs text-muted-foreground">{t("microvac.blockReasons.waitingOn")}</span>
      <div className="space-y-0.5">
        {FILTERABLE_BLOCK_REASONS.map((id) => (
          <label key={id} className="flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1 hover:bg-accent/50">
            <Checkbox checked={current.includes(id)} onCheckedChange={() => toggle(id)} />
            <span className="text-sm">{blockReasonLabel(id)}</span>
          </label>
        ))}
      </div>
    </div>
  );
}
