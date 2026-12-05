import { t as T } from "@/i18n";
import { useId } from "react";
import { Check, Circle, Loader2 } from "lucide-react";
import { AGENT_ROLES, type CreateGrokInvitation, type DotPairing, type GrokConnection } from "@paperclipai/shared";
import { AdapterMark } from "../AdapterMark";
import { AgentSetupPrompt } from "../AgentSetupPrompt";
import { Button, buttonVariants } from "../ui/button";
import { CopyText } from "../CopyText";
import { Input } from "../ui/input";
import { NativeSelect } from "../ui/select";
import { DialogDescription, DialogTitle } from "../ui/dialog";
import { buildGrokAccessPrompt, buildGrokRoutinePrompt } from "@/lib/grok-bot-setup-prompt";
import { Link } from "@/lib/router";

export type GrokSetupStep = 0 | 1 | 2 | 3;
export interface GrokBotSetupContentProps {
  step: GrokSetupStep; companyName: string; details: CreateGrokInvitation;
  created: boolean; loading?: boolean; busy?: boolean; error?: string;
  managers: Array<{ id: string; name: string }>;
  connection?: GrokConnection; pairing: DotPairing | null; approvalHref?: string;
  webhookUrl: string; webhookKey: string; editingCredentials?: boolean;
  onEditCredentials?: () => void;
  onDetails: (details: CreateGrokInvitation) => void;
  onCredentials: (url: string, key: string) => void;
  onBack: () => void; onExit: () => void; onNext: () => void; onRetry: () => void;
}
const steps = [T("components.newAgent.GrokBotSetupContent.identifyBot"), T("components.newAgent.GrokBotSetupContent.connectAccess"), T("components.newAgent.GrokBotSetupContent.enableAssignments"), T("components.newAgent.GrokBotSetupContent.verify")];
export function GrokBotSetupContent(p: GrokBotSetupContentProps) {
  const pairingCodeId = useId();
  const binding = p.connection?.binding;
  const routine = binding?.routine;
  const exchange = routine?.lastExchange;
  const delivered = exchange?.status === "accepted" || exchange?.status === "acknowledged";
  const replied = !!routine?.verified && exchange?.status === "acknowledged";
  const ready = replied && p.connection?.agentLifecycleState === "ready" && !!p.connection.canConfigureConnection && !routine?.recoveryNeeded;
  const pending = exchange && ["prepared", "sending", "accepted"].includes(exchange.status) && Date.parse(exchange.expiresAt) > Date.now();
  const nextDisabled = p.busy || p.loading || !!p.approvalHref
    || p.step === 0 && (!p.details.name.trim() || !p.details.botName.trim())
    || p.step === 1 && !binding?.connected
    || p.step === 2 && ((!routine?.configured || p.editingCredentials) && (!p.webhookUrl || !p.webhookKey))
    || p.step === 3 && !ready && (!!pending || !!routine?.recoveryNeeded || !!replied);
  return <>
    <div className="min-h-0 space-y-6 overflow-y-auto px-6 pb-6 pt-8 sm:px-8">
      <div className="space-y-3 pr-5">
        <AdapterMark type="grok_bot" className="size-10" />
        <DialogTitle className="text-xl font-semibold tracking-tight">{ready ? T("components.newAgent.GrokBotSetupContent.yourGrokBotIs") : T("components.newAgent.GrokBotSetupContent.connectYourGrokBot")}</DialogTitle>
        <DialogDescription className="text-sm leading-relaxed">{ready ? T("components.newAgent.GrokBotSetupContent.botnameCanReceiveAssignments", { botName: p.details.botName, companyName: p.companyName }) : T("components.newAgent.GrokBotSetupContent.bringAnExistingBot", { companyName: p.companyName })}</DialogDescription>
      </div>
      <ol aria-label={T("components.newAgent.GrokBotSetupContent.grokBotSetup")} className="grid grid-cols-2 gap-2 text-xs text-muted-foreground sm:grid-cols-4">
        {steps.map((label, index) => <li key={label} aria-current={p.step === index ? "step" : undefined} className={p.step === index ? "font-medium text-foreground" : ""}>{index + 1}. {label}</li>)}
      </ol>
      {p.error && <div role="alert" className="space-y-2 text-sm text-destructive"><p>{p.error}</p><Button variant="outline" disabled={p.busy} onClick={p.onRetry}>{T("components.newAgent.GrokBotSetupContent.tryAgain")}</Button></div>}
      {p.loading ? <p role="status" className="text-sm text-muted-foreground">{T("components.newAgent.GrokBotSetupContent.restoringSavedSetup")}</p> : p.approvalHref ? <p className="text-sm text-muted-foreground">{T("components.newAgent.GrokBotSetupContent.anOrganizationAdminNeeds")}</p> : <>
        {p.step === 0 && <div className="space-y-4">
          <label className="block space-y-2 text-sm"><span>{T("components.newAgent.GrokBotSetupContent.productName", { product: "Paperclip" })}</span><Input value={p.details.name} disabled={p.created} onChange={e => p.onDetails({ ...p.details, name: e.target.value })} autoComplete="off" maxLength={100} /></label>
          <label className="block space-y-2 text-sm"><span>{T("components.newAgent.GrokBotSetupContent.botNameInGrok")}</span><Input value={p.details.botName} disabled={p.created} onChange={e => p.onDetails({ ...p.details, botName: e.target.value })} autoComplete="off" maxLength={100} /></label>
          <p className="text-xs text-muted-foreground">{T("components.newAgent.GrokBotSetupContent.useTheNameShown")}</p>
          <label className="block space-y-2 text-sm"><span>{T("components.newAgent.GrokBotSetupContent.role")}</span><NativeSelect disabled={p.created} value={p.details.role ?? "general"} onChange={e => p.onDetails({ ...p.details, role: e.target.value as CreateGrokInvitation["role"] })}>{AGENT_ROLES.map(role => <option key={role} value={role}>{role.replaceAll("_", " ")}</option>)}</NativeSelect></label>
          <label className="block space-y-2 text-sm"><span>{T("components.newAgent.GrokBotSetupContent.manager")}</span><NativeSelect disabled={p.created} value={p.details.reportsTo ?? ""} onChange={e => p.onDetails({ ...p.details, reportsTo: e.target.value || null })}><option value="">{T("components.newAgent.GrokBotSetupContent.noManager")}</option>{p.managers.map(manager => <option key={manager.id} value={manager.id}>{manager.name}</option>)}</NativeSelect></label>
        </div>}
        {p.step === 1 && <div className="space-y-4 text-sm">
          <p>{T("components.newAgent.GrokBotSetupContent.copyTheConnectionInstructions")}</p>
          {p.connection?.resourceUrl && <AgentSetupPrompt prompt={buildGrokAccessPrompt(p.connection.resourceUrl, p.details.botName)} label={T("components.newAgent.GrokBotSetupContent.copyConnectionInstructions")} title={T("components.newAgent.GrokBotSetupContent.connectProductAccess", { product: "Paperclip" })} description={T("components.newAgent.GrokBotSetupContent.sendTheseInstructionsTo")} />}
          {!binding?.connected && p.pairing && <div className="space-y-2">
            <label htmlFor={pairingCodeId}>{T("components.newAgent.GrokBotSetupContent.oneUsePairingCode")}</label>
            <div className="flex items-center gap-2">
              <Input id={pairingCodeId} value={p.pairing.pairingCode} readOnly type="password" autoComplete="off" />
              <CopyText text={p.pairing.pairingCode} ariaLabel={T("components.newAgent.GrokBotSetupContent.copyPairingCode")} className={buttonVariants({ variant: "outline", size: "sm" })}>{T("components.newAgent.GrokBotSetupContent.copyCode")}</CopyText>
            </div>
            <p className="text-xs text-muted-foreground">{T("components.newAgent.GrokBotSetupContent.copyThisCodeInto", { product: "Paperclip" })} {new Date(p.pairing.expiresAt).toLocaleTimeString()}.</p>
          </div>}
          <p role="status" aria-live="polite" className="text-muted-foreground">{binding?.connected ? T("components.newAgent.GrokBotSetupContent.agentAccessConnected") : T("components.newAgent.GrokBotSetupContent.watchingForAuthorizationThis")}</p>
          <p className="text-xs text-muted-foreground">{T("components.newAgent.GrokBotSetupContent.grokPluginsAreAccount")}</p>
        </div>}
        {p.step === 2 && <div className="space-y-4 text-sm">
          <p>{T("components.newAgent.GrokBotSetupContent.askYourBotTo")}</p>
          {binding && <AgentSetupPrompt prompt={buildGrokRoutinePrompt(binding.id, p.details.botName)} label={T("components.newAgent.GrokBotSetupContent.copyRoutineInstructions")} title={T("components.newAgent.GrokBotSetupContent.enableAssignments")} description={T("components.newAgent.GrokBotSetupContent.sendThisToThe", { product: "Paperclip" })} />}
          <p className="text-xs text-muted-foreground">{T("components.newAgent.GrokBotSetupContent.ifClickingTheRoutine")}</p>
          {routine?.configured && !p.editingCredentials && !p.webhookUrl && !p.webhookKey ? <div className="space-y-2"><p role="status" className="text-muted-foreground">{T("components.newAgent.GrokBotSetupContent.routineCredentialsAreStored")}</p>{p.onEditCredentials && <Button variant="outline" onClick={p.onEditCredentials} disabled={p.busy}>{T("components.newAgent.GrokBotSetupContent.replaceRoutineCredentials")}</Button>}</div> : <>
            <label className="block space-y-2"><span>{T("components.newAgent.GrokBotSetupContent.webhookUrl")}</span><Input value={p.webhookUrl} onChange={e => p.onCredentials(e.target.value, p.webhookKey)} type="password" autoComplete="off" spellCheck={false} /></label>
            <label className="block space-y-2"><span>{T("components.newAgent.GrokBotSetupContent.webhookKey")}</span><Input value={p.webhookKey} onChange={e => p.onCredentials(p.webhookUrl, e.target.value)} type="password" autoComplete="off" spellCheck={false} /></label>
          </>}
          <p className="text-xs text-muted-foreground">{T("components.newAgent.GrokBotSetupContent.copyTheseFieldsDirectly", { product: "Paperclip" })}</p>
        </div>}
        {p.step === 3 && <section aria-label={T("components.newAgent.GrokBotSetupContent.grokConnectionChecks")} className="space-y-4 text-sm">
          {[{ label: T("components.newAgent.GrokBotSetupContent.assignmentDelivered"), done: delivered }, { label: T("components.newAgent.GrokBotSetupContent.replyReceived"), done: replied }].map(check => <p key={check.label} className="flex items-center gap-3">{check.done ? <Check className="size-4" /> : pending ? <Loader2 className="size-4 animate-spin motion-reduce:animate-none" /> : <Circle className="size-4 text-muted-foreground" />}{check.label}<span className="text-muted-foreground">{check.done ? T("components.newAgent.GrokBotSetupContent.complete") : T("components.newAgent.GrokBotSetupContent.waiting")}</span></p>)}
          <p role="status" aria-live="polite" className="text-muted-foreground">{routine?.recoveryNeeded ? T("components.newAgent.GrokBotSetupContent.recoveryNeededInspectGrok") : ready ? T("components.newAgent.GrokBotSetupContent.bothDirectionsVerifiedYour") : replied ? T("components.newAgent.GrokBotSetupContent.bothDirectionsVerifiedProduct", { product: "Paperclip" }) : exchange?.status === "rejected" ? T("components.newAgent.GrokBotSetupContent.theRoutineRejectedDelivery") : delivered ? T("components.newAgent.GrokBotSetupContent.theRoutineAcceptedDelivery", { product: "Paperclip" }) : T("components.newAgent.GrokBotSetupContent.sendAHarmlessChallenge")}</p>
          <p className="text-xs text-muted-foreground">{T("components.newAgent.GrokBotSetupContent.grokRunsExternallyUsage", { product: "Paperclip" })}</p>
        </section>}
      </>}
    </div>
    <div className="flex items-center justify-between gap-3 border-t px-6 py-4 sm:px-8">
      <div className="flex items-center gap-2"><Button variant="ghost" onClick={p.onBack} disabled={p.busy}>{T("components.newAgent.GrokBotSetupContent.back")}</Button><Button variant="ghost" onClick={p.onExit} disabled={p.busy}>{T("components.newAgent.GrokBotSetupContent.saveExit")}</Button></div>
      {p.approvalHref ? <Button asChild><Link to={p.approvalHref} onClick={p.onExit}>{T("components.newAgent.GrokBotSetupContent.reviewApproval")}</Link></Button> : <Button onClick={p.onNext} disabled={nextDisabled}>{p.busy ? T("components.newAgent.GrokBotSetupContent.saving") : ready ? T("components.newAgent.GrokBotSetupContent.done") : p.step === 3 ? pending ? T("components.newAgent.GrokBotSetupContent.waitingForReply") : replied ? T("components.newAgent.GrokBotSetupContent.finishingSetup") : T("components.newAgent.GrokBotSetupContent.verifyConnection") : T("components.newAgent.GrokBotSetupContent.continue")}</Button>}
    </div>
  </>;
}
