import { Layers } from "lucide-react";
import type { Company } from "@paperclipai/shared";
import { CompanyPatternIcon } from "@/components/CompanyPatternIcon";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { useTranslation } from "@/i18n";
import { cn } from "@/lib/utils";

/** The company of a row in an All companies list: its icon and its task prefix. */
export function CompanyChip({ company, className }: { company: Pick<Company, "name" | "issuePrefix" | "logoUrl"> | null | undefined; className?: string }) {
  if (!company) return null;
  return (
    <span
      data-company-chip={company.issuePrefix}
      title={company.name}
      className={cn(
        "inline-flex h-5 shrink-0 items-center gap-1 rounded-md border border-border bg-muted/40 pl-0.5 pr-1.5 text-(length:--text-nano) font-medium tabular-nums text-muted-foreground",
        className,
      )}
    >
      <CompanyPatternIcon companyName={company.name} logoUrl={company.logoUrl} className="size-4 rounded-sm text-[8px]" />
      {company.issuePrefix}
    </span>
  );
}

/** Stands in for a company icon when « All companies » is selected. */
export function AllCompaniesIcon({ className }: { className?: string }) {
  return (
    <span className={cn("inline-flex shrink-0 items-center justify-center rounded-md bg-primary/15 text-primary", className)} aria-hidden>
      <Layers className="size-3.5" />
    </span>
  );
}

/** The « All companies » entry of the company menu (ADR 0026). */
export function AllCompaniesMenuItem({ selected, onSelect, className, iconClassName }: {
  selected: boolean;
  onSelect: () => void;
  className?: string;
  iconClassName?: string;
}) {
  const { t } = useTranslation();
  return (
    <DropdownMenuItem
      data-all-companies-entry=""
      onSelect={onSelect}
      className={cn(className, selected && "bg-accent/50")}
      aria-current={selected ? "true" : undefined}
    >
      <AllCompaniesIcon className={iconClassName} />
      <span className="min-w-0 flex-1 truncate font-medium">{t("microvac.allCompanies.label")}</span>
    </DropdownMenuItem>
  );
}
