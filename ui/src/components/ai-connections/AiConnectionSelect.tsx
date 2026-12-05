import { t as T } from "@/i18n";
import { useId } from "react";
import { Plus, UserRound } from "lucide-react";
import {
  aiConnectionCatalogSlug,
  type AiConnectionBinding,
} from "@paperclipai/shared";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { AppLogo } from "@/pages/apps/AppLogo";
import { Button } from "@/components/ui/button";
import { aiConnectionDisplayLabel, aiConnectionProblem, isAiConnectionCompatibleForSelection, personalAiDefault } from "./model";
import type { AiConnectionPickerProps } from "./AiConnectionPicker";
import type { AiConnectionSummary } from "./model";
import { ANALYTICS_MASK_CLASS } from "@/lib/analytics/privacy";
import { cn } from "@/lib/utils";

function ConnectionLabel({ connection, label, wrap = false }: { connection: AiConnectionSummary; label?: string; wrap?: boolean }) {
  return (
    <span className="flex min-w-0 items-center gap-2">
      <AppLogo name={connection.name} brandKey={aiConnectionCatalogSlug(connection.provider, connection.routing)} size={20} compact />
      <span className={cn(wrap ? "min-w-0 break-words whitespace-normal" : "truncate", ANALYTICS_MASK_CLASS)}>{label ?? aiConnectionDisplayLabel(connection)}</span>
    </span>
  );
}

