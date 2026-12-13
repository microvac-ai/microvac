import { useEffect, useId, useState } from "react";
import { AlertTriangle } from "lucide-react";
import { cn } from "../lib/utils";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { t as T } from "@/i18n";
import { quotaBudgetWindowLabel, validateQuotaThresholdInput, type QuotaBudgetWindowKind } from "../lib/quota-budget";

function formatResetsAt(resetsAt: string | null): string | null {
  if (!resetsAt) return null;
  const date = new Date(resetsAt);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleString();
}

/**
 * One quota_percent budget threshold (ADR 0031): a per-window input bounded
 * to 1-100, plus — on the agent scope — the current percent consumed and
 * the next reset, or a fail-closed warning when the account reports no
 * quota at all.
 */
export function QuotaBudgetCard({
  windowKind,
  scopeType,
  amount,
  isOverride = false,
  companyDefault = null,
  currentPercent = null,
  nextResetAt = null,
  quotaAvailable,
  onSave,
  isSaving = false,
  compact = false,
}: {
  windowKind: QuotaBudgetWindowKind;
  scopeType: "company" | "agent";
  amount: number | null;
  isOverride?: boolean;
  companyDefault?: number | null;
  currentPercent?: number | null;
  nextResetAt?: string | null;
  quotaAvailable?: boolean;
  onSave: (amount: number) => void;
  isSaving?: boolean;
  compact?: boolean;
}) {
  const [draft, setDraft] = useState(amount != null ? String(amount) : "");
  useEffect(() => setDraft(amount != null ? String(amount) : ""), [amount]);

  const inputId = useId();
  const errorId = useId();
  const validation = validateQuotaThresholdInput(draft);
  const canSave = validation.error === null && validation.amount !== amount;
  const resetLabel = formatResetsAt(nextResetAt);
  const showQuotaWarning = scopeType === "agent" && quotaAvailable === false;

  return (
    <Card className={cn("overflow-hidden border-border/70 bg-card/80", compact ? "" : "shadow-(--shadow-extract-2)")}>
      <CardHeader className={cn("gap-3", compact ? "px-4 pt-4 pb-2" : "px-5 pt-5 pb-3")}>
        <CardTitle className="text-base">{quotaBudgetWindowLabel(windowKind)}</CardTitle>
        <CardDescription>
          {scopeType === "company"
            ? T("components.QuotaBudgetCard.companyWideDefaultForThis")
            : isOverride
              ? T("components.QuotaBudgetCard.agentSpecificThresholdFor")
              : T("components.QuotaBudgetCard.usingTheCompanyDefaultOf", { companyDefault: companyDefault ?? 0 })}
        </CardDescription>
      </CardHeader>
      <CardContent className={cn("space-y-4", compact ? "px-4 pb-4 pt-0" : "px-5 pb-5 pt-0")}>
        {scopeType === "agent" ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-xl border border-border/70 bg-black/[0.18] px-4 py-3">
              <div className="text-(length:--text-micro) uppercase tracking-(--tracking-caps) text-muted-foreground">
                {T("components.QuotaBudgetCard.currentUsage")}
              </div>
              <div className="mt-2 text-xl font-semibold tabular-nums">
                {quotaAvailable === false || currentPercent == null
                  ? T("components.QuotaBudgetCard.unavailable")
                  : `${Math.round(currentPercent)}%`}
              </div>
            </div>
            <div className="rounded-xl border border-border/70 bg-black/[0.18] px-4 py-3">
              <div className="text-(length:--text-micro) uppercase tracking-(--tracking-caps) text-muted-foreground">
                {T("components.QuotaBudgetCard.nextReset")}
              </div>
              <div className="mt-2 text-xl font-semibold tabular-nums">
                {resetLabel ?? T("components.QuotaBudgetCard.unavailable")}
              </div>
            </div>
          </div>
        ) : null}

        {showQuotaWarning ? (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm text-amber-900 dark:text-amber-100"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <div>{T("components.QuotaBudgetCard.thisAccountDoesNotReport")}</div>
          </div>
        ) : null}

        <div className="flex flex-col gap-3 rounded-xl border border-border/70 bg-background/50 p-3 sm:flex-row sm:items-end">
          <div className="min-w-0 flex-1">
            <label className="text-(length:--text-micro) uppercase tracking-(--tracking-caps) text-muted-foreground" htmlFor={inputId}>
              {T("components.QuotaBudgetCard.thresholdPercent")}
            </label>
            <Input
              id={inputId}
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              className="mt-2"
              inputMode="numeric"
              placeholder="80"
              aria-invalid={validation.error !== null}
              aria-describedby={validation.error !== null ? errorId : undefined}
            />
          </div>
          <Button
            onClick={() => { if (validation.error === null) onSave(validation.amount); }}
            disabled={!canSave || isSaving}
          >
            {isSaving ? T("components.QuotaBudgetCard.saving") : T("components.QuotaBudgetCard.saveThreshold")}
          </Button>
        </div>
        {validation.error !== null ? (
          <p id={errorId} role="alert" className="text-xs text-destructive">
            {T("components.QuotaBudgetCard.enterAWholeNumberBetween")}
          </p>
        ) : null}
      </CardContent>
    </Card>
  );
}
