import { t as T } from "@/i18n";
import { describeError } from "@/api/errors";
import { useEffect, useId, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { DotPairing } from "@paperclipai/shared";
import { grokBotApi } from "@/api/grokBot";
import { buildGrokAccessPrompt, buildGrokRoutinePrompt } from "@/lib/grok-bot-setup-prompt";
import { AgentSetupPrompt } from "./AgentSetupPrompt";
import { CopyText } from "./CopyText";
import { Button, buttonVariants } from "./ui/button";
import { Input } from "./ui/input";
import { queryKeys } from "@/lib/queryKeys";

/** Configuration writes update the authoritative binding, never an unsaved agent form. */
export function GrokBotConnection({ companyId, agentId }: { companyId?: string; agentId?: string }) {
  const pairingCodeId = useId();
  const cache = useQueryClient();
  const key = ["grok-binding", companyId, agentId];
  const state = useQuery({ queryKey: key, enabled: !!companyId && !!agentId,
    queryFn: ({ signal }) => grokBotApi.connection(companyId!, agentId!, signal), refetchInterval: 5000 });
  const [pairing, setPairing] = useState<DotPairing | null>(null);
  const [replace, setReplace] = useState(false);
  const [botName, setBotName] = useState("");
  const [webhookUrl, setWebhookUrl] = useState("");
  const [webhookKey, setWebhookKey] = useState("");
  const [inspected, setInspected] = useState(false);
  const verifyRequest = useRef<string | null>(null);
  const binding = state.data?.binding, routine = binding?.routine, exchange = routine?.lastExchange;
  const refresh = async () => {
    await cache.invalidateQueries({ queryKey: key });
    if (companyId && agentId) await cache.invalidateQueries({ queryKey: queryKeys.agents.detail(agentId) });
  };
  const pair = useMutation({ mutationFn: async () => { setPairing(await grokBotApi.pair(companyId!, agentId!, binding?.status === "pairing" ? binding.id : undefined)); }, onSuccess: refresh, gcTime: 0 });
  const configure = useMutation({ mutationFn: async () => {
    await grokBotApi.configure(companyId!, agentId!, { bindingId: binding!.id, expectedRevision: routine?.revision ?? 0, botName, webhookUrl, webhookKey });
    setWebhookUrl(""); setWebhookKey(""); setReplace(false); verifyRequest.current = null;
  }, onSuccess: refresh, gcTime: 0 });
  const verify = useMutation({ mutationFn: async () => {
    if (["rejected", "cancelled"].includes(exchange?.status ?? "")) verifyRequest.current = null;
    verifyRequest.current ??= crypto.randomUUID();
    await grokBotApi.verify(companyId!, agentId!, binding!.id, verifyRequest.current);
  }, onSuccess: refresh, gcTime: 0 });
  const retryDelivery = useMutation({ mutationFn: (correlationId: string) => grokBotApi.retry(companyId!, agentId!, correlationId), onSuccess: refresh });
  const disconnect = useMutation({ mutationFn: () => grokBotApi.disconnect(companyId!, agentId!), onSuccess: async () => { setPairing(null); await refresh(); } });
  const recover = useMutation({ mutationFn: () => grokBotApi.recover(companyId!, agentId!), onSuccess: async () => { setInspected(false); verifyRequest.current = null; await refresh(); } });
  const stop = useMutation({ mutationFn: (runId: string) => grokBotApi.stop(companyId!, agentId!, runId), onSuccess: refresh });
  useEffect(() => { if (routine?.botName) setBotName(routine.botName); }, [routine?.botName]);
  useEffect(() => {
    if (!pairing) return;
    const timer = window.setTimeout(() => setPairing(null), Math.max(0, Date.parse(pairing.expiresAt) - Date.now()));
    return () => window.clearTimeout(timer);
  }, [pairing]);
  if (!agentId) return <p className="text-sm text-muted-foreground">{T("components.GrokBotConnection.saveTheGrokBot")}</p>;
  const busy = pair.isPending || configure.isPending || verify.isPending || disconnect.isPending || recover.isPending || stop.isPending || retryDelivery.isPending;
  const error = state.error ?? pair.error ?? configure.error ?? verify.error ?? disconnect.error ?? recover.error ?? stop.error ?? retryDelivery.error;
  const recovering = state.data?.recoveryNeeded || routine?.recoveryNeeded;
  const pending = exchange && ["prepared", "sending", "accepted"].includes(exchange.status) && Date.parse(exchange.expiresAt) > Date.now();
  return <section aria-label={T("components.GrokBotConnection.grokBotConnection")} className="space-y-4 text-sm">
    <p className="text-muted-foreground">{T("components.GrokBotConnection.runsInGrokBot", { product: "Paperclip" })}</p>
    {state.isPending && <p role="status">{T("components.GrokBotConnection.loadingConnection")}</p>}
    {error && <p role="alert" className="text-destructive">{describeError(error).body}</p>}
    {state.data && !state.data.enabled && <p className="text-muted-foreground">{T("components.GrokBotConnection.enableGrokBotAnd", { product: "Paperclip" })}</p>}
    {binding?.connected ? <>
      <p>{T("components.GrokBotConnection.agentAccessConnected")} {routine?.verified && !recovering ? T("components.GrokBotConnection.routineRoundTripVerified") : T("components.GrokBotConnection.assignmentsRequireAVerified")}</p>
      <dl className="space-y-2 text-muted-foreground"><div><dt>{T("components.GrokBotConnection.bot")}</dt><dd>{routine?.botName ?? T("components.GrokBotConnection.notConfigured")}</dd></div><div><dt>{T("components.GrokBotConnection.lastVerifiedExchange")}</dt><dd>{routine?.verifiedAt ? new Date(routine.verifiedAt).toLocaleString() : T("components.GrokBotConnection.notYetVerified")}</dd></div><div><dt>{T("components.GrokBotConnection.lastAuthenticatedContact")}</dt><dd>{routine?.lastContactAt ? new Date(routine.lastContactAt).toLocaleString() : T("components.GrokBotConnection.notYetObserved")}</dd></div></dl>
      {exchange && <p>{T("components.GrokBotConnection.assignmentDelivered")} {["accepted", "acknowledged"].includes(exchange.status) ? T("components.GrokBotConnection.yes") : T("components.GrokBotConnection.unconfirmed")}{T("components.GrokBotConnection.replyReceived")} {exchange.acknowledgedAt ? T("components.GrokBotConnection.yes") : T("components.GrokBotConnection.no")}.</p>}
      {exchange?.status === "rejected" && <div className="space-y-2"><p>{T("components.GrokBotConnection.theRoutineRejectedThis")}</p><Button variant="outline" disabled={busy || recovering} onClick={() => retryDelivery.mutate(exchange.id)}>{T("components.GrokBotConnection.retryRejectedDelivery")}</Button></div>}
      {!routine?.configured || replace ? <div className="space-y-3">
        <label className="block space-y-2"><span>{T("components.GrokBotConnection.botNameInGrok")}</span><Input value={botName} onChange={e => setBotName(e.target.value)} maxLength={100} /></label>
        <AgentSetupPrompt prompt={buildGrokRoutinePrompt(binding.id, botName || "your Bot")} label={T("components.GrokBotConnection.copyRoutineInstructions")} title={T("components.GrokBotConnection.enableAssignments")} description={T("components.GrokBotConnection.askTheBotFor")} />
        <label className="block space-y-2"><span>{T("components.GrokBotConnection.webhookUrl")}</span><Input type="password" autoComplete="off" value={webhookUrl} onChange={e => setWebhookUrl(e.target.value)} /></label>
        <label className="block space-y-2"><span>{T("components.GrokBotConnection.webhookKey")}</span><Input type="password" autoComplete="off" value={webhookKey} onChange={e => setWebhookKey(e.target.value)} /></label>
        <Button disabled={busy || recovering || !botName.trim() || !webhookUrl || !webhookKey} onClick={() => configure.mutate()}>{T("components.GrokBotConnection.saveRoutine")}</Button>
      </div> : <div className="flex flex-wrap gap-2">
        <Button disabled={busy || !!pending || recovering || !!binding.assignment} onClick={() => verify.mutate()}>{T("components.GrokBotConnection.verifyConnection")}</Button>
        <Button variant="outline" disabled={busy || recovering || !!binding.assignment} onClick={() => setReplace(true)}>{T("components.GrokBotConnection.replaceRoutineCredentials")}</Button>
      </div>}
    </> : <>
      <Button disabled={busy || !state.data?.enabled || !state.data.canConfigureConnection} onClick={() => pair.mutate()}>{T("components.GrokBotConnection.reconnectAgentAccess")}</Button>
      {pairing && state.data?.resourceUrl && <>
        <AgentSetupPrompt prompt={buildGrokAccessPrompt(state.data.resourceUrl, botName || "your Bot")} label={T("components.GrokBotConnection.copyConnectionInstructions")} title={T("components.GrokBotConnection.reconnectGrokBot")} description={T("components.GrokBotConnection.completeOauthInThe")} />
        <div className="space-y-2">
          <label htmlFor={pairingCodeId}>{T("components.GrokBotConnection.oneUsePairingCode")}</label>
          <div className="flex items-center gap-2">
            <Input id={pairingCodeId} type="password" autoComplete="off" readOnly value={pairing.pairingCode} onFocus={e => e.target.select()} />
            <CopyText text={pairing.pairingCode} ariaLabel={T("components.GrokBotConnection.copyPairingCode")} className={buttonVariants({ variant: "outline", size: "sm" })}>{T("components.GrokBotConnection.copyCode")}</CopyText>
          </div>
          <p className="text-xs text-muted-foreground">{T("components.GrokBotConnection.copyThisCodeInto", { product: "Paperclip" })}</p>
        </div>
      </>}
    </>}
    {binding?.assignment && <div className="space-y-2"><p>{binding.assignment.status === "offered" ? T("components.GrokBotConnection.awaitingAcknowledgement") : T("components.GrokBotConnection.workingInAProduct", { product: "Paperclip" })}</p><Button variant="outline" disabled={busy} onClick={() => stop.mutate(binding.assignment!.runId)}>{T("components.GrokBotConnection.stopProductWork", { product: "Paperclip" })}</Button><p className="text-xs text-muted-foreground">{T("components.GrokBotConnection.revokesThisSessionS", { product: "Paperclip" })}</p></div>}
    {recovering && <div className="space-y-3 rounded-md border border-border p-3">
      <p className="font-medium">{T("components.GrokBotConnection.recoveryNeeded")}</p><p className="text-muted-foreground">{T("components.GrokBotConnection.productCannotDetermineWhether", { product: "Paperclip" })}</p>
      <label className="flex items-start gap-2"><input type="checkbox" checked={inspected} onChange={e => setInspected(e.target.checked)} /><span>{T("components.GrokBotConnection.iInspectedGrokAnd")}</span></label>
      <Button variant="outline" disabled={busy || !inspected || !!binding?.assignment} onClick={() => recover.mutate()}>{T("components.GrokBotConnection.clearRecoveryHold")}</Button>
      <p className="text-xs text-muted-foreground">{T("components.GrokBotConnection.thisRecordsYourInspection")}</p>
    </div>}
    {binding?.connected && <Button variant="outline" disabled={busy} onClick={() => disconnect.mutate()}>{T("components.GrokBotConnection.disconnectAgentAccess")}</Button>}
  </section>;
}
