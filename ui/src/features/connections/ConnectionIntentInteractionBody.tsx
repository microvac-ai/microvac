import { t as T } from "@/i18n";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CheckCircle2,
  Clock,
  Loader2,
  Plug,
  RotateCcw,
  XCircle,
} from "lucide-react";
import { AI_CONNECTION_CAPABILITIES, aiProviderSchema, type AiAuthMethod, type ConnectionIntentInteraction } from "@paperclipai/shared";
import { AgentMailIntentSetup } from "./AgentMailIntentSetup";
import { connectionIntentsApi } from "@/api/connection-intents";
import { aiConnectionsApi } from "@/api/ai-connections";
import { agentsApi } from "@/api/agents";
import { describeError } from "@/api/errors";
import { QueryErrorState, useQueryView } from "@/components/QueryView";
import { AiConnectionCredentialStep } from "@/components/ai-connections/AiConnectionCredentialStep";
import { AiProviderSetup } from "@/components/ai-connections/AiProviderSetup";
import { defaultAiConnectionName } from "@/components/ai-connections/model";
import { AppLogo } from "@/pages/apps/AppLogo";
import { AgentAvatar } from "@/components/AgentAvatar";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  ConnectionSetupFlow,
  type ConnectionSetupCompletion,
  type ConnectionSetupFlowProps,
} from "./ConnectionSetupFlow";

import { DecisionCardFooter } from "@/components/DecisionCardFooter";
import { NeedsYouPanel, NeedsYouPanelNote, NeedsYouPanelRow } from "@/components/coordinator/NeedsYouCardKit";
import { ANALYTICS_MASK_CLASS } from "@/lib/analytics/privacy";
import { cn } from "@/lib/utils";

export interface ConnectionIntentInteractionBodyProps {
  footerSlot?: ReactNode;
  /** A Needs You card (PAP-775): the service in an inset panel, the verbs in the footer. */
  compact?: boolean;
  /** The Needs You page's artifact row, first in the panel. */
  artifactRow?: ReactNode;
  interaction: ConnectionIntentInteraction;
  currentUserId?: string | null;
  addresseeLabel: string;
  addresseeName?: string;
  renderSetup?: (props: ConnectionSetupFlowProps) => ReactNode;
}

