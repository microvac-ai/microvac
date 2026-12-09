import { Check, ChevronDown } from "lucide-react";
import { useCompany } from "@/context/CompanyContext";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useTranslation } from "@/i18n";
import { cn } from "@/lib/utils";
import { CompanyChip } from "./CompanyChip";
import { useAllCompaniesMode } from "./mode";

/**
 * The company of a new task, asked in All companies mode only (ADR 0026). It
 * starts on the company used last (the remembered company selection) and
 * changing it changes that selection, so the next task starts there too.
 */
export function AllCompaniesTaskCompanyPicker({ disabled = false }: { disabled?: boolean }) {
  const { t } = useTranslation();
  const allMode = useAllCompaniesMode();
  const { companies, selectedCompanyId, setSelectedCompanyId } = useCompany();
  if (!allMode) return null;
  const active = companies.filter((company) => company.status !== "archived");
  const current = active.find((company) => company.id === selectedCompanyId) ?? null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild disabled={disabled}>
        <button
          type="button"
          data-new-task-company={current?.issuePrefix ?? ""}
          aria-label={t("microvac.allCompanies.newTaskCompany")}
          className="inline-flex h-7 items-center gap-1.5 rounded-md border border-border px-1.5 text-xs font-medium text-foreground hover:bg-accent/50 disabled:opacity-50"
        >
          {current ? <CompanyChip company={current} className="border-0 bg-transparent" /> : t("microvac.allCompanies.newTaskCompany")}
          <ChevronDown className="size-3 text-muted-foreground" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        {active.map((company) => (
          <DropdownMenuItem
            key={company.id}
            onSelect={() => setSelectedCompanyId(company.id)}
            className="gap-2 text-sm"
          >
            <CompanyChip company={company} />
            <span className="min-w-0 flex-1 truncate">{company.name}</span>
            <Check className={cn("size-3.5", company.id === selectedCompanyId ? "opacity-100" : "opacity-0")} />
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
