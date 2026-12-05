import { t as T } from "@/i18n";
import { useState, type KeyboardEvent, type ReactNode } from "react";
import { Check, Copy, Loader2, Plus, X } from "lucide-react";
import type { AppDefinition, ConnectToolAppResult } from "@paperclipai/shared";
import { InlineBanner } from "@/components/InlineBanner";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import { RadioCard } from "@/components/ui/radio-card";
import { ANALYTICS_NO_CAPTURE_CLASS } from "@/lib/analytics/privacy";
import { redactUrlSecrets } from "@/lib/redact-url-secrets";
import { useCopyAction } from "@/lib/use-copy-action";
import { cn } from "@/lib/utils";
import { AppLogo } from "@/pages/apps/AppLogo";
import { MachineSignInSetup } from "./MachineSignInSetup";
import {
  canSubmitGenericConnect,
  customHeaderError,
  newCustomHeaderRow,
  type CustomHeaderRow,
  type GenericConnectGuidance,
  type GenericMcpAuthMode,
} from "@/pages/apps/generic-mcp-connect";

/**
 * How the server authenticates, in its own terms. Paperclip decides internally
 * which protocol satisfies the choice; none of that belongs on this screen.
 * Ordered by how often an operator needs each one.
 */
const AUTH_OPTIONS: Array<{ mode: GenericMcpAuthMode; title: string; description: string }> = [
  {
    mode: "auto",
    get title() { return T("features.connections.GenericMcpConnectStep.letProductCheck", { product: "Paperclip" }); },
    get description() { return T("features.connections.GenericMcpConnectStep.productAsksTheServer", { product: "Paperclip" }); },
  },
  {
    mode: "bearer",
    get title() { return T("features.connections.GenericMcpConnectStep.keyOrToken"); },
    get description() { return T("features.connections.GenericMcpConnectStep.productSendsYourKey", { product: "Paperclip" }); },
  },
  {
    mode: "oauth",
    get title() { return T("features.connections.GenericMcpConnectStep.browserSignIn"); },
    get description() { return T("features.connections.GenericMcpConnectStep.youLlSignIn"); },
  },
  {
    mode: "custom_headers",
    get title() { return T("features.connections.GenericMcpConnectStep.customHeaders"); },
    get description() { return T("features.connections.GenericMcpConnectStep.forServersThatName"); },
  },
  {
    mode: "none",
    get title() { return T("features.connections.GenericMcpConnectStep.noSignInNeeded"); },
    get description() { return T("features.connections.GenericMcpConnectStep.theServerIsOpen"); },
  },
];

/** The resolved sign-in choice, stated in one line beside its Change control. */
export function genericMcpAuthSummary(input: {
  authMode: GenericMcpAuthMode;
  headers: CustomHeaderRow[];
  oauthClientId: string;
}): string {
  switch (input.authMode) {
    case "none":
      return T("features.connections.GenericMcpConnectStep.noSignInThe");
    case "bearer":
      return T("features.connections.GenericMcpConnectStep.signsInWithA");
    case "custom_headers": {
      const count = input.headers.filter((row) => row.name.trim() && row.value.trim()).length;
      return count === 0
        ? T("features.connections.GenericMcpConnectStep.signsInWithCustom")
        : T("features.connections.GenericMcpConnectStep.signsInWithCount", { count, value: count === 1 ? T("words.header") : T("words.headers") });
    }
    case "oauth":
      return input.oauthClientId.trim()
        ? T("features.connections.GenericMcpConnectStep.youLlSignIn")
        : T("features.connections.GenericMcpConnectStep.youLlSignIn2");
    default:
      return T("features.connections.GenericMcpConnectStep.productAsksTheServer2", { product: "Paperclip" });
  }
}

/**
 * The connect screen for an unknown remote MCP server.
 *
 * The address alone is the whole default path. How the server signs in is a
 * stated default with a Change control, in the same shape as the access line
 * below it, so the screen reads as two resolved answers and one action. Each
 * sign-in option keeps its own fields directly beneath it.
 *
 * The operator picks how the server signs in, never which protocol Paperclip
 * uses to satisfy it, so no protocol jargon appears here. The header keeps the
 * endpoint host and its "Unverified server" label visible the whole way
 * through, so the operator can always see whose server agents will call.
 */
