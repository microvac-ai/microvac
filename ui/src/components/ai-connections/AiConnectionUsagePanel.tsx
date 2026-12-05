import { t as T } from "@/i18n";
import { useMutation } from "@tanstack/react-query";
import type { AiConnectionUsage, AiConnectionUsageLimit, AiManagedConnectionSummary } from "@paperclipai/shared";
import { supportsAiConnectionUsage } from "@paperclipai/shared";
import { aiConnectionsApi } from "@/api/ai-connections";
import { describeError } from "@/api/errors";
import { Button } from "@/components/ui/button";
import { QuotaBar } from "@/components/QuotaBar";
import { formatDateTime, formatNumber } from "@/lib/utils";

const usageNumber = (value: number) => formatNumber(value, { maximumFractionDigits: 20 });
const amount = (value: number, unit: string | null) => unit === "USD"
  ? formatNumber(value, { style: "currency", currency: "USD", minimumFractionDigits: 0, maximumFractionDigits: 20 })
  : `${usageNumber(value)}${unit ? ` ${unit}` : ""}`;

function limitLabel(window: AiConnectionUsageLimit) {
  const label = window.label.replace(/\b(\d+(?:\.\d+)?) hour limit\b/i, "$1h").replace(/\bweekly limit\b/i, "Weekly");
  if (window.windowDurationSeconds == null) return label;
  const hours = window.windowDurationSeconds / 3600;
  const period = hours === 168 ? "Weekly" : `${usageNumber(hours)}h`;
  if (/\b(?:Primary|Secondary)$/.test(label)) return `${label} · ${period}`;
  if ((hours === 168 && /weekly/i.test(label)) || label.split(/[\s·()]+/).includes(period)) return label;
  return `${label} · ${period}`;
}

function limitValue(window: AiConnectionUsageLimit) {
  if (window.used === 0 && window.limit === 0) return `${amount(window.limit, window.unit)} cap`;
  if (window.used != null && window.limit != null) return `${amount(window.used, window.unit)} / ${amount(window.limit, window.unit)} used`;
  if (window.usedPercent != null) return T("components.aiConnections.AiConnectionUsagePanel.valueUsed", { value: usageNumber(window.usedPercent) });
  if (window.used != null) return `${amount(window.used, window.unit)} used`;
  if (window.remainingPercent != null) return T("components.aiConnections.AiConnectionUsagePanel.valueLeft", { value: usageNumber(window.remainingPercent) });
  return T("components.aiConnections.AiConnectionUsagePanel.notReported");
}

function limitDetails(window: AiConnectionUsageLimit) {
  const details: string[] = [];
  if (window.allowed === false) details.push("Blocked");
  else if (window.limitReached === true) details.push(T("components.aiConnections.AiConnectionUsagePanel.limitReached"));
  if (window.allowed === true && (window.limitReached === true || window.usedPercent == null)) details.push(T("components.aiConnections.AiConnectionUsagePanel.usageAllowed"));
  if (window.used == null || window.limit == null) {
    if (window.remaining != null) details.push(`${amount(window.remaining, window.unit)} left`);
    if (window.limit != null) details.push(`${amount(window.limit, window.unit)} cap`);
  }
  if (window.resetsAt) details.push(T("components.aiConnections.AiConnectionUsagePanel.resetsValue", { value: formatDateTime(window.resetsAt, { includeYear: false }) }));
  else if (window.resetInterval) details.push(T("components.aiConnections.AiConnectionUsagePanel.resetsResetinterval", { resetInterval: window.resetInterval }));
  return details.join(" · ");
}

function overageSummary(usage: AiConnectionUsage) {
  const overage = usage.overage!;
  const details = [overage.available === true ? "Available"
    : overage.enabled === false ? "Off"
    : overage.available === false ? (overage.enabled === true ? T("components.aiConnections.AiConnectionUsagePanel.onUnavailable") : T("components.aiConnections.AiConnectionUsagePanel.unavailable"))
    : overage.enabled === true ? T("components.aiConnections.AiConnectionUsagePanel.onAvailabilityUnknown") : T("components.aiConnections.AiConnectionUsagePanel.notReported")];
  if (overage.unlimited === true) details.push("Unlimited");
  else if (overage.balance != null && (overage.balance !== 0 || overage.enabled !== false)) details.push(amount(overage.balance, overage.unit));
  if (overage.remaining != null && (overage.remaining !== 0 || overage.enabled !== false)
    && !usage.limits.some((window) => window.scope === "overage" && window.remaining === overage.remaining && window.unit === overage.unit)) {
    details.push(`${amount(overage.remaining, overage.unit)} left`);
  }
  return details.join(" · ");
}

