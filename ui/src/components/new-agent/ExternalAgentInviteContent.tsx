import { t as T } from "@/i18n";
import { useId } from "react";
import { AGENT_ROLES, AGENT_ROLE_LABELS } from "@paperclipai/shared";
import type { MuseInvitationDraft } from "@/lib/muse-invitation-draft";
import { Input } from "../ui/input";
import { Link } from "@/lib/router";
import { ArrowLeft, Bot, Check, Circle, CircleAlert, Loader2 } from "lucide-react";
import { AdapterMark } from "../AdapterMark";
import { AgentSetupPrompt } from "../AgentSetupPrompt";
import { Button } from "../ui/button";
import { DialogDescription, DialogTitle } from "../ui/dialog";
import { cn } from "@/lib/utils";

export type ExternalAgentPreset = "dot" | "grok_bot" | "muse" | "hermes" | "other";
export type DotConnectionState = {
  phase: "waiting" | "connected" | "subscribed" | "testing" | "finishing" | "ready";
  problem?: "event_timeout" | "prompt_unavailable" | "offline" | "agent_unavailable";
};

const presets = [
  { id: "dot", name: "Dot", adapter: "openai_dot", get description() { return T("components.newAgent.ExternalAgentInviteContent.yourDotInChatgpt"); } },
  { id: "grok_bot", name: "Grok Bot", adapter: "grok_bot", get description() { return T("components.newAgent.ExternalAgentInviteContent.anExistingBotIn"); } },
  { id: "muse", name: "Muse — Personal agent", adapter: "muse", get description() { return T("components.newAgent.ExternalAgentInviteContent.yourPersonalMuseAt"); } },
  { id: "hermes", name: "Hermes", adapter: "hermes_gateway", get description() { return T("components.newAgent.ExternalAgentInviteContent.anExistingHermesAgent"); } },
  { id: "other", name: "Other", adapter: "http", get description() { return T("components.newAgent.ExternalAgentInviteContent.anyAgentThatCan", { product: "Paperclip" }); } },
] as const;

export function ExternalAgentPresetPicker({ onSelect, dotDisabledReason, grokDisabledReason, museEnabled = false }: { onSelect: (preset: ExternalAgentPreset) => void; dotDisabledReason?: string; grokDisabledReason?: string; museEnabled?: boolean }) {
  return <div className={cn("grid grid-cols-2 gap-3", !museEnabled && "sm:grid-cols-4")}>
    {presets.filter(preset => preset.id !== "muse" || museEnabled).map(preset => <button
      key={preset.id}
      type="button"
      onClick={() => onSelect(preset.id)}
      disabled={preset.id === "dot" && !!dotDisabledReason || preset.id === "grok_bot" && !!grokDisabledReason}
      title={preset.id === "dot" ? dotDisabledReason : preset.id === "grok_bot" ? grokDisabledReason : undefined}
      className="flex aspect-square flex-col items-center justify-center gap-3 rounded-lg border border-border bg-card px-3 py-4 text-center transition-colors disabled:opacity-50 hover:bg-accent/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <AdapterMark type={preset.adapter} className="size-8" />
      <span className="text-sm font-medium">{preset.name}</span>
      <span className="sr-only">{preset.description}</span>
    </button>)}
  </div>;
}

const checks = [
  { get title() { return T("components.newAgent.ExternalAgentInviteContent.connectedToProduct", { product: "Paperclip" }); }, get description() { return T("components.newAgent.ExternalAgentInviteContent.yourDotHasConnected"); } },
  { get title() { return T("components.newAgent.ExternalAgentInviteContent.taskUpdatesEnabled"); }, get description() { return T("components.newAgent.ExternalAgentInviteContent.yourDotIsSubscribed"); } },
  { get title() { return T("components.newAgent.ExternalAgentInviteContent.testEventConfirmed"); }, get description() { return T("components.newAgent.ExternalAgentInviteContent.yourDotReceivedOur", { product: "Paperclip" }); } },
];

