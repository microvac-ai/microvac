import { Button } from "@/components/ui/button";
import { SetupWizardFooter } from "@/components/SetupWizard";
import { Input } from "@/components/ui/input";
import { t as T } from "@/i18n";

export interface SpekoProviderSetupProps {
  agentName: string;
  onSaveExit?(): void;
  credentials: Record<string, string>;
  onChange(values: Record<string, string>): void;
  onConnect(values: Record<string, string>): void;
  callbackUrl?: string | null;
  pending?: boolean;
  repairing?: boolean;
  /** Presence only; existing callback secrets never reach the browser. */
  signingSecretConfigured?: boolean;
}
export function SpekoProviderSetup({ agentName, onSaveExit, credentials, onChange, onConnect, callbackUrl, pending = false, repairing = false, signingSecretConfigured }: SpekoProviderSetupProps) {
  const hasSavedSecret = signingSecretConfigured ?? repairing;
  const ready = repairing && hasSavedSecret || Boolean(credentials.apiKey?.trim() && credentials.agentId?.trim());
  const reachable = callbackUrl?.startsWith("https://") === true;
  function connect() {
    if (!ready || !reachable || pending) return;
    const values = Object.fromEntries(Object.entries(credentials).filter(([, value]) => value.trim()));
    if (!hasSavedSecret && !values.signingSecret) {
      const bytes = crypto.getRandomValues(new Uint8Array(32));
      values.signingSecret = `whsec_${btoa(String.fromCharCode(...bytes))}`;
      onChange(values);
    }
    onConnect(values);
  }
  return <div className="space-y-5">
    <div>
      <h1 className="text-xl font-bold">{T("components.voice.SpekoProviderSetup.connectAgentnameToSpeko", { agentName })}</h1>
      <p className="mt-1 text-sm text-muted-foreground">{T("components.voice.SpekoProviderSetup.chooseADedicatedSpeko", { agentName, product: "Paperclip" })}</p>
    </div>
    <ol className="list-decimal space-y-2 pl-5 text-sm">
      <li>{T("components.voice.SpekoProviderSetup.createADedicatedAgent", { product: "Paperclip" })}</li>
      <li>{T("components.voice.SpekoProviderSetup.copyItsAgentId")}</li>
      <li>{T("components.voice.SpekoProviderSetup.reviewRecordingAndRetention")}</li>
    </ol>
    <Button asChild variant="outline"><a href="https://platform.speko.ai/agents" target="_blank" rel="noreferrer">{T("components.voice.SpekoProviderSetup.openSpekoAgents")}</a></Button>
    <label className="grid gap-2 text-sm font-medium">{T("components.voice.SpekoProviderSetup.spekoAgentId")}<Input autoComplete="off" value={credentials.agentId ?? ""} placeholder={repairing ? T("components.voice.SpekoProviderSetup.leaveBlankToKeep") : T("components.voice.SpekoProviderSetup.agent")} onChange={(event) => onChange({ ...credentials, agentId: event.target.value })} /></label>
    <label className="grid gap-2 text-sm font-medium">{T("components.voice.SpekoProviderSetup.spekoApiKey")}<Input type="password" autoComplete="new-password" value={credentials.apiKey ?? ""} placeholder={repairing ? T("components.voice.SpekoProviderSetup.leaveBlankToKeep2") : T("components.voice.SpekoProviderSetup.pasteYourSpekoApi")} onChange={(event) => onChange({ ...credentials, apiKey: event.target.value })} /></label>
    {!reachable && <p role="alert" className="text-sm text-destructive">{T("components.voice.SpekoProviderSetup.configureAPublicHttps", { product: "Paperclip" })}</p>}
    {reachable && <p className="break-all text-xs text-muted-foreground">{T("components.voice.SpekoProviderSetup.callback")} {callbackUrl}</p>}
    <p className="text-sm text-muted-foreground">{T("components.voice.SpekoProviderSetup.credentialsAndAGenerated")}</p>
    {onSaveExit ? <SetupWizardFooter onSaveExit={onSaveExit} disabled={pending}><Button disabled={!ready || !reachable || pending} onClick={connect}>{pending ? T("components.voice.SpekoProviderSetup.verifyingSpeko") : repairing ? T("components.voice.SpekoProviderSetup.reconnectSpeko") : T("components.voice.SpekoProviderSetup.connectSpeko")}</Button></SetupWizardFooter> : <div className="flex justify-end"><Button disabled={!ready || !reachable || pending} onClick={connect}>{pending ? T("components.voice.SpekoProviderSetup.verifyingSpeko") : repairing ? T("components.voice.SpekoProviderSetup.reconnectSpeko") : T("components.voice.SpekoProviderSetup.connectSpeko")}</Button></div>}
  </div>;
}
