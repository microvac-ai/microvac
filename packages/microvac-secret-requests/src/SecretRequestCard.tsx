import { useState } from "react";
import { api, MarkdownBody, Button, Input, useQueryClient, invalidateInteractionRecordViews } from "@microvac/ui";
import type { IssueThreadInteraction, SecretRequestInteraction, SecretRequestScope } from "@paperclipai/shared";
import { SECRET_REQUEST_MAX_VALUE_BYTES } from "@paperclipai/shared";
import { scopeLabel, ScopePicker, apiErrorText, secretScopesKey } from "./SecretScope.js";
import { useT, t } from "./i18n.js";

/**
 * The secret request card (ADR 0019): the agent's justification, a masked
 * value field and the scope. The value goes from this field to the fulfil
 * route and nowhere else: it is not kept in a draft, a query cache or a log.
 *
 * Ported from the host (MON-1853): the card used to be imported directly by
 * `IssueThreadInteractionCard.tsx` (ADR 0019 pre-dated the card kind
 * registry). It now registers under `request_secret` (`src/client.tsx`), so
 * turning this plugin off makes the card draw nothing instead of a disabled
 * notice — the route already answers a clean 409 (MON-1842).
 */
export function SecretRequestCardBody({ interaction }: { interaction: IssueThreadInteraction }) {
  const request = interaction as SecretRequestInteraction;
  const t = useT();
  const { payload, result } = request;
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
        `/microvac/issues/${request.issueId}/secret-requests/${request.id}/${path}`,
        body,
      );
      setValue("");
      invalidateInteractionRecordViews(queryClient, request.companyId, resolved);
      await queryClient.invalidateQueries({ queryKey: secretScopesKey(request.companyId) });
    } catch (cause) {
      setError(apiErrorText(cause, t("card.notSent")));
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
              {t("card.unlockTitle", { vault: unlock.vaultName })}
            </p>
            <p className="text-sm text-muted-foreground">{t("card.unlockHint")}</p>
          </>
        ) : (
          <>
            <p className="text-sm font-medium text-foreground">
              {t("card.requested")} <span className="font-mono">{payload.name}</span>
            </p>
            {payload.description ? <p className="text-sm text-muted-foreground">{payload.description}</p> : null}
            <MarkdownBody className="text-sm text-foreground">{payload.justification}</MarkdownBody>
            <p className="text-xs text-muted-foreground">
              {t("card.givenAs")} <span className="font-mono">{payload.envKey}</span>
            </p>
          </>
        )}
      </div>

      {request.status === "pending" ? (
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
              aria-label={t("card.reason")}
              placeholder={t("card.reason")}
              value={reason}
              maxLength={1000}
              onChange={(event: React.ChangeEvent<HTMLInputElement>) => setReason(event.target.value)}
            />
          ) : (
            <>
              <Input
                type="password"
                aria-label={unlock ? t("card.masterPassword") : t("card.value")}
                placeholder={unlock ? t("card.masterPassword") : t("card.value")}
                autoComplete="new-password"
                spellCheck={false}
                value={value}
                disabled={sending}
                onChange={(event: React.ChangeEvent<HTMLInputElement>) => setValue(event.target.value)}
              />
              {tooLong ? <p className="text-xs text-destructive">{t("card.tooLong")}</p> : null}
              {unlock ? null : <ScopePicker companyId={request.companyId} value={scope} onChange={setScope} disabled={sending} />}
            </>
          )}
          {error ? <p className="text-sm text-destructive">{error}</p> : null}
          <div className="flex flex-wrap justify-end gap-2">
            {refusing ? (
              <>
                <Button type="button" variant="ghost" size="sm" disabled={sending} onClick={() => setRefusing(false)}>{t("card.back")}</Button>
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  disabled={sending}
                  onClick={() => void send("refuse", { reason: reason.trim() || null })}
                >
                  {t("card.refuse")}
                </Button>
              </>
            ) : (
              <>
                <Button type="button" variant="ghost" size="sm" disabled={sending} onClick={() => setRefusing(true)}>{t("card.refuseEllipsis")}</Button>
                <Button type="submit" size="sm" disabled={sending || !value || tooLong || invalidScope}>
                  {sending ? t("saving") : unlock ? t("card.unlock") : t("card.save")}
                </Button>
              </>
            )}
          </div>
        </form>
      ) : (
        <p className="text-sm text-muted-foreground" data-slot="secret-request-outcome">
          {secretRequestOutcome(request, t)}
          {result?.outcome === "set" && result.scope ? ` · ${scopeLabel(result.scope.kind, t)}` : ""}
        </p>
      )}
    </div>
  );
}

export function secretRequestOutcome(interaction: SecretRequestInteraction, translate: ReturnType<typeof useT> = t): string {
  const outcome = interaction.result?.outcome;
  if (outcome === "set") return translate("card.outcome.set");
  if (outcome === "unlocked") return translate("card.outcome.unlocked");
  if (outcome === "refused") {
    return interaction.result?.reason
      ? translate("card.outcome.refusedWithReason", { reason: interaction.result.reason })
      : translate("card.outcome.refused");
  }
  if (interaction.status === "expired" || outcome === "expired") return translate("card.outcome.expired");
  if (interaction.status === "pending") return translate("card.outcome.pending");
  return interaction.status.replaceAll("_", " ");
}

/** One-line summary for thread rows and receipts. */
export function secretRequestSummary(interaction: SecretRequestInteraction): string {
  const title = interaction.title ?? t("card.title", { name: interaction.payload.name });
  return interaction.status === "pending" ? title : `${title} · ${secretRequestOutcome(interaction)}`;
}