/** Controlled by server evidence in the invite controller, never by copying a prompt. */
export function DotConnectionChecks({ state }: { state: DotConnectionState }) {
  const completed = { waiting: 0, connected: 1, subscribed: 2, testing: 2, finishing: 3, ready: 3 }[state.phase];
  const message = state.problem === "agent_unavailable" ? T("components.newAgent.ExternalAgentInviteContent.connectionChecksPassedBut", { product: "Paperclip" })
    : state.problem === "offline" ? T("components.newAgent.ExternalAgentInviteContent.connectionUpdatesPausedReconnect")
    : state.problem === "prompt_unavailable" ? T("components.newAgent.ExternalAgentInviteContent.thisSetupPromptWas")
    : state.problem === "event_timeout" ? T("components.newAgent.ExternalAgentInviteContent.yourDotConnectedBut", { product: "Paperclip" })
    : state.phase === "finishing" ? T("components.newAgent.ExternalAgentInviteContent.yourDotConfirmedThe", { product: "Paperclip" })
    : state.phase === "ready" ? T("components.newAgent.ExternalAgentInviteContent.yourDotIsReady")
    : state.phase === "waiting" ? T("components.newAgent.ExternalAgentInviteContent.watchingForYourDot")
    : state.phase === "connected" ? T("components.newAgent.ExternalAgentInviteContent.yourDotConnectedWaiting")
    : T("components.newAgent.ExternalAgentInviteContent.waitingForYourDot");
  return <section aria-label={T("components.newAgent.ExternalAgentInviteContent.dotConnectionChecks")} className="space-y-4">
    <ol className="space-y-4">
      {checks.map((check, index) => {
        const done = index < completed;
        const failed = index === completed && state.problem === "event_timeout";
        const active = index === completed && !state.problem;
        const Icon = done ? Check : failed ? CircleAlert : active ? Loader2 : Circle;
        return <li key={check.title} className="flex items-start gap-3" aria-current={active ? "step" : undefined}>
          <span className={cn("flex size-6 shrink-0 items-center justify-center rounded-full", done ? "bg-accent text-foreground" : failed ? "text-destructive" : "text-muted-foreground")}>
            <Icon className={cn("size-4", active && "animate-spin motion-reduce:animate-none")} />
          </span>
          <div className="min-w-0 pt-0.5">
            <p className={cn("text-sm", done || active || failed ? "font-medium" : "text-muted-foreground")}>
              {check.title}<span className="sr-only">{done ? T("components.newAgent.ExternalAgentInviteContent.complete") : failed ? T("components.newAgent.ExternalAgentInviteContent.needsAttention") : active ? T("components.newAgent.ExternalAgentInviteContent.inProgress") : T("components.newAgent.ExternalAgentInviteContent.waiting")}</span>
            </p>
            {done && <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{check.description}</p>}
          </div>
        </li>;
      })}
    </ol>
    <p role={state.problem && state.problem !== "prompt_unavailable" ? "alert" : "status"} aria-live="polite" className={cn("text-sm leading-relaxed", state.problem && state.problem !== "prompt_unavailable" ? "text-destructive" : "text-muted-foreground")}>{message}</p>
  </section>;
}

export type MuseConnectionState = {
  paired: boolean;
  receiverDetected: boolean;
  backgroundReplyVerified: boolean;
  ready: boolean;
  finishing?: boolean;
  testing?: boolean;
  problem?: "no_recent_response" | "prompt_unavailable" | "offline" | "agent_unavailable" | "disconnected" | "disabled" | "connection_expired";
};