export function GenericMcpConnectStep({
  link,
  name,
  needsKey,
  keyValue,
  onKeyChange,
  authMode,
  onAuthModeChange,
  headers,
  onHeadersChange,
  oauthClientId,
  onOAuthClientIdChange,
  oauthClientSecret,
  onOAuthClientSecretChange,
  callbackUrl,
  advancedOpen,
  onAdvancedOpenChange,
  guidance,
  matchedEntry,
  onUseMatchedEntry,
  submitting,
  defaults,
  onBack,
  onConnect,
  machineSignIn,
}: {
  link: string;
  name: string;
  /** Set by the server's probe after a credential challenge, never guessed. */
  needsKey: boolean;
  keyValue: string;
  onKeyChange: (next: string) => void;
  authMode: GenericMcpAuthMode;
  onAuthModeChange: (next: GenericMcpAuthMode) => void;
  headers: CustomHeaderRow[];
  onHeadersChange: (next: CustomHeaderRow[]) => void;
  oauthClientId: string;
  onOAuthClientIdChange: (next: string) => void;
  oauthClientSecret: string;
  onOAuthClientSecretChange: (next: string) => void;
  callbackUrl?: string | null;
  advancedOpen: boolean;
  onAdvancedOpenChange: (next: boolean) => void;
  guidance: GenericConnectGuidance | null;
  /** A curated app whose endpoint matches, offered as a convenience only. */
  matchedEntry?: AppDefinition | null;
  onUseMatchedEntry?: () => void;
  submitting: boolean;
  /** The stated access default and its Change disclosure. */
  defaults?: ReactNode;
  onBack: () => void;
  onConnect: () => void;
  /** Offered only for organization connections: personal connections sign in as the person. */
  machineSignIn?: { companyId: string; applicationId?: string | null; onConnected: (result: ConnectToolAppResult) => void } | null;
}) {
  const [clientFieldsOpen, setClientFieldsOpen] = useState(false);
  // Machine sign-in runs its own setup and test, so it is a choice beside the modes, not one of them.
  const [machineSelected, setMachineSelected] = useState(false);
  const { copied: callbackCopied, failed: callbackCopyFailed, copy: copyCallbackUrl } = useCopyAction();
  const machine = Boolean(machineSelected && machineSignIn);
  const headerError = authMode === "custom_headers" ? customHeaderError(headers) : null;
  const canSubmit = canSubmitGenericConnect({
    link,
    name,
    authMode,
    needsKey,
    keyValue,
    headers,
    oauthClientId,
    oauthClientSecret,
  });
  const displayedLink = matchedEntry?.slug === "zapier" ? redactUrlSecrets(link) : link;
  const probedKey = authMode === "auto" && needsKey;
  // Stay open while the chosen option still needs something typed into it, so
  // a disabled primary action always has its reason on screen.
  const choiceNeedsInput = (authMode === "bearer" || authMode === "custom_headers") && !canSubmit;
  const expanded = advancedOpen || choiceNeedsInput || machine;
  const showClientFields = clientFieldsOpen
    || oauthClientId.trim().length > 0
    || oauthClientSecret.trim().length > 0
    || guidance?.focus === "oauth_client"
    || guidance?.focus === "credentials";

  const updateHeader = (id: string, patch: Partial<CustomHeaderRow>) => {
    onHeadersChange(headers.map((row) => (row.id === id ? { ...row, ...patch } : row)));
  };

  const moveSelection = (event: KeyboardEvent<HTMLDivElement>) => {
    // Arrow keys inside an option's own fields belong to that field.
    if ((event.target as HTMLElement).getAttribute("role") !== "radio") return;
    // Only this group's own options: a nested choice (machine sign-in's) handles its own keys.
    if ((event.target as HTMLElement).closest('[role="radiogroup"]') !== event.currentTarget) return;
    const step = event.key === "ArrowDown" || event.key === "ArrowRight"
      ? 1
      : event.key === "ArrowUp" || event.key === "ArrowLeft"
        ? -1
        : 0;
    if (step === 0) return;
    event.preventDefault();
    const count = AUTH_OPTIONS.length + (machineSignIn ? 1 : 0);
    const index = machine ? AUTH_OPTIONS.length : AUTH_OPTIONS.findIndex((option) => option.mode === authMode);
    const next = (index + step + count) % count;
    if (next === AUTH_OPTIONS.length) setMachineSelected(true);
    else {
      setMachineSelected(false);
      onAuthModeChange(AUTH_OPTIONS[next]!.mode);
    }
    event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]')[next]?.focus();
  };

  const keyField = (label: string | null) => (
    <div>
      {label ? (
        <label className="text-sm font-medium text-foreground" htmlFor="generic-mcp-key">{label}</label>
      ) : null}
      <Input
        id="generic-mcp-key"
        type="password"
        autoComplete="off"
        aria-label={label ? undefined : T("features.connections.GenericMcpConnectStep.keyOrToken")}
        value={keyValue}
        onChange={(event) => onKeyChange(event.target.value)}
        placeholder={T("features.connections.GenericMcpConnectStep.pasteTheKeyOr")}
        className={label ? "mt-2 h-11 font-mono" : "h-11 font-mono"}
      />
      <p className="mt-2 text-xs text-muted-foreground">
        {T("features.connections.GenericMcpConnectStep.grantThisKeyAccess", { product: "Paperclip" })}
      </p>
    </div>
  );

  const optionFields = (mode: GenericMcpAuthMode): ReactNode => {
    if (mode === "bearer") return keyField(null);
    if (mode === "custom_headers") {
      return (
        <div className="space-y-2">
          {headers.map((row) => (
            <div key={row.id} className="flex items-center gap-2">
              <Input
                value={row.name}
                onChange={(event) => updateHeader(row.id, { name: event.target.value })}
                placeholder={T("features.connections.GenericMcpConnectStep.headerName")}
                aria-label={T("features.connections.GenericMcpConnectStep.headerName")}
                autoComplete="off"
                spellCheck={false}
                className="h-10 font-mono"
              />
              <Input
                type="password"
                autoComplete="off"
                value={row.value}
                onChange={(event) => updateHeader(row.id, { value: event.target.value })}
                placeholder={T("features.connections.GenericMcpConnectStep.value")}
                aria-label={row.name.trim() ? T("features.connections.GenericMcpConnectStep.valueForValue", { value: row.name.trim() }) : T("features.connections.GenericMcpConnectStep.headerValue")}
                className="h-10 font-mono"
              />
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="shrink-0 text-muted-foreground"
                aria-label={row.name.trim() ? T("features.connections.GenericMcpConnectStep.removeValue", { value: row.name.trim() }) : T("features.connections.GenericMcpConnectStep.removeHeader")}
                onClick={() => onHeadersChange(headers.filter((candidate) => candidate.id !== row.id))}
                disabled={headers.length === 1}
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </Button>
            </div>
          ))}
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="-ml-2.5"
              onClick={() => onHeadersChange([...headers, newCustomHeaderRow()])}
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              {T("features.connections.GenericMcpConnectStep.addHeader")}
            </Button>
            <p className="text-xs text-muted-foreground">{T("features.connections.GenericMcpConnectStep.valuesAreStoredAs")}</p>
          </div>
          {headerError ? <p role="alert" className="text-xs text-destructive">{headerError}</p> : null}
        </div>
      );
    }
    if (mode === "oauth") {
      if (!showClientFields) {
        return (
          <Button
            type="button"
            variant="link"
            className="h-auto p-0 text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground"
            onClick={() => setClientFieldsOpen(true)}
          >
            {T("features.connections.GenericMcpConnectStep.useYourOwnClient")}
          </Button>
        );
      }
      return (
        <div className="space-y-4">
          <p className="text-xs text-muted-foreground">
            {T("features.connections.GenericMcpConnectStep.productSetsSignIn", { product: "Paperclip" })}
          </p>
          {callbackUrl ? (
            <div>
              <label className="text-sm font-medium text-foreground">{T("features.connections.GenericMcpConnectStep.productCallbackUrl", { product: "Paperclip" })}</label>
              <div className="mt-2 flex min-w-0 flex-col gap-2 sm:flex-row">
                <div
                  title={callbackUrl}
                  className="min-h-10 min-w-0 flex-1 rounded-md border border-input bg-muted/40 px-3 py-2 font-mono text-xs leading-tight text-foreground break-all"
                >
                  {callbackUrl}
                </div>
                <Button
                  type="button"
                  variant="outline"
                  className="shrink-0"
                  aria-label={T("features.connections.GenericMcpConnectStep.copyCallbackUrl")}
                  onClick={() => void copyCallbackUrl(callbackUrl)}
                >
                  {callbackCopied ? <Check className="mr-2 h-4 w-4" aria-hidden="true" /> : <Copy className="mr-2 h-4 w-4" aria-hidden="true" />}
                  {callbackCopied ? T("features.connections.GenericMcpConnectStep.copied") : callbackCopyFailed ? T("features.connections.GenericMcpConnectStep.copyFailed") : T("features.connections.GenericMcpConnectStep.copy")}
                </Button>
              </div>
              <p className="mt-2 text-xs text-muted-foreground">
                {T("features.connections.GenericMcpConnectStep.shareThisExactUrl")}
              </p>
            </div>
          ) : null}
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="text-sm font-medium text-foreground" htmlFor="generic-mcp-client-id">
                {T("features.connections.GenericMcpConnectStep.clientId")}
              </label>
              <Input
                id="generic-mcp-client-id"
                value={oauthClientId}
                onChange={(event) => onOAuthClientIdChange(event.target.value)}
                autoComplete="off"
                spellCheck={false}
                placeholder={T("features.connections.GenericMcpConnectStep.optional")}
                className="mt-2 h-10 font-mono"
              />
            </div>
            <div>
              <label className="text-sm font-medium text-foreground" htmlFor="generic-mcp-client-secret">
                {T("features.connections.GenericMcpConnectStep.clientSecret")}
              </label>
              <Input
                id="generic-mcp-client-secret"
                type="password"
                autoComplete="off"
                value={oauthClientSecret}
                onChange={(event) => onOAuthClientSecretChange(event.target.value)}
                placeholder={T("features.connections.GenericMcpConnectStep.optional")}
                className="mt-2 h-10 font-mono"
              />
            </div>
          </div>
        </div>
      );
    }
    return null;
  };

  return (
    <div className="mx-auto max-w-xl">
      <div className="flex flex-col gap-6">
        <p className={cn("min-w-0 truncate font-mono text-sm text-muted-foreground", ANALYTICS_NO_CAPTURE_CLASS)} title={displayedLink}>{displayedLink}</p>

        {matchedEntry && onUseMatchedEntry ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-muted/40 px-3 py-2">
            <div className="flex min-w-0 items-center gap-2 text-sm">
              <AppLogo name={matchedEntry.name} logoUrl={matchedEntry.branding.logoUrl} darkLogoUrl={matchedEntry.branding.darkLogoUrl} size={24} />
              <span className="truncate">{T("features.connections.GenericMcpConnectStep.productHasAGuided", { name: matchedEntry.name, product: "Paperclip" })}</span>
            </div>
            <Button type="button" size="sm" variant="outline" onClick={onUseMatchedEntry}>
              {T("features.connections.GenericMcpConnectStep.useName", { name: matchedEntry.name })}
            </Button>
          </div>
        ) : null}

        {guidance ? (
          <InlineBanner tone="warning" title={guidance.title}>
            {guidance.body}
          </InlineBanner>
        ) : null}

        {probedKey ? keyField(T("features.connections.GenericMcpConnectStep.appKey")) : null}
      </div>

      <Collapsible
        open={expanded}
        onOpenChange={onAdvancedOpenChange}
        className="mt-6 rounded-lg border border-border bg-muted/30 px-4 py-3"
      >
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <p className="text-sm text-muted-foreground">
            {expanded ? T("features.connections.GenericMcpConnectStep.howDoesThisServer") : genericMcpAuthSummary({ authMode, headers, oauthClientId })}
          </p>
          <CollapsibleTrigger asChild>
            <Button
              type="button"
              variant="link"
              className="h-auto p-0 text-xs font-semibold underline underline-offset-2"
              disabled={submitting || choiceNeedsInput || machine}
              data-testid="generic-mcp-sign-in-toggle"
            >
              {expanded ? T("features.connections.GenericMcpConnectStep.done") : T("features.connections.GenericMcpConnectStep.change")}
            </Button>
          </CollapsibleTrigger>
        </div>
        <CollapsibleContent>
          <div
            role="radiogroup"
            aria-label={T("features.connections.GenericMcpConnectStep.howThisServerSigns")}
            className="mt-3 grid gap-2 pb-1"
            onKeyDown={moveSelection}
          >
            {AUTH_OPTIONS.map((option) => {
              const selected = !machine && option.mode === authMode;
              const fields = selected ? optionFields(option.mode) : null;
              return (
                <div key={option.mode}>
                  <RadioCard
                    selected={selected}
                    title={option.title}
                    description={option.description}
                    tabIndex={selected ? 0 : -1}
                    disabled={submitting}
                    className="bg-background"
                    onClick={() => {
                      setMachineSelected(false);
                      onAuthModeChange(option.mode);
                    }}
                  />
                  {fields ? <div className="px-4 pb-2 pt-3">{fields}</div> : null}
                </div>
              );
            })}
            {machineSignIn ? (
              <div>
                <RadioCard
                  selected={machine}
                  title={T("features.connections.GenericMcpConnectStep.machineSignIn")}
                  description={T("features.connections.GenericMcpConnectStep.yourOrganizationSAutomation")}
                  tabIndex={machine ? 0 : -1}
                  disabled={submitting}
                  className="bg-background"
                  onClick={() => setMachineSelected(true)}
                />
                {machine ? (
                  <div className="px-4 pb-2 pt-3">
                    <MachineSignInSetup
                      companyId={machineSignIn.companyId}
                      applicationId={machineSignIn.applicationId}
                      link={link}
                      name={name}
                      onBack={onBack}
                      onConnected={machineSignIn.onConnected}
                      beforeFooter={defaults}
                    />
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        </CollapsibleContent>
      </Collapsible>

      {/* Machine sign-in owns its footer (Test connection, not Check link) and shows the access line above it. */}
      {machine ? null : (
        <>
          {defaults}

          <div className="mt-8 flex items-center justify-between">
            <Button variant="ghost" onClick={onBack} disabled={submitting}>
              {T("features.connections.GenericMcpConnectStep.back")}
            </Button>
            <Button onClick={onConnect} disabled={submitting || !canSubmit || Boolean(headerError)}>
              {submitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {submitting ? T("features.connections.GenericMcpConnectStep.checking") : T("features.connections.GenericMcpConnectStep.checkLink")}
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
