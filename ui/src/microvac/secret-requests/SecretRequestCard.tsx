import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { IssueThreadInteraction, SecretRequestInteraction, SecretRequestScope } from "@paperclipai/shared";
import { SECRET_REQUEST_MAX_VALUE_BYTES } from "@paperclipai/shared";
import { api } from "@/api/client";
import { MarkdownBody } from "@/components/MarkdownBody";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { invalidateInteractionRecordViews } from "@/lib/attention-record-views";
import { t, useTranslation } from "@/i18n";
import { scopeLabel, ScopePicker, apiErrorText, secretScopesKey } from "./SecretScope";

/**
 * The secret request card (ADR 0019): the agent's justification, a masked
 * value field and the scope. The value goes from this field to the fulfil
 * route and nowhere else: it is not kept in a draft, a query cache or a log.
 */
export function SecretRequestCardBody({ interaction }: { interaction: SecretRequestInteraction }) {
  const { t } = useTranslation();
  const { payload, result } = interaction;
  const queryClient = useQueryClient();
  const [value, setValue] = useState("");
  const [scope, setScope] = useState<SecretRequestScope>(payload.suggestedScope);
  const [refusing, setRefusing] = useState(false);
  const [reason, setReason] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const tooLong = new TextEncoder().encode(value).length > SECRET_REQUEST_MAX_VALUE_BYTES;
  // Microvac (ADR 0023): a vault unlock card asks for the master password, held in server memory only.
  const unlock = payload.vaultUnlock ?? null;
  const invalidScope = !unlock && scope.kind === "agents" && scope.agentIds.length === 0;

  async function send(path: "fulfil" | "refuse", body: unknown) {
    setSending(true);
    setError(null);
    try {
      const resolved = await api.post<IssueThreadInteraction>(
        `/microvac/issues/${interaction.issueId}/secret-requests/${interaction.id}/${path}`,
        body,
      );
      setValue("");
      invalidateInteractionRecordViews(queryClient, interaction.companyId, resolved);
      await queryClient.invalidateQueries({ queryKey: secretScopesKey(interaction.companyId) });
    } catch (cause) {
      setError(apiErrorText(cause, t("microvac.cards.notSent")));
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="grid min-w-0 gap-3" data-slot="secret-request-card">
      <div className="grid gap-1">
        {unlock ? (
          <>
            <p className="text-sm font-medium text-foreground">
              {t("microvac.secretRequest.unlockTitle", { vault: unlock.vaultName })}
            </p>
            <p className="text-sm text-muted-foreground">{t("microvac.secretRequest.unlockHint")}</p>
          </>
        ) : (
          <>
            <p className="text-sm font-medium text-foreground">
              {t("microvac.secretRequest.requested")} <span className="font-mono">{payload.name}</span>
            </p>
            {payload.description ? <p className="text-sm text-muted-foreground">{payload.description}</p> : null}
            <MarkdownBody className="text-sm text-foreground">{payload.justification}</MarkdownBody>
            <p className="text-xs text-muted-foreground">
              {t("microvac.secretRequest.givenAs")} <span className="font-mono">{payload.envKey}</span>
            </p>
          </>
        )}
      </div>

      {interaction.status === "pending" ? (
        <form
          className="grid gap-3"
          autoComplete="off"
          onSubmit={(event) => {
            event.preventDefault();
            if (!value || tooLong || invalidScope) return;
            void send("fulfil", { value, scope });
          }}
        >
          {refusing ? (
            <Input
              aria-label={t("microvac.secretRequest.reason")}
              placeholder={t("microvac.secretRequest.reason")}
              value={reason}
              maxLength={1000}
              onChange={(event) => setReason(event.target.value)}
            />
          ) : (
            <>
              <Input
                type="password"
                aria-label={unlock ? t("microvac.secretRequest.masterPassword") : t("microvac.secretRequest.value")}
                placeholder={unlock ? t("microvac.secretRequest.masterPassword") : t("microvac.secretRequest.value")}
                autoComplete="new-password"
                spellCheck={false}
                value={value}
                disabled={sending}
                onChange={(event) => setValue(event.target.value)}
              />
              {tooLong ? <p className="text-xs text-destructive">{t("microvac.secretRequest.tooLong")}</p> : null}
              {unlock ? null : <ScopePicker companyId={interaction.companyId} value={scope} onChange={setScope} disabled={sending} />}
            </>
          )}
          {error ? <p className="text-sm text-destructive">{error}</p> : null}
          <div className="flex flex-wrap justify-end gap-2">
            {refusing ? (
              <>
                <Button type="button" variant="ghost" size="sm" disabled={sending} onClick={() => setRefusing(false)}>{t("microvac.secretRequest.back")}</Button>
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  disabled={sending}
                  onClick={() => void send("refuse", { reason: reason.trim() || null })}
                >
                  {t("microvac.secretRequest.refuse")}
                </Button>
              </>
            ) : (
              <>
                <Button type="button" variant="ghost" size="sm" disabled={sending} onClick={() => setRefusing(true)}>{t("microvac.secretRequest.refuseEllipsis")}</Button>
                <Button type="submit" size="sm" disabled={sending || !value || tooLong || invalidScope}>
                  {sending ? t("microvac.common.saving") : unlock ? t("microvac.secretRequest.unlock") : t("microvac.secretRequest.save")}
                </Button>
              </>
            )}
          </div>
        </form>
      ) : (
        <p className="text-sm text-muted-foreground" data-slot="secret-request-outcome">
          {secretRequestOutcome(interaction)}
          {result?.outcome === "set" && result.scope ? ` · ${scopeLabel(result.scope.kind)}` : ""}
        </p>
      )}
    </div>
  );
}

export function secretRequestOutcome(interaction: SecretRequestInteraction): string {
  const outcome = interaction.result?.outcome;
  if (outcome === "set") return t("microvac.secretRequest.outcome.set");
  if (outcome === "unlocked") return t("microvac.secretRequest.outcome.unlocked");
  if (outcome === "refused") {
    return interaction.result?.reason
      ? t("microvac.secretRequest.outcome.refusedWithReason", { reason: interaction.result.reason })
      : t("microvac.secretRequest.outcome.refused");
  }
  if (interaction.status === "expired" || outcome === "expired") return t("microvac.secretRequest.outcome.expired");
  if (interaction.status === "pending") return t("microvac.secretRequest.outcome.pending");
  return interaction.status.replaceAll("_", " ");
}

/** One-line summary for thread rows and receipts. */
export function secretRequestSummary(interaction: SecretRequestInteraction): string {
  const title = interaction.title ?? t("microvac.secretRequest.title", { name: interaction.payload.name });
  return interaction.status === "pending" ? title : `${title} · ${secretRequestOutcome(interaction)}`;
}