/** Receiver contact is separate from an authenticated, independent worker reply. */
export function MuseConnectionChecks({ state }: { state: MuseConnectionState }) {
  const milestones = [
    { title: T("components.newAgent.ExternalAgentInviteContent.pairedWithProduct", { product: "Paperclip" }), done: state.paired, description: T("components.newAgent.ExternalAgentInviteContent.productAuthorizedTheScoped", { product: "Paperclip" }) },
    { title: T("components.newAgent.ExternalAgentInviteContent.receiverDetected"), done: state.receiverDetected, description: T("components.newAgent.ExternalAgentInviteContent.productObservedAPublic", { product: "Paperclip" }) },
    { title: T("components.newAgent.ExternalAgentInviteContent.backgroundReplyVerified"), done: state.backgroundReplyVerified, description: T("components.newAgent.ExternalAgentInviteContent.museRepliedToAn") },
  ];
  const checksPassed = milestones.every(item => item.done);
  const message = state.problem === "offline" ? T("components.newAgent.ExternalAgentInviteContent.connectionUpdatesPausedRefresh")
    : state.problem === "disconnected" ? T("components.newAgent.ExternalAgentInviteContent.disconnectedTheseAreThe")
    : state.problem === "connection_expired" ? T("components.newAgent.ExternalAgentInviteContent.thisMuseConnectionExpired")
    : state.problem === "disabled" ? T("components.newAgent.ExternalAgentInviteContent.museIsDisabledThese")
    : state.problem === "prompt_unavailable" ? T("components.newAgent.ExternalAgentInviteContent.thisSetupPromptWas2")
    : state.problem === "agent_unavailable" ? T("components.newAgent.ExternalAgentInviteContent.connectionChecksPassedResolve")
    : state.problem === "no_recent_response" ? T("components.newAgent.ExternalAgentInviteContent.noRecentResponseOpen")
    : state.testing ? T("components.newAgent.ExternalAgentInviteContent.waitingForMuseTo")
    : checksPassed && state.ready ? T("components.newAgent.ExternalAgentInviteContent.museIsReadyFor")
    : checksPassed ? T("components.newAgent.ExternalAgentInviteContent.allConnectionChecksPassed", { product: "Paperclip" })
    : !state.paired ? T("components.newAgent.ExternalAgentInviteContent.watchingForMuseTo")
    : !state.receiverDetected ? T("components.newAgent.ExternalAgentInviteContent.museIsPairedWaiting")
    : T("components.newAgent.ExternalAgentInviteContent.receiverDetectedWaitingFor");
  return <section aria-label={T("components.newAgent.ExternalAgentInviteContent.museConnectionChecks")} className="space-y-4">
    <ol className="space-y-4">
      {milestones.map(item => <li key={item.title} className="flex items-start gap-3">
        <span className={cn("flex size-6 shrink-0 items-center justify-center rounded-full", item.done ? "bg-accent text-foreground" : "text-muted-foreground")}>
          {item.done ? <Check className="size-4" /> : <Circle className="size-4" />}
        </span>
        <div className="min-w-0 pt-0.5">
          <p className={cn("text-sm", item.done ? "font-medium" : "text-muted-foreground")}>
            {item.title}<span className="sr-only">{item.done ? T("components.newAgent.ExternalAgentInviteContent.complete") : T("components.newAgent.ExternalAgentInviteContent.waiting")}</span>
          </p>
          {item.done && <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{item.description}</p>}
        </div>
      </li>)}
    </ol>
    <p role="status" aria-live="polite" className="text-sm leading-relaxed text-muted-foreground">{message}</p>
  </section>;
}

