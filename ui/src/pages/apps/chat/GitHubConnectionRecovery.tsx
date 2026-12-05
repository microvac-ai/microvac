import { useState } from "react";
import { AlertTriangle, CircleHelp, ExternalLink, Loader2 } from "lucide-react";
import type { ChatEndpoint } from "@/api/chatEndpoints";
import { chatEndpointsApi } from "@/api/chatEndpoints";
import { CopyText } from "@/components/CopyText";
import { SetupWizardFooter } from "@/components/SetupWizard";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Link } from "@/lib/router";
import { gitHubAppSettingsUrl } from "./GitHubAppIdentity";
import { ANALYTICS_MASK_CLASS } from "@/lib/analytics/privacy";
import { cn } from "@/lib/utils";
import { t as T } from "@/i18n";

export function GitHubConnectionRecoveryNotice({ endpoint }: { endpoint: ChatEndpoint }) {
  if (!["attention", "revoked"].includes(endpoint.status)) return null;
  return (
    <section aria-label={T("pages.apps.chat.GitHubConnectionRecovery.githubConnectionNeedsRepair")} className="flex items-start gap-3 rounded-lg border border-destructive/40 bg-destructive/5 p-4">
      <AlertTriangle className="mt-0.5 size-5 shrink-0 text-destructive" aria-hidden="true" />
      <div className="min-w-0 space-y-3">
        <div className="space-y-1">
          <h2 className="text-base font-semibold">{endpoint.status === "revoked" ? T("pages.apps.chat.GitHubConnectionRecovery.githubBotIsDisconnected") : T("pages.apps.chat.GitHubConnectionRecovery.githubConnectionNeedsRepair")}</h2>
          <p className="text-sm">{T("pages.apps.chat.GitHubConnectionRecovery.reconnectThisBotTo", { product: "Paperclip" })}</p>
        </div>
        <Button asChild><Link to={`/apps/chat/connect?provider=github&resume=${endpoint.id}&reconnect=1`}>{T("pages.apps.chat.GitHubConnectionRecovery.reconnectGithub")}</Link></Button>
        {(endpoint.lastError || endpoint.healthMessage) && <details className="text-sm">
          <summary className="cursor-pointer text-muted-foreground">{T("pages.apps.chat.GitHubConnectionRecovery.connectionDetails")}</summary>
          <p className="mt-2 break-words">{endpoint.lastError ?? endpoint.healthMessage}</p>
        </details>}
      </div>
    </section>
  );
}

export const GITHUB_APP_CREDENTIAL_FIELDS = ["privateKey", "webhookSecret", "clientSecret"] as const;
export type GitHubAppCredentialField = typeof GITHUB_APP_CREDENTIAL_FIELDS[number];
export type GitHubAppCredentials = { appId: string; privateKey: string; webhookSecret: string; clientSecret?: string };

function CredentialLabel({ id, label, help }: { id: string; label: string; help: string }) {
  return <div className="flex items-center gap-1.5">
    <Label htmlFor={id}>{label}</Label>
    <Tooltip><TooltipTrigger asChild><button type="button" aria-label={T("pages.apps.chat.GitHubConnectionRecovery.helpWithLabel", { label })} className="rounded-sm text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
      <CircleHelp className="size-3.5" aria-hidden="true" />
    </button></TooltipTrigger><TooltipContent className={cn("max-w-xs", ANALYTICS_MASK_CLASS)}>{help}</TooltipContent></Tooltip>
  </div>;
}