/** The same connection control on Create agent and Harness / Runtime. */
export function AiConnectionSelect({
  requirement,
  connections,
  value,
  currentUserId,
  readOnly,
  loading,
  error,
  onRetry,
  onConnect,
  onReconnect,
  onChange,
  adapterType,
  model,
  onUseHarnessAuth,
}: AiConnectionPickerProps & { adapterType: string; model?: string; onUseHarnessAuth?: () => void }) {
  const selectId = useId();
  const personal = personalAiDefault(connections, requirement, currentUserId);
  const selected =
    value?.mode === "responsible_user"
      ? personal
      : connections.find(
          (c) => c.companyId === requirement.companyId && c.id === value?.connectionId && c.grantId === value?.grantId,
        );
  const compatible = connections
    .filter(
      (c) =>
        c.companyId === requirement.companyId &&
        isAiConnectionCompatibleForSelection(
          c,
          adapterType,
          model,
        ),
    )
    .sort(
      (a, b) =>
        Number(b.id === selected?.id) - Number(a.id === selected?.id) ||
        Number(Boolean(a.routing)) - Number(Boolean(b.routing)) ||
        a.name.localeCompare(b.name),
    );
  const unavailable = Boolean(
    value &&
      value.mode !== "responsible_user" &&
      !selected &&
      !loading &&
      !error,
  );
  const canUseDefault = isAiConnectionCompatibleForSelection(
    personal ?? {
      provider: requirement.provider,
      method: "api_key",
      mode: "responsible_user",
    },
    adapterType,
    model,
  );
  const incompatible =
    selected && !compatible.some((c) => c.id === selected.id);
  const change = (id: string) => {
    if (id === "connect") return onConnect();
    if (id === "harness_auth") return onUseHarnessAuth?.();
    if (id === "responsible_user" && canUseDefault)
      return onChange({
        provider: requirement.provider,
        method: personal?.method ?? "api_key",
        mode: "responsible_user",
      });
    const connection = compatible.find((c) => c.id === id);
    if (!connection || aiConnectionProblem(connection)) return;
    onChange({
      provider: connection.provider,
      method: connection.method,
      mode: connection.ownership === "shared" ? "shared" : "delegated",
      connectionId: connection.id,
      grantId: connection.grantId,
    } satisfies AiConnectionBinding);
  };
  return (
    <div className="space-y-2">
      <label className="text-xs text-muted-foreground" htmlFor={selectId}>
        {T("components.aiConnections.AiConnectionSelect.connection")}
      </label>
      <Select
        value={
          value?.mode === "responsible_user"
            ? "responsible_user"
            : (value?.connectionId ?? (onUseHarnessAuth ? "harness_auth" : ""))
        }
        onValueChange={change}
        disabled={readOnly || loading || Boolean(error)}
      >
        <SelectTrigger id={selectId} aria-label={T("components.aiConnections.AiConnectionSelect.connection")} title={selected ? aiConnectionDisplayLabel(selected) : undefined} className={cn("w-full", ANALYTICS_MASK_CLASS)}>
          <SelectValue
            placeholder={
              loading ? T("components.aiConnections.AiConnectionSelect.loadingConnections") : T("components.aiConnections.AiConnectionSelect.chooseAConnection")
            }
          >
            {selected
              ? <ConnectionLabel connection={selected} label={value?.mode === "responsible_user" ? T("components.aiConnections.AiConnectionSelect.responsibleUserSDefault") : undefined} />
              : value?.mode === "responsible_user"
                ? T("components.aiConnections.AiConnectionSelect.responsibleUserSDefault")
                : value ? T("components.aiConnections.AiConnectionSelect.unavailableConnection") : onUseHarnessAuth ? T("components.aiConnections.AiConnectionSelect.useHarnessSignIn") : undefined}
          </SelectValue>
        </SelectTrigger>
        <SelectContent className={ANALYTICS_MASK_CLASS}>
          {onUseHarnessAuth && <SelectItem value="harness_auth">{T("components.aiConnections.AiConnectionSelect.useHarnessSignIn")}</SelectItem>}
          {incompatible && selected && (
            <SelectItem value={selected.id} disabled>
              <ConnectionLabel connection={selected} label={T("components.aiConnections.AiConnectionSelect.valueIncompatibleWithThis", { value: aiConnectionDisplayLabel(selected) })} wrap />
            </SelectItem>
          )}
          {compatible.map((c) => (
            <SelectItem
              key={c.id}
              value={c.id}
              disabled={Boolean(aiConnectionProblem(c))}
            >
              <ConnectionLabel connection={c} label={`${aiConnectionDisplayLabel(c)}${c.status !== "connected" ? " · Reconnect" : ""}`} wrap />
            </SelectItem>
          ))}
          {(canUseDefault || value?.mode === "responsible_user") && (
            <SelectItem value="responsible_user" disabled={!canUseDefault}>
              <span className="flex size-5 shrink-0 items-center justify-center"><UserRound className="size-4" /></span>
              {T("components.aiConnections.AiConnectionSelect.responsibleUserSDefault")}
              {!canUseDefault && T("components.aiConnections.AiConnectionSelect.incompatibleWithThisHarness")}
            </SelectItem>
          )}
          <SelectItem value="connect">
            <span className="flex size-5 shrink-0 items-center justify-center"><Plus className="size-4" /></span>
            {T("components.aiConnections.AiConnectionSelect.connectAnAccount")}
          </SelectItem>
        </SelectContent>
      </Select>
      {!readOnly && onReconnect && !loading && !error && (
        <Button type="button" variant="outline" onClick={onReconnect}>{T("components.aiConnections.AiConnectionSelect.reconnectAccount")}</Button>
      )}
      {error && (
        <div className="space-y-2">
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
          <Button type="button" variant="outline" onClick={onRetry}>
            {T("components.aiConnections.AiConnectionSelect.retryConnections")}
          </Button>
        </div>
      )}
      {value?.mode === "responsible_user" && !personal && !loading && !error ? (
        <p role="alert" className="text-sm text-destructive">
          {T("components.aiConnections.AiConnectionSelect.youHaveNoDefault")}{" "}
          {!readOnly && <Button type="button" variant="link" className="h-auto p-0 text-sm" onClick={onConnect}>{T("components.aiConnections.AiConnectionSelect.connectAnAccount2")}</Button>}
          {readOnly ? T("components.aiConnections.AiConnectionSelect.connectAnAccountOr") : T("components.aiConnections.AiConnectionSelect.orChooseAnotherConnection")}
        </p>
      ) : unavailable ? (
        <p role="alert" className="text-sm text-destructive">
          {T("components.aiConnections.AiConnectionSelect.thisConnectionIsUnavailable")}
        </p>
      ) : incompatible ? (
        <p role="alert" className="text-sm text-destructive">
          {T("components.aiConnections.AiConnectionSelect.thisConnectionDoesNot")}
        </p>
      ) : selected && aiConnectionProblem(selected) ? (
        <p role="alert" className="text-sm text-destructive">
          {aiConnectionProblem(selected)}
        </p>
      ) : null}
    </div>
  );
}