/** Shared presentation for the invitation flow. The caller owns invitations and watching. */
export function ExternalAgentInviteContent({
  preset, prompt, companyName, connection, onSelect, onBack, onClose, onCopied, onRetry, onNewPrompt,
  dotDisabledReason, grokDisabledReason, busy = false, error, approvalHref, museEnabled = false, museConnection, museDraft, onMuseDraftChange, onMuseContinue,
}: {
  museEnabled?: boolean;
  museConnection?: MuseConnectionState;
  museDraft?: MuseInvitationDraft;
  onMuseDraftChange?: (draft: MuseInvitationDraft) => void;
  onMuseContinue?: () => void;
  dotDisabledReason?: string;
  grokDisabledReason?: string;
  busy?: boolean;
  error?: string;
  approvalHref?: string;
  preset: ExternalAgentPreset | null;
  prompt: string;
  companyName: string;
  connection: DotConnectionState;
  onSelect: (preset: ExternalAgentPreset) => void;
  onBack: () => void;
  onClose: () => void;
  onCopied: () => void;
  onRetry: () => void;
  onNewPrompt: () => void;
}) {
  const detailsId = useId();
  const muse = preset === "muse";
  const museDetails = muse && !!museDraft;
  const museAwaitingInvitation = muse && !museDetails && !museConnection && !approvalHref;
  const museReady = muse && !!museConnection?.ready && museConnection.paired && museConnection.receiverDetected && museConnection.backgroundReplyVerified && !museConnection.problem && !museConnection.testing;
  const provider = presets.find(item => item.id === preset);
  const dot = preset === "dot";
  const ready = museReady || (dot && connection.phase === "ready" && !connection.problem);
  const connecting = dot && connection.phase !== "waiting";
  const progressLabel = connection.problem === "agent_unavailable" ? T("components.newAgent.ExternalAgentInviteContent.agentUnavailable")
    : connection.problem === "offline" ? T("components.newAgent.ExternalAgentInviteContent.updatesPaused")
    : connection.problem === "event_timeout" ? T("components.newAgent.ExternalAgentInviteContent.needsAttention2")
    : connection.phase === "finishing" ? T("components.newAgent.ExternalAgentInviteContent.finishingSetup")
    : connection.phase === "connected" ? T("components.newAgent.ExternalAgentInviteContent.connecting") : T("components.newAgent.ExternalAgentInviteContent.confirmingConnection");
  return <>
    <div className="min-h-0 space-y-6 overflow-y-auto px-6 pb-6 pt-8 sm:px-8">
      <div className="space-y-3 pr-5">
        {muse && <Button variant="ghost" size="sm" onClick={onBack}><ArrowLeft className="size-4" />{T("components.newAgent.ExternalAgentInviteContent.back")}</Button>}
        {provider && <AdapterMark type={provider.adapter} className="size-10" />}
        <div className="space-y-2">
          <DialogTitle className="text-xl font-semibold tracking-tight">
            {!provider ? T("components.newAgent.ExternalAgentInviteContent.inviteAnExternalAgent") : muse ? ready ? T("components.newAgent.ExternalAgentInviteContent.museIsConnected") : museDetails || museAwaitingInvitation ? T("components.newAgent.ExternalAgentInviteContent.inviteYourMuse") : T("components.newAgent.ExternalAgentInviteContent.connectYourMuse") : dot ? ready ? T("components.newAgent.ExternalAgentInviteContent.yourDotIsConnected") : T("components.newAgent.ExternalAgentInviteContent.connectYourDot") : preset === "hermes" ? T("components.newAgent.ExternalAgentInviteContent.inviteYourHermesAgent") : T("components.newAgent.ExternalAgentInviteContent.inviteYourAgent")}
          </DialogTitle>
          <DialogDescription className="text-sm leading-relaxed">
            {!provider ? T("components.newAgent.ExternalAgentInviteContent.bringAnAgentYou", { companyName })
              : muse ? museDetails ? T("components.newAgent.ExternalAgentInviteContent.giveYourPersonalMuse", { companyName })
              : museAwaitingInvitation ? T("components.newAgent.ExternalAgentInviteContent.museRequiresAnAuthenticated", { product: "Paperclip" })
              : ready ? T("components.newAgent.ExternalAgentInviteContent.museCanReceiveAssignments", { companyName })
              : !prompt && !museConnection?.paired ? T("components.newAgent.ExternalAgentInviteContent.weReCheckingWhether")
              : T("components.newAgent.ExternalAgentInviteContent.pasteTheSetupPrompt", { product: "Paperclip" })
              : ready ? T("components.newAgent.ExternalAgentInviteContent.yourDotCanNow", { companyName })
              : connection.problem === "agent_unavailable" ? T("components.newAgent.ExternalAgentInviteContent.yourDotIsConnected2", { product: "Paperclip" })
              : connection.phase === "finishing" ? T("components.newAgent.ExternalAgentInviteContent.yourDotHasConnected2", { product: "Paperclip" })
              : connecting ? T("components.newAgent.ExternalAgentInviteContent.yourDotHasConnected3")
              : dot ? T("components.newAgent.ExternalAgentInviteContent.copyTheSetupPrompt")
              : T("components.newAgent.ExternalAgentInviteContent.copyTheInvitationPrompt", { value: preset === "hermes" ? "Hermes " : "", product: "Paperclip" })}
          </DialogDescription>
        </div>
      </div>
      {error && <div role="alert" className="space-y-3 text-sm text-destructive"><p>{error}</p>{!museAwaitingInvitation && <Button variant="outline" disabled={busy} onClick={onRetry}>{T("components.newAgent.ExternalAgentInviteContent.tryAgain")}</Button>}</div>}
      {!provider ? <><ExternalAgentPresetPicker onSelect={onSelect} dotDisabledReason={dotDisabledReason} grokDisabledReason={grokDisabledReason} museEnabled={museEnabled} />
        {dotDisabledReason && <p className="text-sm text-muted-foreground">{dotDisabledReason}</p>}{grokDisabledReason && grokDisabledReason !== dotDisabledReason && <p className="text-sm text-muted-foreground">{grokDisabledReason}</p>}</>
        : approvalHref ? <p className="text-sm text-muted-foreground">{T("components.newAgent.ExternalAgentInviteContent.anOrganizationAdminNeeds")} {muse ? T("components.newAgent.ExternalAgentInviteContent.muse") : T("components.newAgent.ExternalAgentInviteContent.dot")} {T("components.newAgent.ExternalAgentInviteContent.canConnectThisPage")}</p>
        : museAwaitingInvitation ? busy ? <p role="status" className="text-sm text-muted-foreground">{T("components.newAgent.ExternalAgentInviteContent.loadingMuseInvitation")}</p> : null
        : muse && busy && !museDetails && !prompt && !museConnection?.paired ? <p role="status" className="text-sm text-muted-foreground">{T("components.newAgent.ExternalAgentInviteContent.loadingMuseSetup")}</p>
        : museDetails ? <form id={detailsId} className="space-y-4" onSubmit={event => { event.preventDefault(); if (museDraft.name.trim() && !busy) onMuseContinue?.(); }}>
          <div className="space-y-2">
            <label htmlFor={`${detailsId}-name`} className="text-sm font-medium">{T("components.newAgent.ExternalAgentInviteContent.agentName")}</label>
            <Input id={`${detailsId}-name`} disabled={busy} autoFocus maxLength={100} value={museDraft.name} placeholder={T("components.newAgent.ExternalAgentInviteContent.muse")} onChange={event => onMuseDraftChange?.({ ...museDraft, name: event.target.value })} />
          </div>
          <div className="space-y-2">
            <label htmlFor={`${detailsId}-role`} className="text-sm font-medium">{T("components.newAgent.ExternalAgentInviteContent.role")}</label>
            <select id={`${detailsId}-role`} disabled={busy} className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm" value={museDraft.role} onChange={event => {
              const role = AGENT_ROLES.find(value => value === event.target.value);
              if (role) onMuseDraftChange?.({ ...museDraft, role });
            }}>{AGENT_ROLES.map(role => <option key={role} value={role}>{AGENT_ROLE_LABELS[role]}</option>)}</select>
          </div>
          <p className="text-xs text-muted-foreground">{T("components.newAgent.ExternalAgentInviteContent.museUsesItsOwn", { product: "Paperclip" })}</p>
        </form>
        : muse && museConnection ? <>
          <MuseConnectionChecks state={museConnection} />
          {museConnection.problem === "no_recent_response" && <Button variant="outline" disabled={busy} onClick={onRetry}>{T("components.newAgent.ExternalAgentInviteContent.testBackgroundReply")}</Button>}
          {museConnection.problem === "offline" && <Button variant="outline" disabled={busy} onClick={onRetry}>{T("components.newAgent.ExternalAgentInviteContent.refreshConnection")}</Button>}
          {!museConnection.paired && <a href="https://muse.ai" target="_blank" rel="noopener noreferrer" className="inline-flex text-sm text-foreground underline underline-offset-4">{T("components.newAgent.ExternalAgentInviteContent.openMuse")}</a>}
          <p className="text-xs text-muted-foreground">{T("components.newAgent.ExternalAgentInviteContent.receiverContactIsPersisted")}</p>
        </>
        : busy && !prompt && connection.phase === "waiting" ? <p role="status" className="text-sm text-muted-foreground">{T("components.newAgent.ExternalAgentInviteContent.preparingYourInvitation")}</p> : dot ? <>
        <div className="border-t pt-6"><DotConnectionChecks state={connection} />
          {connection.phase === "waiting" && <p className="mt-4 text-xs text-muted-foreground">{T("components.newAgent.ExternalAgentInviteContent.dotUsesYourOpenai", { product: "Paperclip" })}</p>}</div>
        {connection.problem === "event_timeout" && <Button variant="outline" disabled={busy} onClick={onRetry}>{T("components.newAgent.ExternalAgentInviteContent.retryTestEvent")}</Button>}
        {connection.problem === "offline" && <Button variant="outline" disabled={busy} onClick={onRetry}>{T("components.newAgent.ExternalAgentInviteContent.reconnectUpdates")}</Button>}
      </> : <p className="text-sm leading-relaxed text-muted-foreground">{T("components.newAgent.ExternalAgentInviteContent.theInvitationIncludesEverything", { companyName })}</p>}
    </div>
    <div className="flex items-center justify-between gap-3 border-t px-6 py-4 sm:px-8">
      <div className="flex items-center gap-2">
        <Button variant="ghost" onClick={muse ? onClose : provider ? onBack : onClose}>
          {provider && !muse && <ArrowLeft className="size-4" />}{muse ? ready ? T("components.newAgent.ExternalAgentInviteContent.close") : T("components.newAgent.ExternalAgentInviteContent.saveExit") : provider ? T("components.newAgent.ExternalAgentInviteContent.back") : T("components.newAgent.ExternalAgentInviteContent.cancel")}
        </Button>
      </div>
      {provider && (approvalHref ? <Button asChild><Link to={approvalHref} onClick={onClose}>{T("components.newAgent.ExternalAgentInviteContent.reviewApproval")}</Link></Button>
        : museDetails ? <Button type="submit" form={detailsId} disabled={busy || !museDraft.name.trim()}>{busy ? T("components.newAgent.ExternalAgentInviteContent.preparing") : T("components.newAgent.ExternalAgentInviteContent.continue")}</Button>
        : ready ? <Button onClick={onClose}>{T("components.newAgent.ExternalAgentInviteContent.done")}</Button>
        : museAwaitingInvitation ? <Button disabled={busy} onClick={onRetry}>{busy ? T("components.newAgent.ExternalAgentInviteContent.loadingSetup") : T("components.newAgent.ExternalAgentInviteContent.refreshSetup")}</Button>
        : muse ? museConnection?.problem === "disconnected" || museConnection?.problem === "connection_expired" ? <Button disabled={busy} onClick={onNewPrompt}>{T("components.newAgent.ExternalAgentInviteContent.reconnectMuse")}</Button>
          : museConnection?.problem === "prompt_unavailable" ? <Button disabled={busy} onClick={onNewPrompt}>{T("components.newAgent.ExternalAgentInviteContent.createANewPrompt")}</Button>
          : !museConnection?.paired && prompt ? <AgentSetupPrompt key={prompt} prompt={prompt} label={T("components.newAgent.ExternalAgentInviteContent.copySetupPrompt")} title={T("components.newAgent.ExternalAgentInviteContent.connectYourMuse")} agent={{ name: "Muse", icon: <Bot className="size-5" /> }} description={T("components.newAgent.ExternalAgentInviteContent.sendThisWholePrompt")} align="end" className="min-w-0 shrink" onCopied={onCopied} />
          : busy ? <Button disabled>{T("components.newAgent.ExternalAgentInviteContent.preparing")}</Button>
          : <Button asChild><a href="https://muse.ai" target="_blank" rel="noopener noreferrer">{T("components.newAgent.ExternalAgentInviteContent.openMuse")}</a></Button>
        : connecting ? <Button disabled aria-live="polite">
          {!connection.problem && <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />}
          {progressLabel}
        </Button>
        : dot && connection.problem === "prompt_unavailable" ? <Button disabled={busy} onClick={onNewPrompt}>{T("components.newAgent.ExternalAgentInviteContent.createANewPrompt")}</Button>
        : !prompt || busy ? <Button disabled>{busy ? T("components.newAgent.ExternalAgentInviteContent.preparing") : T("components.newAgent.ExternalAgentInviteContent.waitingForDot")}</Button>
        : <AgentSetupPrompt
          key={preset}
          prompt={prompt}
          label={dot ? T("components.newAgent.ExternalAgentInviteContent.copySetupPrompt") : T("components.newAgent.ExternalAgentInviteContent.copyInvitationPrompt")}
          title={dot ? T("components.newAgent.ExternalAgentInviteContent.connectYourDot") : T("components.newAgent.ExternalAgentInviteContent.inviteYourAgent")}
          description={dot ? T("components.newAgent.ExternalAgentInviteContent.sendThisWholePrompt2") : T("components.newAgent.ExternalAgentInviteContent.sendThisWholePrompt3")}
          agent={dot ? { name: "Dot", src: "/brands/adapters/openai-dot.svg" } : undefined}
          align="end"
          className="min-w-0 shrink"
          onCopied={onCopied}
        />)}
    </div>
  </>;
}