export function GitHubAppRecovery({ endpoint, reconnect, credentialFields, requireAllCredentialFields = false, rotateWebhookSecret = false, rotationAlreadyCommitted = false, onConnect, onExit }: {
  endpoint: ChatEndpoint;
  reconnect: boolean;
  credentialFields?: readonly GitHubAppCredentialField[];
  requireAllCredentialFields?: boolean;
  rotateWebhookSecret?: boolean;
  rotationAlreadyCommitted?: boolean;
  onConnect: (credentials?: GitHubAppCredentials) => Promise<void>;
  onExit: () => void;
}) {
  const [replace, setReplace] = useState(!!credentialFields || !reconnect);
  const [credentials, setCredentials] = useState<GitHubAppCredentials>({ appId: endpoint.botExternalId ?? "", privateKey: "", webhookSecret: "" });
  const [privateKeyDraft, setPrivateKeyDraft] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [fileError, setFileError] = useState("");
  const [rotationSecret, setRotationSecret] = useState("");
  const [rotationGeneration, setRotationGeneration] = useState<string | null>(null);
  const [rotationUncertain, setRotationUncertain] = useState(false);
  const needsPrivateKey = !credentialFields || credentialFields.includes("privateKey");
  const needsWebhookSecret = credentialFields ? credentialFields.includes("webhookSecret") : !reconnect && !["active", "paused", "revoked"].includes(endpoint.status);
  const appName = endpoint.botLabel ?? endpoint.setup?.github?.appName ?? "your existing App";
  const appIdInvalid = !!credentials.appId.trim() && !/^\d+$/.test(credentials.appId.trim());
  const keyInvalid = !!credentials.privateKey.trim() && !/-----BEGIN (?:RSA )?PRIVATE KEY-----/.test(credentials.privateKey);
  const keyLoaded = !!credentials.privateKey.trim() && !keyInvalid && !privateKeyDraft;
  const incomplete = credentialFields
    ? !credentialFields.length || appIdInvalid || keyInvalid || (requireAllCredentialFields
      ? credentialFields.some(field => !credentials[field]?.trim())
      : credentialFields.every(field => !credentials[field]?.trim()))
    : replace && (!credentials.appId.trim() || !credentials.privateKey.trim() || appIdInvalid || keyInvalid || (needsWebhookSecret && !credentials.webhookSecret.trim()));
  const actionLabel = pending ? T("pages.apps.chat.GitHubConnectionRecovery.checkingGithub") : replace ? (reconnect ? T("pages.apps.chat.GitHubConnectionRecovery.verifyAndReconnect") : T("pages.apps.chat.GitHubConnectionRecovery.connectExistingApp")) : T("pages.apps.chat.GitHubConnectionRecovery.reconnectSavedApp");
  async function connect() {
    setPending(true);
    setError("");
    try { await onConnect(replace ? credentials : undefined); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Could not reconnect GitHub. Try again."); }
    finally { setPending(false); }
  }
  async function checkSavedRotation(expected: string | null | undefined) {
    try {
      const saved = await chatEndpointsApi.get(endpoint.id);
      if (expected !== undefined && (saved.setup?.credentialRotationId ?? null) === expected) {
        setRotationUncertain(false);
        return true;
      }
      setRotationSecret("");
      setRotationGeneration(null);
      setError("The webhook secret changed, but this page did not receive it. Generate another secret and update GitHub.");
    } catch {
      // A failed status read cannot establish that the earlier secret is current.
    }
    setRotationUncertain(true);
    return false;
  }
  async function generateSecret() {
    const previousGeneration = rotationGeneration ?? (rotationSecret ? undefined : endpoint.setup?.credentialRotationId ?? null);
    setPending(true);
    setError("");
    try {
      const result = await chatEndpointsApi.generateSetupSecret(endpoint.id);
      setRotationSecret(result.webhookSecret);
      setRotationGeneration(result.credentialRotationId ?? null);
      setRotationUncertain(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not generate the webhook secret. Try again.");
      setRotationUncertain(true);
      await checkSavedRotation(previousGeneration);
    }
    finally { setPending(false); }
  }
  return <div className="space-y-6">
    {reconnect && <div className="space-y-3">
      <p className="text-sm">{T("pages.apps.chat.GitHubConnectionRecovery.restore")} <strong>{appName}</strong> {T("pages.apps.chat.GitHubConnectionRecovery.usingItsSavedCredentials", { product: "Paperclip" })}</p>
      <p className="text-sm text-muted-foreground">{T("pages.apps.chat.GitHubConnectionRecovery.yourAgentRepositoryChoices")}</p>
    </div>}
    {rotateWebhookSecret && <section aria-label={T("pages.apps.chat.GitHubConnectionRecovery.rotateWebhookSecret")} className="space-y-3">
      <h2 className="text-base font-semibold">{T("pages.apps.chat.GitHubConnectionRecovery.rotateTheWebhookSecret")}</h2>
      <p className="text-sm">{rotationAlreadyCommitted ? T("pages.apps.chat.GitHubConnectionRecovery.theRotatedSecretIs", { product: "Paperclip" }) : <>{T("pages.apps.chat.GitHubConnectionRecovery.generateANewSecret")} <a href={gitHubAppSettingsUrl(endpoint)} target="_blank" rel="noreferrer" className="underline">{T("pages.apps.chat.GitHubConnectionRecovery.githubAppSettings")}</a>{T("pages.apps.chat.GitHubConnectionRecovery.githubMustVerifyThe")}</>}</p>
      <p className="text-sm text-muted-foreground">{T("pages.apps.chat.GitHubConnectionRecovery.generatingImmediatelyInvalidatesThe")}</p>
      <Button type="button" variant="outline" disabled={pending} onClick={() => void generateSecret()}>{rotationSecret || rotationAlreadyCommitted ? T("pages.apps.chat.GitHubConnectionRecovery.generateAnotherSecret") : T("pages.apps.chat.GitHubConnectionRecovery.generateWebhookSecret")}</Button>
      {rotationUncertain && <p role="status" className="text-sm">{T("pages.apps.chat.GitHubConnectionRecovery.theActiveSecretIs")}</p>}
      {rotationUncertain && rotationSecret && <Button type="button" variant="outline" disabled={pending} onClick={async () => {
        setPending(true);
        try { if (await checkSavedRotation(rotationGeneration ?? undefined)) setError(""); }
        finally { setPending(false); }
      }}>{T("pages.apps.chat.GitHubConnectionRecovery.checkSavedSecretStatus")}</Button>}
      {rotationSecret && !rotationUncertain && <div className="space-y-2">
        <Label htmlFor="github-rotation-secret">{T("pages.apps.chat.GitHubConnectionRecovery.newWebhookSecret")}</Label>
        <Input id="github-rotation-secret" type="password" autoComplete="off" disabled={pending} readOnly value={rotationSecret} />
        {!pending && <CopyText text={rotationSecret} ariaLabel="Copy webhook secret" className="text-sm underline">{T("pages.apps.chat.GitHubConnectionRecovery.copyWebhookSecret")}</CopyText>}
      </div>}
    </section>}
    {error && <div role="alert" className="space-y-2 rounded-lg border border-destructive/40 bg-destructive/5 p-4 text-sm">
      <p className="font-medium">{rotateWebhookSecret ? T("pages.apps.chat.GitHubConnectionRecovery.couldNotFinishSecret") : replace ? T("pages.apps.chat.GitHubConnectionRecovery.couldNotReconnectThis") : T("pages.apps.chat.GitHubConnectionRecovery.couldNotReconnectThe")}</p>
      <p className="break-words">{error}</p>
      <p>{rotateWebhookSecret ? T("pages.apps.chat.GitHubConnectionRecovery.useTheNewestSecret") : T("pages.apps.chat.GitHubConnectionRecovery.tryAgainIfThe")}</p>
    </div>}
    {reconnect && !rotateWebhookSecret && !credentialFields && <Button variant="link" className="h-auto p-0" disabled={pending} onClick={() => { setReplace(!replace); setError(""); }}>
      {replace ? T("pages.apps.chat.GitHubConnectionRecovery.useSavedCredentialsInstead") : T("pages.apps.chat.GitHubConnectionRecovery.replaceAppCredentials")}
    </Button>}
    {replace && <div className="space-y-6">
      <div className="space-y-2 text-sm">
        <h2 className="text-base font-semibold">{reconnect ? T("pages.apps.chat.GitHubConnectionRecovery.replaceCredentialsForThe") : T("pages.apps.chat.GitHubConnectionRecovery.connectYourExistingGithub")}</h2>
        <p><a href={gitHubAppSettingsUrl(endpoint)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 underline">{T("pages.apps.chat.GitHubConnectionRecovery.openGithubAppSettings")}<ExternalLink className="size-3.5" /></a> {T("pages.apps.chat.GitHubConnectionRecovery.andChoose")} <strong>{appName}</strong>.</p>
        <p className="text-muted-foreground">{T("pages.apps.chat.GitHubConnectionRecovery.ifItSOwned")}</p>
        {credentialFields && <p className="text-muted-foreground">{T("pages.apps.chat.GitHubConnectionRecovery.enterTheRequestedCredentials")}</p>}
      </div>
      {needsPrivateKey && <div className="space-y-2">
        <CredentialLabel id="github-app-id" label={T("pages.apps.chat.GitHubConnectionRecovery.appId")} help="The numeric App ID on the GitHub App’s settings page. This is different from its Client ID or installation ID." />
        <p id="github-app-id-help" className="text-sm text-muted-foreground">{T("pages.apps.chat.GitHubConnectionRecovery.copy")} <strong>{T("pages.apps.chat.GitHubConnectionRecovery.appId")}</strong> {T("pages.apps.chat.GitHubConnectionRecovery.fromTheAppS")} {reconnect && T("pages.apps.chat.GitHubConnectionRecovery.theSavedIdIs")}</p>
        <Input id="github-app-id" aria-describedby="github-app-id-help" inputMode="numeric" value={credentials.appId} disabled={pending} aria-invalid={appIdInvalid} onChange={event => setCredentials({ ...credentials, appId: event.target.value })} />
        {appIdInvalid && <p role="alert" className="text-sm text-destructive">{T("pages.apps.chat.GitHubConnectionRecovery.useTheNumericApp")}</p>}
      </div>}
      {needsPrivateKey && <div className="space-y-2">
        <CredentialLabel id="github-private-key" label={T("pages.apps.chat.GitHubConnectionRecovery.privateKey")} help="Upload the .pem file downloaded from this GitHub App, or paste its entire contents, including the BEGIN and END lines." />
        <ol id="github-private-key-help" className="list-decimal space-y-2 pl-5 text-sm text-muted-foreground">
          <li>{T("pages.apps.chat.GitHubConnectionRecovery.inTheSameApp")} <strong>{T("pages.apps.chat.GitHubConnectionRecovery.credentialsKeyPairsNew")}</strong>{T("pages.apps.chat.GitHubConnectionRecovery.onTheOlderSettings")} <strong>{T("pages.apps.chat.GitHubConnectionRecovery.privateKeysGenerateA")}</strong>.</li>
          <li>{T("pages.apps.chat.GitHubConnectionRecovery.uploadTheDownloaded")} <strong>.pem</strong> {T("pages.apps.chat.GitHubConnectionRecovery.fileBelowOrPaste")}</li>
        </ol>
        <p className="text-sm text-muted-foreground">{T("pages.apps.chat.GitHubConnectionRecovery.youCanReuseA")}</p>
        <Input type="file" accept=".pem" aria-label={T("pages.apps.chat.GitHubConnectionRecovery.uploadPrivateKeyPem")} disabled={pending} onChange={async event => {
          const file = event.target.files?.[0];
          if (!file) return;
          setFileError("");
          try {
            const privateKey = await file.text();
            setCredentials(current => ({ ...current, privateKey }));
            setPrivateKeyDraft("");
          } catch { setFileError("Could not read this file. Try again or paste the key below."); }
        }} />
        <Input id="github-private-key" type="password" autoComplete="off" placeholder={keyLoaded ? T("pages.apps.chat.GitHubConnectionRecovery.pasteAReplacementPem") : T("pages.apps.chat.GitHubConnectionRecovery.orPasteTheComplete")} aria-describedby="github-private-key-help" disabled={pending} value={privateKeyDraft} aria-invalid={keyInvalid}
          onPaste={event => { event.preventDefault(); setCredentials({ ...credentials, privateKey: event.clipboardData.getData("text") }); setPrivateKeyDraft(""); setFileError(""); }}
          onChange={event => { setPrivateKeyDraft(event.target.value); setCredentials({ ...credentials, privateKey: event.target.value }); }} />
        {keyLoaded && <p role="status" className="text-sm">{T("pages.apps.chat.GitHubConnectionRecovery.privateKeyLoadedPaste")}</p>}
        {keyInvalid && <p role="alert" className="text-sm text-destructive">{T("pages.apps.chat.GitHubConnectionRecovery.useAPemPrivate")}</p>}
        {fileError && <p role="alert" className="text-sm text-destructive">{fileError}</p>}
        <a className="inline-flex items-center gap-1 text-sm underline" href="https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/managing-private-keys-for-github-apps" target="_blank" rel="noreferrer">{T("pages.apps.chat.GitHubConnectionRecovery.githubSPrivateKey")}<ExternalLink className="size-3.5" /></a>
      </div>}
      {needsWebhookSecret && <div className="space-y-2">
        <CredentialLabel id="github-webhook-secret" label={T("pages.apps.chat.GitHubConnectionRecovery.webhookSecret")} help="The secret configured for this App’s webhook. It must match GitHub exactly." />
        <p className="text-sm text-muted-foreground">{T("pages.apps.chat.GitHubConnectionRecovery.useTheSecretSaved")}</p>
        <Input id="github-webhook-secret" type="password" autoComplete="off" disabled={pending} value={credentials.webhookSecret} onChange={event => setCredentials({ ...credentials, webhookSecret: event.target.value })} />
      </div>}
      {credentialFields?.includes("clientSecret") && <div className="space-y-2">
        <CredentialLabel id="github-client-secret" label={T("pages.apps.chat.GitHubConnectionRecovery.clientSecret")} help="The client secret for this GitHub App’s user authentication. Leave the saved private key in place." />
        <Input id="github-client-secret" type="password" autoComplete="off" disabled={pending} value={credentials.clientSecret ?? ""} onChange={event => setCredentials({ ...credentials, clientSecret: event.target.value })} />
      </div>}
    </div>}
    <SetupWizardFooter onSaveExit={onExit} disabled={pending}>
      <Button aria-label={actionLabel} disabled={pending || incomplete || rotationUncertain || (rotateWebhookSecret && !rotationSecret && !rotationAlreadyCommitted)} onClick={() => void connect()}>
        {pending && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
        <span className="sm:hidden" aria-hidden="true">{pending ? T("pages.apps.chat.GitHubConnectionRecovery.checking") : reconnect ? T("pages.apps.chat.GitHubConnectionRecovery.reconnect") : T("pages.apps.chat.GitHubConnectionRecovery.connect")}</span>
        <span className="hidden sm:inline" aria-hidden="true">{actionLabel}</span>
      </Button>
    </SetupWizardFooter>
  </div>;
}
