import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { IssueThreadInteraction, SecretRequestInteraction, SecretRequestScope } from "@paperclipai/shared";
import { SECRET_REQUEST_MAX_VALUE_BYTES } from "@paperclipai/shared";
import { api } from "@/api/client";
import { MarkdownBody } from "@/components/MarkdownBody";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { invalidateInteractionRecordViews } from "@/lib/attention-record-views";
import { SCOPE_LABELS, ScopePicker, apiErrorText, secretScopesKey } from "./SecretScope";

/**
 * The secret request card (ADR 0019): the agent's justification, a masked
 * value field and the scope. The value goes from this field to the fulfil
 * route and nowhere else: it is not kept in a draft, a query cache or a log.
 */
export function SecretRequestCardBody({ interaction }: { interaction: SecretRequestInteraction }) {
  const { payload, result } = interaction;
  const queryClient = useQueryClient();
  const [value, setValue] = useState("");
  const [scope, setScope] = useState<SecretRequestScope>(payload.suggestedScope);
  const [refusing, setRefusing] = useState(false);
  const [reason, setReason] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const tooLong = new TextEncoder().encode(value).length > SECRET_REQUEST_MAX_VALUE_BYTES;
  const invalidScope = scope.kind === "agents" && scope.agentIds.length === 0;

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
      setError(apiErrorText(cause, "The answer was not sent."));
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="grid min-w-0 gap-3" data-slot="secret-request-card">
      <div className="grid gap-1">
        <p className="text-sm font-medium text-foreground">
          Secret requested: <span className="font-mono">{payload.name}</span>
        </p>
        {payload.description ? <p className="text-sm text-muted-foreground">{payload.description}</p> : null}
        <MarkdownBody className="text-sm text-foreground">{payload.justification}</MarkdownBody>
        <p className="text-xs text-muted-foreground">
          Given to agents as <span className="font-mono">{payload.envKey}</span>.
        </p>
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
              aria-label="Reason (optional)"
              placeholder="Reason (optional)"
              value={reason}
              maxLength={1000}
              onChange={(event) => setReason(event.target.value)}
            />
          ) : (
            <>
              <Input
                type="password"
                aria-label="Secret value"
                placeholder="Secret value"
                autoComplete="new-password"
                spellCheck={false}
                value={value}
                disabled={sending}
                onChange={(event) => setValue(event.target.value)}
              />
              {tooLong ? <p className="text-xs text-destructive">The value is longer than 64 KB.</p> : null}
              <ScopePicker companyId={interaction.companyId} value={scope} onChange={setScope} disabled={sending} />
            </>
          )}
          {error ? <p className="text-sm text-destructive">{error}</p> : null}
          <div className="flex flex-wrap justify-end gap-2">
            {refusing ? (
              <>
                <Button type="button" variant="ghost" size="sm" disabled={sending} onClick={() => setRefusing(false)}>Back</Button>
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  disabled={sending}
                  onClick={() => void send("refuse", { reason: reason.trim() || null })}
                >
                  Refuse
                </Button>
              </>
            ) : (
              <>
                <Button type="button" variant="ghost" size="sm" disabled={sending} onClick={() => setRefusing(true)}>Refuse…</Button>
                <Button type="submit" size="sm" disabled={sending || !value || tooLong || invalidScope}>
                  {sending ? "Saving…" : "Save secret"}
                </Button>
              </>
            )}
          </div>
        </form>
      ) : (
        <p className="text-sm text-muted-foreground" data-slot="secret-request-outcome">
          {secretRequestOutcome(interaction)}
          {result?.outcome === "set" && result.scope ? ` · ${SCOPE_LABELS[result.scope.kind]}` : ""}
        </p>
      )}
    </div>
  );
}

export function secretRequestOutcome(interaction: SecretRequestInteraction): string {
  const outcome = interaction.result?.outcome;
  if (outcome === "set") return "Secret saved in the vault";
  if (outcome === "refused") return interaction.result?.reason ? `Refused: ${interaction.result.reason}` : "Refused";
  if (interaction.status === "expired" || outcome === "expired") return "Expired without an answer";
  if (interaction.status === "pending") return "Waiting for the secret";
  return interaction.status.replaceAll("_", " ");
}

/** One-line summary for thread rows and receipts. */
export function secretRequestSummary(interaction: SecretRequestInteraction): string {
  const title = interaction.title ?? `Secret requested: ${interaction.payload.name}`;
  return interaction.status === "pending" ? title : `${title} · ${secretRequestOutcome(interaction)}`;
}