export function ConnectionIntentInteractionBody({
  footerSlot,
  compact = false,
  artifactRow,
  interaction,
  currentUserId,
  addresseeLabel,
  addresseeName,
  renderSetup,
}: ConnectionIntentInteractionBodyProps) {
  const [open, setOpen] = useState(false);
  const [adoptionConnectionId, setAdoptionConnectionId] = useState<string | null>(null);
  const focusTargetRef = useRef<HTMLDivElement>(null);
  const setupGeneration = useRef(0);
  const generation = setupGeneration.current;
  const closeSetup = () => {
    setupGeneration.current += 1;
    selectAiAccountMutation.reset();
    setOpen(false);
  };
  const queryClient = useQueryClient();
  const isAddressee = Boolean(
    currentUserId && interaction.addresseeUserId === currentUserId,
  );
  const isPending = interaction.status === "pending";
  const isAi = interaction.payload.purpose === "ai";
  const isChatHandoff = Boolean(interaction.payload.savedSetup);
  const provider = isAi ? aiProviderSchema.safeParse(interaction.payload.serviceSlug).data : undefined;
  const serviceName = provider ? AI_CONNECTION_CAPABILITIES[provider].name : interaction.payload.serviceName;
  const isEmail = interaction.payload.purpose === "channel" && interaction.payload.serviceSlug === "agentmail";
  const serviceLogo = <AppLogo
    name={interaction.payload.serviceName}
    brandKey={interaction.payload.serviceSlug.startsWith("connection:") ? undefined : interaction.payload.serviceSlug}
    logoUrl={interaction.payload.serviceLogoUrl}
    darkLogoUrl={interaction.payload.serviceDarkLogoUrl}
    size={20}
    compact
  />;
  const accessRequest = interaction.payload.accessRequest;
  const agentQuery = useQuery({
    queryKey: ["agents", "detail", interaction.payload.requestingAgentId, interaction.companyId],
    queryFn: () => agentsApi.get(interaction.payload.requestingAgentId, interaction.companyId),
    enabled: Boolean(accessRequest) && isPending,
  });
  const focusTargetId = `connection-intent-focus-target-${interaction.id}`;

  const invalidateTask = async (
    updatedInteraction?: ConnectionIntentInteraction,
  ) => {
    if (updatedInteraction) {
      queryClient.setQueriesData<ConnectionIntentInteraction[]>(
        { queryKey: ["issues", "interactions"] },
        (current) =>
          current?.map((candidate) =>
            candidate.id === updatedInteraction.id
              ? updatedInteraction
              : candidate,
          ),
      );
    }
    await Promise.all([
      // Task routes may key these caches by either UUID or human identifier.
      // Prefix invalidation reaches the mounted task without requiring that
      // routing identity to leak into the reusable interaction card.
      queryClient.invalidateQueries({ queryKey: ["issues", "interactions"] }),
      queryClient.invalidateQueries({ queryKey: ["issues", "detail"] }),
    ]);
  };
  const returnFocusToCard = () => {
    // Completing an intent can move it from the composer takeover to the
    // durable timeline. That replaces this component instance, so its ref can
    // be cleared before focus restoration runs. Retry for a few paint frames
    // and resolve the stable interaction-specific target from the new host.
    const focusCurrentTarget = (remainingAttempts: number) => {
      window.requestAnimationFrame(() => {
        const target =
          document.getElementById(focusTargetId) ?? focusTargetRef.current;
        target?.focus();
        if (remainingAttempts > 1) {
          focusCurrentTarget(remainingAttempts - 1);
        }
      });
    };
    focusCurrentTarget(3);
  };

  const setupQuery = useQuery({
    queryKey: ["connection-intent", interaction.id, "setup-options"],
    queryFn: () => connectionIntentsApi.setupOptions(interaction.id),
    enabled: isAddressee && isPending,
    refetchInterval: isPending && (open || interaction.payload.phase === "authorizing") ? 2_000 : false,
  });
  const setupView = useQueryView(setupQuery);
  // Loaded options stay usable through a transient refetch failure (`stale`);
  // only a real failure, or nothing loaded yet, shows the setup placeholder.
  const setupUnavailable = setupQuery.isLoading || setupView.kind === "reconnecting" || setupView.kind === "error";

  useEffect(() => {
    const current = setupQuery.data?.interaction;
    if (current && current.status !== "pending" && isPending) {
      void invalidateTask(current);
      setOpen(false);
      returnFocusToCard();
    }
  }, [setupQuery.data?.interaction, isPending]);

  const completeMutation = useMutation({
    mutationFn: (connectionId: string) =>
      connectionIntentsApi.complete(interaction.id, connectionId),
    onSuccess: async (updatedInteraction) => {
      await invalidateTask(updatedInteraction);
      setOpen(false);
      returnFocusToCard();
    },
  });
  const adoptMutation = useMutation({
    mutationFn: (connectionId: string) => agentsApi.adoptAiConnection(
      interaction.payload.requestingAgentId, interaction.id, connectionId, interaction.companyId,
    ),
    onSuccess: async (updatedInteraction) => {
      await invalidateTask(updatedInteraction);
      setAdoptionConnectionId(null);
      setOpen(false);
      returnFocusToCard();
    },
  });
  const declineMutation = useMutation({
    mutationFn: () => connectionIntentsApi.decline(interaction.id),
    onSuccess: async (updatedInteraction) => {
      await invalidateTask(updatedInteraction);
      setOpen(false);
      returnFocusToCard();
    },
  });
  const phaseMutation = useMutation({
    mutationFn: (phase: ConnectionIntentInteraction["payload"]["phase"]) =>
      connectionIntentsApi.setPhase(interaction.id, phase),
    onSuccess: invalidateTask,
  });
  const mutatePhase = phaseMutation.mutate;
  const handlePhaseChange = useCallback(
    (phase: ConnectionIntentInteraction["payload"]["phase"]) =>
      mutatePhase(phase),
    [mutatePhase],
  );

  const finishNewConnection = async (completion: ConnectionSetupCompletion) => {
    // A completed credential save survives cancellation, but an abandoned form
    // must not accept the task request (even if a new form has since opened).
    if (isAi && generation !== setupGeneration.current) {
      await setupQuery.refetch();
      return;
    }
    if (completion.resolvedByCallback) {
      // A browser message cannot establish authorization. Read the durable result.
      const verified = await setupQuery.refetch();
      if (verified.data?.interaction.status !== "accepted") return;
      await invalidateTask(verified.data.interaction);
      setOpen(false);
      returnFocusToCard();
      return;
    }
    if (setupQuery.data?.aiConnectionRequiresAdoption) {
      setAdoptionConnectionId(completion.connectionId);
    } else {
      completeMutation.mutate(completion.connectionId);
    }
  };

  const selectAiAccountMutation = useMutation({
    mutationFn: async (result: { connectionId: string; grantId: string; method: AiAuthMethod; generation: number }) => {
      if (result.generation !== setupGeneration.current) {
        await setupQuery.refetch();
        return;
      }
      const binding = setupQuery.data?.aiConnection;
      const previous = setupQuery.data?.aiRepair?.connection;
      if (binding && previous && result.connectionId !== previous.id) {
        if (binding.mode === "responsible_user") {
          await aiConnectionsApi.setDefault(interaction.companyId, result.grantId);
        } else {
          const agent = await agentsApi.get(interaction.payload.requestingAgentId, interaction.companyId);
          const current = agent.runtimeConfig.aiConnection;
          if (!current || current.mode === "responsible_user" || current.mode === "router" || current.connectionId !== previous.id || current.grantId !== previous.grantId) {
            throw new Error(T("features.connections.ConnectionIntentInteractionBody.theAgentSAi"));
          }
          if (result.generation !== setupGeneration.current) return;
          await agentsApi.update(agent.id, {
            runtimeConfig: { ...agent.runtimeConfig, aiConnection: { ...binding, method: result.method, connectionId: result.connectionId, grantId: result.grantId } },
          }, interaction.companyId);
        }
        await queryClient.invalidateQueries({ queryKey: ["ai-connections", interaction.companyId] });
      }
      if (result.generation === setupGeneration.current) await finishNewConnection(result);
    },
  });

  const setupProps: ConnectionSetupFlowProps | null = setupQuery.data ? {
    host: "dialog",
    upstreamServiceName: interaction.payload.upstreamService?.name,
    serviceSlug: interaction.payload.serviceSlug.startsWith("connection:") ? undefined : interaction.payload.serviceSlug,
    configuredConnection: interaction.payload.serviceSlug.startsWith("connection:") ? setupQuery.data.existingConnections[0] : undefined,
    // Tool setup uses the same audience defaults and controls as Apps.
    // Runtime authentication and inboxes still belong to the requesting agent.
    requestedAgentId: interaction.payload.purpose ? setupQuery.data.requestedAgentId : undefined,
    requiredAgentId: interaction.payload.purpose ? undefined : setupQuery.data.requestedAgentId,
    setupAccess: setupQuery.data.interaction?.payload.setupAccess,
    aiConnection: setupQuery.data.aiConnection,
    interactionId: interaction.id,
    existingConnections: setupQuery.data.existingConnections,
    onUseExisting: async (connectionId) => { await completeMutation.mutateAsync(connectionId); },
    onComplete: (completion) => { void finishNewConnection(completion); },
    onOAuthDeclined: () => declineMutation.mutate(),
    onPhaseChange: handlePhaseChange,
    onCancel: () => { closeSetup(); returnFocusToCard(); },
  } : null;

  const resultOutcome = interaction.result?.outcome;
  const status =
    interaction.status === "accepted"
      ? {
          icon: CheckCircle2,
          title: accessRequest ? T("features.connections.ConnectionIntentInteractionBody.servicenameAccessGranted", { serviceName }) : interaction.payload.upstreamService ? T("features.connections.ConnectionIntentInteractionBody.externalProviderConnected") : `${serviceName} connected`,
          body: accessRequest ? null : interaction.payload.upstreamService ? T("features.connections.ConnectionIntentInteractionBody.requestingagentnameCanNowVerify", { requestingAgentName: interaction.payload.requestingAgentName, name: interaction.payload.upstreamService.name }) : isAi ? T("features.connections.ConnectionIntentInteractionBody.thisAgentCanNow") : T("features.connections.ConnectionIntentInteractionBody.requestingagentnameCanUseThis", { requestingAgentName: interaction.payload.requestingAgentName }),
        }
      : interaction.status === "cancelled"
        ? {
            icon: XCircle,
            title: T("features.connections.ConnectionIntentInteractionBody.connectionRequestWithdrawn"),
            body: T("features.connections.ConnectionIntentInteractionBody.thisRequestIsNo"),
          }
      : interaction.status === "rejected"
        ? {
            icon: XCircle,
            title: accessRequest ? T("features.connections.ConnectionIntentInteractionBody.accessDeclined") : T("features.connections.ConnectionIntentInteractionBody.connectionDeclined"),
            body: accessRequest ? null : isAi ? T("features.connections.ConnectionIntentInteractionBody.theTaskStillNeeds") : T("features.connections.ConnectionIntentInteractionBody.requestingagentnameWasNotifiedAnd", { requestingAgentName: interaction.payload.requestingAgentName }),
          }
        : interaction.status === "expired"
          ? {
              icon: Clock,
              title:
                resultOutcome === "superseded"
                  ? T("features.connections.ConnectionIntentInteractionBody.requestSuperseded")
                  : T("features.connections.ConnectionIntentInteractionBody.connectionRequestExpired"),
              body:
                resultOutcome === "superseded"
                  ? T("features.connections.ConnectionIntentInteractionBody.thisRequestWasReplaced")
                  : // The server stores the reason an expiry happened and what to
                    // do next; without it the card only says the request is gone.
                    interaction.result?.reason?.trim()
                    || T("features.connections.ConnectionIntentInteractionBody.thisRequestIsNo"),
            }
          : null;
  const StatusIcon = status?.icon;

  if (status && StatusIcon) {
    return (
      <div
        id={focusTargetId}
        ref={focusTargetRef}
        tabIndex={-1}
        data-testid="connection-intent-focus-target"
      >
        <div
          className="flex items-start gap-3"
          data-testid="connection-intent-terminal"
        >
          <StatusIcon className="mt-0.5 h-5 w-5 shrink-0 text-muted-foreground" />
          <div>
            <p className="font-medium text-foreground">{status.title}</p>
            {status.body ? <p className="mt-1 text-sm text-muted-foreground">{status.body}</p> : null}
          </div>
        </div>
        <DecisionCardFooter leading={footerSlot} className="mt-4" />
      </div>
    );
  }

  if (!isAddressee) {
    return (
      <div
        id={focusTargetId}
        ref={focusTargetRef}
        tabIndex={-1}
        data-testid="connection-intent-focus-target"
      >
        <div
          className="flex items-start gap-3"
          data-testid="connection-intent-waiting"
        >
          <Clock className="mt-0.5 h-5 w-5 shrink-0 text-muted-foreground" />
          <div>
            <p className="font-medium text-foreground">
              {T("features.connections.ConnectionIntentInteractionBody.waitingForAddresseelabel", { addresseeLabel })}
            </p>
            {!accessRequest ? <p className="mt-1 text-sm text-muted-foreground">
              {T("features.connections.ConnectionIntentInteractionBody.onlyTheAddressedPerson")}
            </p> : null}
          </div>
        </div>
        <DecisionCardFooter leading={footerSlot} className="mt-4" />
      </div>
    );
  }

  const needsRetry = interaction.payload.phase === "needs_retry";
  const authorizing = interaction.payload.phase === "authorizing";

  if (accessRequest && compact) {
    const busy = completeMutation.isPending || declineMutation.isPending;
    const askFirst = accessRequest.tools.filter(tool => tool.permission === "ask_first").length;
    return <div id={focusTargetId} ref={focusTargetRef} tabIndex={-1} data-testid="connection-intent-focus-target">
      <div data-testid="connection-intent-access-request" className={cn("space-y-4", ANALYTICS_MASK_CLASS)}>
        <NeedsYouPanel>
          {artifactRow}
          <NeedsYouPanelRow icon={serviceLogo} title={`${interaction.payload.serviceName} · ${accessRequest.connectionName}`}
            meta={`${accessRequest.tools.length} ${accessRequest.tools.length === 1 ? T("words.tool") : T("words.tools")} for ${interaction.payload.requestingAgentName}`} />
          <ul aria-label={T("features.connections.ConnectionIntentInteractionBody.toolPermissions")} className="flex max-h-48 flex-col gap-1 overflow-y-auto text-xs">
            {accessRequest.tools.map(tool => <li key={tool.catalogEntryId} className="flex items-start justify-between gap-3">
              <span className="min-w-0 break-all font-mono text-foreground">{tool.toolName}</span>
              <span className="shrink-0 text-muted-foreground">{tool.permission === "allowed" ? T("features.connections.ConnectionIntentInteractionBody.allowed") : T("features.connections.ConnectionIntentInteractionBody.askFirst")}</span>
            </li>)}
          </ul>
          <NeedsYouPanelNote>
            {T("features.connections.ConnectionIntentInteractionBody.accessAppliesToRequestingagentname", { requestingAgentName: interaction.payload.requestingAgentName })}{askFirst > 0 ? ` · ${askFirst} still ${askFirst === 1 ? T("words.asks") : T("words.ask")} you first` : ""}.
          </NeedsYouPanelNote>
        </NeedsYouPanel>
        {setupView.kind === "error" ? <QueryErrorState error={setupView.error} onRetry={setupView.retry} /> : null}
        {completeMutation.error || declineMutation.error ? <p role="alert" className="text-sm text-destructive">{describeError(completeMutation.error ?? declineMutation.error).body}</p> : null}
        {setupQuery.data?.canGrantAccess === false ? <p role="status" className="text-sm text-muted-foreground">{T("features.connections.ConnectionIntentInteractionBody.connectionManagerRequired")}</p> : null}
        <DecisionCardFooter leading={footerSlot}>
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => declineMutation.mutate()}>{T("features.connections.ConnectionIntentInteractionBody.deny")}</Button>
          <Button size="sm" disabled={busy || !setupQuery.data?.canGrantAccess} onClick={() => completeMutation.mutate(accessRequest.connectionId)}>
            {completeMutation.isPending ? T("features.connections.ConnectionIntentInteractionBody.grantingAccess") : T("features.connections.ConnectionIntentInteractionBody.grantAccess")}
          </Button>
        </DecisionCardFooter>
      </div>
    </div>;
  }

  if (accessRequest) {
    const busy = completeMutation.isPending || declineMutation.isPending;
    return <div id={focusTargetId} ref={focusTargetRef} tabIndex={-1} data-testid="connection-intent-focus-target">
      <div data-testid="connection-intent-access-request" className="space-y-3 rounded-lg border border-border bg-card p-4">
        <div className="flex items-center gap-3">
          <AgentAvatar agent={agentQuery.data ?? { id: interaction.payload.requestingAgentId, name: interaction.payload.requestingAgentName }} size={32} label={interaction.payload.requestingAgentName} />
          <div className="min-w-0 flex-1">
            <p className={cn("text-sm font-medium text-foreground", ANALYTICS_MASK_CLASS)}>{T("features.connections.ConnectionIntentInteractionBody.grantRequestingagentnameAccessTo", { requestingAgentName: interaction.payload.requestingAgentName, connectionName: accessRequest.connectionName })}</p>
          </div>
          <AppLogo name={interaction.payload.serviceName} logoUrl={interaction.payload.serviceLogoUrl} darkLogoUrl={interaction.payload.serviceDarkLogoUrl} size={32} />
        </div>
        <ul aria-label={T("features.connections.ConnectionIntentInteractionBody.toolPermissions")} className="max-h-48 space-y-2 overflow-y-auto text-xs">
          {accessRequest.tools.map(tool => <li key={tool.catalogEntryId} className="flex items-start justify-between gap-3">
            <span className="min-w-0 break-all font-mono text-foreground">{tool.toolName}</span>
            <span className="shrink-0 text-muted-foreground">{tool.permission === "allowed" ? T("features.connections.ConnectionIntentInteractionBody.allowed") : T("features.connections.ConnectionIntentInteractionBody.askFirst")}</span>
          </li>)}
        </ul>
        {setupView.kind === "error" ? <QueryErrorState size="inline" error={setupQuery.error} action={T("features.connections.ConnectionIntentInteractionBody.loadThisAccessRequest")} onRetry={setupView.retry} retrying={setupView.isFetching} /> : null}
        {completeMutation.error || declineMutation.error ? <p role="alert" className="text-sm text-destructive">{describeError(completeMutation.error ?? declineMutation.error).body}</p> : null}
        {setupQuery.data?.canGrantAccess === false ? <p role="status" className="text-sm text-muted-foreground">{T("features.connections.ConnectionIntentInteractionBody.connectionManagerRequired")}</p> : null}
        <DecisionCardFooter leading={footerSlot}>
          <div className={footerSlot ? "flex flex-wrap items-center justify-end gap-2" : "flex items-center justify-between gap-2"}>
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => declineMutation.mutate()}>{T("features.connections.ConnectionIntentInteractionBody.notNow")}</Button>
          <Button size="sm" disabled={busy || !setupQuery.data?.canGrantAccess} onClick={() => completeMutation.mutate(accessRequest.connectionId)}>
            {completeMutation.isPending ? T("features.connections.ConnectionIntentInteractionBody.grantingAccess") : T("features.connections.ConnectionIntentInteractionBody.grantAccess")}
          </Button>
          </div>
        </DecisionCardFooter>
      </div>
    </div>;
  }

  const repair = setupQuery.data?.aiRepair;
  const selectedReady = repair && setupQuery.data?.existingConnections.some((connection) => connection.id === repair.connection.id);
  const readyForAdoption = setupQuery.data?.aiConnectionRequiresAdoption
    ? adoptionConnectionId ?? (selectedReady ? repair.connection.id : null)
    : null;
  const setupContent = setupQuery.isLoading || setupView.kind === "reconnecting" ? (
                <div className="flex min-h-48 items-center justify-center gap-2 text-sm text-muted-foreground">
                  <Loader2 className="h-4 w-4 animate-spin" /> {T("features.connections.ConnectionIntentInteractionBody.loadingConnectionOptions")}
                </div>
              ) : setupView.kind === "error" ? (
                <div className="py-6">
                  <QueryErrorState
                    error={setupQuery.error}
                    action={T("features.connections.ConnectionIntentInteractionBody.loadConnectionSetup")}
                    onRetry={setupView.retry}
                    retrying={setupView.isFetching}
                  />
                </div>
              ) : setupProps ? (
                renderSetup ? renderSetup(setupProps) : <ConnectionSetupFlow {...setupProps} />
              ) : null;
  const aiConnection = setupQuery.data?.aiConnection;
  const needsOwnAiConnection = isAi && (!repair || setupQuery.data?.aiConnectionRequiresAdoption) && aiConnection?.mode === "responsible_user";
  const aiProviderName = aiConnection ? AI_CONNECTION_CAPABILITIES[aiConnection.provider].name : serviceName;
  const inlineContent = setupUnavailable ? setupContent
    : readyForAdoption ? <div className="space-y-3">
        <p className="text-sm">
          {T("features.connections.ConnectionIntentInteractionBody.useYourAiprovidernameConnection", { aiProviderName, requestingAgentName: interaction.payload.requestingAgentName })}
        </p>
        <Button disabled={adoptMutation.isPending} onClick={() => adoptMutation.mutate(readyForAdoption)}>
          {adoptMutation.isPending ? T("features.connections.ConnectionIntentInteractionBody.checkingConnection") : T("features.connections.ConnectionIntentInteractionBody.useConnectionAndContinue")}
        </Button>
      </div>
    : selectedReady ? <div className="space-y-3">
        <p className={cn("text-sm", ANALYTICS_MASK_CLASS)}>{T("features.connections.ConnectionIntentInteractionBody.nameIsReady", { name: repair.connection.name })}</p>
        <Button disabled={completeMutation.isPending} onClick={() => completeMutation.mutate(repair.connection.id)}>
          {completeMutation.isPending ? T("features.connections.ConnectionIntentInteractionBody.continuing") : T("features.connections.ConnectionIntentInteractionBody.continueTask")}
        </Button>
      </div>
    : repair ? repair.canReconnect ? repair.connection.routing ? <AiProviderSetup
        companyId={interaction.companyId}
        agentId={interaction.payload.requestingAgentId}
        reconnect={repair.connection}
        onComplete={(binding) => selectAiAccountMutation.mutate({ connectionId: binding.connectionId, grantId: binding.grantId, method: binding.method ?? "api_key", generation })}
        onCancel={() => { closeSetup(); returnFocusToCard(); }}
      /> : <AiConnectionCredentialStep
        companyId={interaction.companyId}
        provider={repair.connection.provider}
        initialMethod={repair.connection.method}
        fixedMethod={false}
        connectionId={repair.connection.id}
        name={repair.connection.name}
        nameForMethod={(method) => defaultAiConnectionName(addresseeName ?? addresseeLabel, repair.connection.provider, method)}
        hideName
        ownership={repair.connection.ownership}
        agentIds={[interaction.payload.requestingAgentId]}
        allAgents={false}
        onComplete={(result) => selectAiAccountMutation.mutate({ ...result, generation })}
        onCancel={() => { closeSetup(); returnFocusToCard(); }}
      /> : <p role="status" className={cn("text-sm text-muted-foreground", ANALYTICS_MASK_CLASS)}>
        {repair.connection.ownership === "personal" ? T("features.connections.ConnectionIntentInteractionBody.valueMustReconnectName", { value: repair.connection.ownerName ?? T("features.connections.ConnectionIntentInteractionBody.theAccountOwner"), name: repair.connection.name }) : T("features.connections.ConnectionIntentInteractionBody.theAccountOwnerMust", { name: repair.connection.name })}
        {" "}{T("features.connections.ConnectionIntentInteractionBody.youCanContinueHere")}
      </p>
    : aiConnection && aiConnection.mode !== "responsible_user"
      ? <p role="status" className="text-sm text-muted-foreground">{T("features.connections.ConnectionIntentInteractionBody.theSelectedAccountIs")}</p>
      : aiConnection ? <AiConnectionCredentialStep
          companyId={interaction.companyId}
          provider={aiConnection.provider}
          name={defaultAiConnectionName(addresseeName ?? addresseeLabel, aiConnection.provider, "subscription")}
          hideName
          nameForMethod={(method) => defaultAiConnectionName(addresseeName ?? addresseeLabel, aiConnection.provider, method)}
          ownership="personal"
          agentIds={[interaction.payload.requestingAgentId]}
          allAgents={false}
          onComplete={(result) => selectAiAccountMutation.mutate({ ...result, generation })}
          onCancel={() => { closeSetup(); returnFocusToCard(); }}
        /> : setupContent;

  const headline = readyForAdoption ? T("features.connections.ConnectionIntentInteractionBody.useYourAiprovidernameAccount", { aiProviderName }) : needsOwnAiConnection ? T("features.connections.ConnectionIntentInteractionBody.connectYourAiprovidernameAccount", { aiProviderName }) : isAi ? T("features.connections.ConnectionIntentInteractionBody.aiprovidernameAuthenticationRequired", { aiProviderName }) : `${interaction.payload.requestingAgentName} needs ${interaction.payload.serviceName}`;
  const description = readyForAdoption
    ? T("features.connections.ConnectionIntentInteractionBody.yourAccountIsConnected", { requestingAgentName: interaction.payload.requestingAgentName })
    : needsOwnAiConnection
    ? T("features.connections.ConnectionIntentInteractionBody.requestingagentnameNeedsYourOwn", { requestingAgentName: interaction.payload.requestingAgentName })
    : interaction.payload.purpose === "ai"
    ? T("features.connections.ConnectionIntentInteractionBody.thisTaskCanT")
    : isChatHandoff ? T("features.connections.ConnectionIntentInteractionBody.completeTheHumanSign")
    : isEmail ? T("features.connections.ConnectionIntentInteractionBody.connectAgentmailToCreate")
    : T("features.connections.ConnectionIntentInteractionBody.newConnectionsDefaultTo");
  // Paper "Connect a service": a plain connect names the service and its state
  // in the panel; AI, email and chat setups keep their own headline there.
  const plainConnect = !isAi && !isEmail && !isChatHandoff;
  const retryMessage = T("features.connections.ConnectionIntentInteractionBody.authorizationDidnTFinish");

  return (
    <div
      id={focusTargetId}
      ref={focusTargetRef}
      tabIndex={-1}
      data-testid="connection-intent-focus-target"
    >
      <div data-testid="connection-intent-actions">
        {compact ? <div className="space-y-3">
          <p className="text-sm text-muted-foreground">{description}</p>
          <NeedsYouPanel>
            {artifactRow}
            <NeedsYouPanelRow icon={serviceLogo} title={plainConnect ? interaction.payload.serviceName : headline}
              meta={plainConnect ? authorizing ? T("features.connections.ConnectionIntentInteractionBody.authorizing") : T("features.connections.ConnectionIntentInteractionBody.notConnected") : undefined} />
            {needsRetry ? <NeedsYouPanelNote>{retryMessage}</NeedsYouPanelNote>
              : plainConnect ? <NeedsYouPanelNote>{T("features.connections.ConnectionIntentInteractionBody.requestedByRequestingagentname", { requestingAgentName: interaction.payload.requestingAgentName })}</NeedsYouPanelNote> : null}
          </NeedsYouPanel>
        </div> : <div className="flex items-start gap-3">
          <AppLogo
            name={interaction.payload.serviceName}
            logoUrl={interaction.payload.serviceLogoUrl}
            darkLogoUrl={interaction.payload.serviceDarkLogoUrl}
            size={40}
          />
          <div>
            <p className="font-medium text-foreground">
              {headline}
            </p>
            <p className="mt-1 text-sm text-muted-foreground">
              {description}
            </p>
          </div>
        </div>}

        {needsRetry && !compact ? (
          <p className="mt-4 flex items-center gap-2 text-sm text-destructive">
            <RotateCcw className="h-4 w-4" />
            {retryMessage}
          </p>
        ) : null}

        {isChatHandoff ? <div className="mt-4 flex items-center justify-between gap-2">
          <Button type="button" variant="ghost" disabled={declineMutation.isPending} onClick={() => declineMutation.mutate()}>{T("features.connections.ConnectionIntentInteractionBody.notNow")}</Button>
          {setupQuery.data?.chatSetup ? <Button asChild><a href={setupQuery.data.chatSetup.path} target="_blank" rel="noopener noreferrer">{T("features.connections.ConnectionIntentInteractionBody.continueAuthentication")}</a></Button> : setupContent}
        </div> : isEmail ? setupUnavailable ? <>
          {setupContent}
          <Button type="button" variant="ghost" disabled={declineMutation.isPending} onClick={() => declineMutation.mutate()}>{T("features.connections.ConnectionIntentInteractionBody.notNow")}</Button>
        </> : <AgentMailIntentSetup
          companyId={interaction.companyId}
          agentId={interaction.payload.requestingAgentId}
          requestId={interaction.id}
          savedCredentialId={setupQuery.data?.emailSetup?.credentialConnectionId}
          readyConnectionId={setupQuery.data?.emailSetup?.readyConnectionId}
          onComplete={async connectionId => { await completeMutation.mutateAsync(connectionId); }}
          onDecline={() => declineMutation.mutate()}
          declining={declineMutation.isPending}
        /> : <DecisionCardFooter leading={footerSlot} className="mt-4">
          <div className={footerSlot ? "flex flex-wrap items-center justify-end gap-2" : "mt-4 flex flex-wrap justify-end gap-2"}>
            {!isAi && <Button
              type="button"
              variant="ghost"
              disabled={declineMutation.isPending || completeMutation.isPending || authorizing}
              onClick={() => declineMutation.mutate()}
            >
              {T("features.connections.ConnectionIntentInteractionBody.notNow")}
            </Button>}
            {isAi ? <Button type="button" disabled={completeMutation.isPending || adoptMutation.isPending || selectAiAccountMutation.isPending} onClick={() => open ? closeSetup() : setOpen(true)}>
              <Plug className="h-4 w-4" />{open ? T("features.connections.ConnectionIntentInteractionBody.closeSetup") : readyForAdoption ? T("features.connections.ConnectionIntentInteractionBody.continueSetup") : needsOwnAiConnection ? T("features.connections.ConnectionIntentInteractionBody.connectAiprovidername", { aiProviderName }) : T("features.connections.ConnectionIntentInteractionBody.fixConnection")}
            </Button> : <Dialog open={open} onOpenChange={setOpen}>
              <DialogTrigger asChild>
                <Button type="button">
                  {authorizing ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : compact ? null : (
                    <Plug className="h-4 w-4" />
                  )}
                  {authorizing
                    ? T("features.connections.ConnectionIntentInteractionBody.continueSetup")
                    : needsRetry
                      ? T("features.connections.ConnectionIntentInteractionBody.tryAgain")
                      : compact ? T("features.connections.ConnectionIntentInteractionBody.connectServicename", { serviceName: interaction.payload.serviceName })
                      : setupQuery.data?.existingConnections.length ? T("features.connections.ConnectionIntentInteractionBody.connectUseExisting") : T("features.connections.ConnectionIntentInteractionBody.connect")}
                </Button>
              </DialogTrigger>
              <DialogContent
                className={cn("max-h-(--sz-85vh) overflow-y-auto sm:max-w-3xl", ANALYTICS_MASK_CLASS)}
                showCloseButton={false}
                onCloseAutoFocus={(event) => {
                  event.preventDefault();
                  focusTargetRef.current?.focus();
                }}
              >
                <DialogHeader className="sr-only">
                  <DialogTitle>
                    {T("features.connections.ConnectionIntentInteractionBody.connectServicename", { serviceName: interaction.payload.serviceName })}
                  </DialogTitle>
                  <DialogDescription>
                    {T("features.connections.ConnectionIntentInteractionBody.completeConnectionSetupWithout")}
                  </DialogDescription>
                </DialogHeader>
                {setupContent}
              </DialogContent>
            </Dialog>}
          </div>
        </DecisionCardFooter>}
        {isEmail ? <DecisionCardFooter leading={footerSlot} className="mt-4" /> : null}
        {isAi && open ? <div className="mt-4 border-t border-border pt-4" data-testid="ai-connection-inline-repair">{inlineContent}</div> : null}

        {(!isEmail && completeMutation.error) ||
        (selectAiAccountMutation.error && selectAiAccountMutation.variables?.generation === generation) ||
        adoptMutation.error ||
        declineMutation.error ||
        phaseMutation.error ? (
          <p className="mt-3 text-sm text-destructive" role="alert">
            {describeError(
              completeMutation.error ??
                selectAiAccountMutation.error ??
                adoptMutation.error ??
                declineMutation.error ??
                phaseMutation.error,
            ).body}
          </p>
        ) : null}
        {selectAiAccountMutation.error && selectAiAccountMutation.variables?.generation === generation && (
          <Button className="mt-3" onClick={() => selectAiAccountMutation.mutate(selectAiAccountMutation.variables!)}>
            {T("features.connections.ConnectionIntentInteractionBody.retryUsingThisConnection")}
          </Button>
        )}
      </div>
    </div>
  );
}