function usageError(usage: AiConnectionUsage) {
  switch (usage.errorCode) {
    case "authentication_required": return T("components.aiConnections.AiConnectionUsagePanel.signInAgainTo");
    case "permission_denied": return T("components.aiConnections.AiConnectionUsagePanel.usageAccessDenied");
    case "rate_limited": return T("components.aiConnections.AiConnectionUsagePanel.tooManyChecksTry");
    case "provider_unavailable": return T("components.aiConnections.AiConnectionUsagePanel.providerUnavailableTryAgain");
    case "invalid_response": return T("components.aiConnections.AiConnectionUsagePanel.couldnTReadUsage");
    case "connection_unavailable": return T("components.aiConnections.AiConnectionUsagePanel.reconnectToCheckUsage");
    case "unsupported": return T("components.aiConnections.AiConnectionUsagePanel.usageUnavailable");
    default: return usage.message ?? T("components.aiConnections.AiConnectionUsagePanel.usageUnavailable");
  }
}

export function AiConnectionUsagePanel({ account, observation, cachedOnly = false }: { account: AiManagedConnectionSummary; observation?: AiConnectionUsage; cachedOnly?: boolean }) {
  const probe = useMutation({
    mutationFn: () => aiConnectionsApi.probeUsage(account.companyId, account.id, account.grantId),
  });
  const supported = supportsAiConnectionUsage(account.provider, account.method);
  const usage = cachedOnly ? observation : probe.isSuccess ? probe.data : undefined;
  return (
    <section aria-label={T("components.aiConnections.AiConnectionUsagePanel.accountUsageLimits")} className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-sm font-semibold">{T("components.aiConnections.AiConnectionUsagePanel.usage")}</h3>
        {supported && !cachedOnly && <Button variant="outline" size="sm" disabled={probe.isPending || account.status !== "connected"} onClick={() => probe.mutate()}>
          {probe.isPending ? T("components.aiConnections.AiConnectionUsagePanel.checking") : usage?.status === "ok" ? T("components.aiConnections.AiConnectionUsagePanel.refresh") : T("components.aiConnections.AiConnectionUsagePanel.checkUsage")}
        </Button>}
      </div>
      {cachedOnly && !usage && <p className="text-xs text-muted-foreground">{T("components.aiConnections.AiConnectionUsagePanel.usageNotObserved")}</p>}
      {!supported && <p className="text-xs text-muted-foreground">{T("components.aiConnections.AiConnectionUsagePanel.unavailableForThisSign")}</p>}
      {probe.error && <p role="alert" className="text-sm text-destructive">{describeError(probe.error).body}</p>}
      {usage && usage.status !== "ok" && <p role={usage.status === "unsupported" ? "status" : "alert"} className="text-sm text-muted-foreground">{usageError(usage)}</p>}
      {usage?.status === "ok" && (
        <div className="space-y-3" aria-live="polite">
          {usage.limits.length === 0 && <p className="text-xs text-muted-foreground">{T("components.aiConnections.AiConnectionUsagePanel.usageNotReported")}</p>}
          {usage.limits.map((window) => {
            const details = limitDetails(window);
            return <div key={window.id} className="space-y-1.5">
              {window.usedPercent != null ? <QuotaBar label={limitLabel(window)} percentUsed={window.usedPercent} leftLabel={limitValue(window)} />
                : <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="text-muted-foreground">{limitLabel(window)}</span>
                  <span className="font-mono">{limitValue(window)}</span>
                </div>}
              {details && <p className="text-xs text-muted-foreground">{details}</p>}
            </div>;
          })}
          {usage.overage && <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-muted-foreground">{T("components.aiConnections.AiConnectionUsagePanel.overage")}</span>
            <span className="font-mono">{overageSummary(usage)}</span>
          </div>}
          <p className="text-xs text-muted-foreground">{T("components.aiConnections.AiConnectionUsagePanel.updated")} <time className="font-mono" dateTime={usage.checkedAt} title={formatDateTime(usage.checkedAt)}>{formatDateTime(usage.checkedAt, { includeYear: false })}</time>{usage.planType ? ` · ${usage.planType}` : ""}</p>
        </div>
      )}
    </section>
  );
}
