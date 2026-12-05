import { SpekoProviderSetup } from "@/components/voice/SpekoProviderSetup";
import { NativeVoiceConversation } from "@/components/voice/NativeVoiceConversation";
import { buildSlackAppManifest, defaultSlackAppConfiguration } from "@paperclipai/shared";
import { SlackAppDetails, SlackSetupAdvanced } from "./SlackAppDetails";
import { SlackSetup } from "./slack/SlackSetup";
import { isProvisionedSlackSetup, slackSetupState } from "./slack/setup-state";
import { slackConversationUrl } from "./slack/conversation-url";
import { useAccountIdentity } from "@/api/companies-query";
import { defaultSlackAppName } from "./slack-app-name";
import { GitHubChatSetup } from "./GitHubChatSetup";
import { GitHubAgentTrustWarning } from "@/components/GitHubAgentTrustWarning";
import { SetupWizardFooter } from "@/components/SetupWizard";
import { ChatSetupNavigation } from "@/components/chat/ChatSetupNavigation";
import { SlackIdentityStep } from "./SlackIdentityStep";
import { PhotonConnectStep } from "./PhotonConnectStep";
import { EmailEndpointSetup } from "./EmailEndpointSetup";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type Dispatch,
  type SetStateAction,
} from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useQueryView } from "@/components/QueryView";
import { AlertTriangle, CheckCircle2, Copy, CircleHelp, ExternalLink, Eye, EyeOff, Hammer, Loader2, X } from "lucide-react";
import { AgentAvatar } from "@/components/AgentAvatar";
import { AgentCharacter } from "@/components/AgentCharacter";
import { AgentSelect } from "@/components/AgentMultiSelect";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogTrigger, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { Tooltip, TooltipTrigger, TooltipContent } from "@/components/ui/tooltip";
import { Textarea } from "@/components/ui/textarea";
import { useBreadcrumbs } from "@/context/BreadcrumbContext";
import { useCompany } from "@/context/CompanyContext";
import { useToast } from "@/context/ToastContext";
import { agentsApi } from "@/api/agents";
import { instanceSettingsApi } from "@/api/instanceSettings";
import {
  chatEndpointsApi,
  type ChatEndpoint,
  type ChatProvider,
  type ChatEndpointSetupAction,
} from "@/api/chatEndpoints";
import { useNavigate, useSearchParams } from "@/lib/router";
import { queryKeys } from "@/lib/queryKeys";
import { copyTextToClipboard } from "@/lib/clipboard";
import { useCopyAction } from "@/lib/use-copy-action";
import { isAgentStatusInvokable, slackAppConfigurationSchema, type SlackAppConfiguration } from "@paperclipai/shared";
import { sanitizedSetupErrorMessage } from "./chat-setup-error";
import {
  createGitHubPrivateKeyReadGuard,
  readGitHubPrivateKeyFile,
} from "./github-private-key-file";
import { describeError } from "@/api/errors";
import { ANALYTICS_MASK_CLASS } from "@/lib/analytics/privacy";
import { cn } from "@/lib/utils";
import { t as T } from "@/i18n";

const providerNames: Record<ChatProvider, string> = {
  speko: "Speko",
  agentmail: "AgentMail",
  slack: "Slack",
  github: "GitHub",
  discord: "Discord",
  get "microsoft-teams"() { return T("pages.apps.chat.ChatEndpointSetup.microsoftTeams"); },
  telegram: "Telegram",
  "imessage-photon": "iMessage Photon",
};

const knownProviders = new Set(Object.keys(providerNames));

function isProvider(value: string | null): value is ChatProvider {
  return value !== null && knownProviders.has(value);
}

function publicOrigin(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    return new URL(value).origin;
  } catch {
    return null;
  }
}

export function isChatEndpointRepairing(
  endpoint: Pick<
    ChatEndpoint,
    "provider" | "status" | "providerAccountId" | "botExternalId"
  > | null,
  resumeEndpointId: string | null,
  reconnectRequested: boolean,
): boolean {
  if (!resumeEndpointId || !endpoint) return false;
  const recoveringStatus =
    endpoint.status === "attention" || endpoint.status === "revoked";
  // A secret-only GitHub draft affected by setup trouble has no App identity
  // or reusable App credentials. It must remain first-time setup, where App ID
  // and private key are required, rather than offering a misleading reconnect.
  if (
    endpoint.provider === "github" &&
    recoveringStatus &&
    !endpoint.providerAccountId &&
    !endpoint.botExternalId
  ) {
    return false;
  }
  return (
    recoveringStatus ||
    (reconnectRequested &&
      (endpoint.status === "active" || endpoint.status === "paused"))
  );
}

export function ChatConnectionPurpose({ provider, onChat, onTools, onClose, slackLabels }: {
  provider: ChatProvider;
  onChat: () => void;
  onTools: () => void;
  onClose?: () => void;
  slackLabels?: string[];
}) {
  const { setBreadcrumbs } = useBreadcrumbs();
  useEffect(() => {
    setBreadcrumbs([{ label: "Plugins", href: "/apps" }, { label: T("pages.apps.chat.ChatEndpointSetup.chooseConnection") }]);
    return () => setBreadcrumbs([]);
  }, [setBreadcrumbs]);
  return (
      <div className="max-w-2xl space-y-6">
        <ChatSetupNavigation labels={provider === "slack" ? slackLabels ?? [T("pages.apps.chat.ChatEndpointSetup.chooseAgent"), T("pages.apps.chat.ChatEndpointSetup.connect")] : undefined} step={0} availableStep={0} onSelect={onChat} />
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h1 className="text-xl font-bold">{T("pages.apps.chat.ChatEndpointSetup.chooseHowToConnect")}</h1>
            <p className="mt-1 text-sm text-muted-foreground">
              {T("pages.apps.chat.ChatEndpointSetup.whatShouldThis")} {providerNames[provider]} {T("pages.apps.chat.ChatEndpointSetup.connectionDo")}
            </p>
          </div>
          {onClose ? (
            <Button type="button" variant="ghost" size="icon" className="-mt-1 -mr-2 shrink-0 text-muted-foreground" aria-label={T("pages.apps.chat.ChatEndpointSetup.close")} title={T("pages.apps.chat.ChatEndpointSetup.close")} onClick={onClose}>
              <X aria-hidden />
            </Button>
          ) : null}
        </div>
        <div className="grid gap-3">
          <button
            type="button"
            className="flex items-center gap-4 rounded-xl border border-border p-4 text-left hover:bg-accent/40"
            onClick={onChat}
          >
            <AgentAvatar size={48} />
            <span>
              <span className="block text-sm font-semibold">
                {T("pages.apps.chat.ChatEndpointSetup.chatWithAnAgent")}
              </span>
              <span className="mt-1 block text-sm text-muted-foreground">
                {T("pages.apps.chat.ChatEndpointSetup.peopleIn")} {providerNames[provider]} {T("pages.apps.chat.ChatEndpointSetup.canStartAndContinue", { product: "Paperclip" })}
              </span>
            </span>
          </button>
          <button
            type="button"
            className="flex items-center gap-4 rounded-xl border border-border p-4 text-left hover:bg-accent/40"
            onClick={onTools}
          >
            <span className="flex size-12 shrink-0 items-center justify-center text-muted-foreground" aria-hidden="true">
              <Hammer className="size-8" />
            </span>
            <span>
              <span className="block text-sm font-semibold">
                {T("pages.apps.chat.ChatEndpointSetup.useThisConnectionAs")}
              </span>
              <span className="mt-1 block text-sm text-muted-foreground">
                {T("pages.apps.chat.ChatEndpointSetup.letAgentsUse")} {providerNames[provider]} {T("pages.apps.chat.ChatEndpointSetup.actionsAndDataWhile")}
              </span>
            </span>
          </button>
        </div>
      </div>
  );
}

export function ChatEndpointSetup() {
  const [params] = useSearchParams();
  if (params.get("provider") === "github") return <GitHubChatSetup />;
  return params.get("provider") === "agentmail" ? <EmailEndpointSetup /> : <ChatSdkEndpointSetup />;
}

function ChatSdkEndpointSetup() {
  const { userId, settled: identitySettled } = useAccountIdentity();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { selectedCompanyId } = useCompany();
  const { setBreadcrumbs } = useBreadcrumbs();
  const { pushToast } = useToast();
  const provider = isProvider(params.get("provider"))
    ? (params.get("provider") as ChatProvider)
    : null;
  const toolHref = params.get("toolHref") || "/apps";
  const preselectedAgent = params.get("agentId") ?? "";
  const resumeEndpointId = params.get("resume") ?? "";
  const reconnectRequested = params.get("reconnect") === "1";
  const [purpose, setPurpose] = useState<"choice" | "chat">(
    params.get("purpose") === "chat" ? "chat" : "choice",
  );
  const [agentId, setAgentId] = useState(preselectedAgent);
  const [slackCredentialsReady, setSlackCredentialsReady] = useState(params.get("stage") === "credentials");
  const [viewedStep, setViewedStep] = useState<number | null>(null);
  const [slackIdentityReady, setSlackIdentityReady] = useState(false);
  const [automaticBusy, setAutomaticBusy] = useState(false);
  const [managedAutoStart, setManagedAutoStart] = useState(Boolean(resumeEndpointId));
  const [slackDraft, setSlackDraft] = useState<{ agentId: string; app: SlackAppConfiguration } | null>(null);
  const [endpoint, setEndpoint] = useState<ChatEndpoint | null>(null);
  const [credentials, setCredentials] = useState<Record<string, string>>({});
  const [generatedWebhookSecret, setGeneratedWebhookSecret] = useState("");
  const [setupError, setSetupError] = useState<string | null>(null);

  useEffect(() => {
    setBreadcrumbs([
      { label: "Plugins", href: "/apps" },
      { label: T("pages.apps.chat.ChatEndpointSetup.connectChat") },
    ]);
    return () => setBreadcrumbs([]);
  }, [setBreadcrumbs]);

  const agentsQuery = useQuery({
    queryKey: ["chat-endpoint-setup-agents", selectedCompanyId],
    queryFn: () => agentsApi.list(selectedCompanyId!),
    enabled: Boolean(selectedCompanyId),
  });
  const resumeQuery = useQuery({
    queryKey: ["chat-endpoint-setup-resume", resumeEndpointId],
    queryFn: () => chatEndpointsApi.get(resumeEndpointId),
    enabled: Boolean(resumeEndpointId),
    refetchInterval: query => ["creating", "install", "credentials_saved"].includes(query.state.data?.setup?.slackRegistration?.status ?? "") ? 1_500 : false,
  });
  useEffect(() => {
    if (!resumeQuery.data) return;
    setEndpoint(current => {
      if (isProvisionedSlackSetup(current?.setup?.slackSetupMethod) && !current?.providerAccountId && resumeQuery.data.providerAccountId) setViewedStep(null);
      return resumeQuery.data;
    });
    setAgentId(resumeQuery.data.assignedAgentId);
    setPurpose("chat");
  }, [resumeQuery.data]);
  const githubVerificationQuery = useQuery({
    queryKey: ["chat-endpoint-github-webhook-verification", endpoint?.id],
    queryFn: () => chatEndpointsApi.get(endpoint!.id),
    enabled: Boolean(
      provider === "github" &&
      endpoint?.id &&
      endpoint.setup?.step === "provider_setup" &&
      endpoint.setup?.webhookSecretConfigured &&
      !endpoint.setup.webhookVerifiedAt,
    ),
    refetchInterval: 1_500,
  });
  useEffect(() => {
    if (
      !githubVerificationQuery.data ||
      provider !== "github" ||
      !endpoint ||
      endpoint.id !== githubVerificationQuery.data.id ||
      endpoint.setup?.step !== "provider_setup" ||
      !endpoint.setup?.webhookSecretConfigured ||
      endpoint.setup.webhookVerifiedAt
    )
      return;
    setEndpoint(githubVerificationQuery.data);
  }, [endpoint, githubVerificationQuery.data, provider]);
  const experimentalSettingsQuery = useQuery({
    queryKey: queryKeys.instance.experimentalSettings,
    queryFn: () => instanceSettingsApi.getExperimental(),
    enabled: endpoint?.setup?.step === "test",
  });
  const experimentalSettingsView = useQueryView(experimentalSettingsQuery);
  const activeAgents = useMemo(
    () =>
      (agentsQuery.data ?? []).filter((agent) =>
        isAgentStatusInvokable(agent.status),
      ),
    [agentsQuery.data],
  );
  const selectedAgent = agentsQuery.data?.find(agent => agent.id === agentId);
  const slackDetails = slackDraft?.agentId === agentId ? slackDraft.app
    : endpoint?.setup?.slackApp ?? defaultSlackAppConfiguration(selectedAgent?.name ?? endpoint?.assignedAgentName ?? "");
  const slackDetailsValidation = slackAppConfigurationSchema.safeParse(slackDetails);
  const slackDetailsEditable = !automaticBusy && (!endpoint || endpoint.status === "draft" && !endpoint.botExternalId
    && (!endpoint.setup?.slackRegistration || endpoint.setup.slackRegistration.status === "failed"));
  const syncEndpointSnapshot = (
    next: ChatEndpoint,
    onlyIfStillVisible = false,
  ) => {
    if (next.setup?.slackSetupMethod === "managed" && endpoint && endpoint.setup?.slackSetupMethod !== "managed") setManagedAutoStart(true);
    if (isProvisionedSlackSetup(next.setup?.slackSetupMethod) && next.setup?.slackRegistration?.status === "configured"
      && endpoint?.setup?.slackRegistration?.status !== "configured") setViewedStep(null);
    setEndpoint((visible) =>
      onlyIfStillVisible && visible?.id !== next.id ? visible : next,
    );
    queryClient.setQueryData(["chat-endpoint-setup-resume", next.id], next);
    queryClient.setQueryData(queryKeys.chatEndpoints.detail(next.id), next);
    if (next.provider === "github") {
      queryClient.setQueryData(
        ["chat-endpoint-github-webhook-verification", next.id],
        next,
      );
    }
  };
  const slackChoices = useQuery({
    queryKey: ["slack-setup-options", selectedCompanyId],
    queryFn: () => chatEndpointsApi.slackSetupOptions(selectedCompanyId!),
    enabled: provider === "slack" && Boolean(selectedCompanyId),
    });
  const slackChoicesView = useQueryView(slackChoices);
  const createEndpoint = useMutation({
    mutationFn: ({ ownApp = false }: { ownApp?: boolean; exit?: boolean }) => {
      if (provider === "slack" && !slackChoices.data) throw new Error(T("pages.apps.chat.ChatEndpointSetup.slackSetupIsStill"));
      return chatEndpointsApi.create(selectedCompanyId!, {
        provider: provider!,
        assignedAgentId: agentId,
        ...(provider === "slack" ? { slackSetupMethod: ownApp ? "automatic" : slackChoices.data!.defaultMethod, slackApp: slackDetailsValidation.success ? slackDetailsValidation.data : slackDetails } : {}),
      });
    },
    onSuccess: (next, { exit }) => {
      setManagedAutoStart(!exit);
      setViewedStep(exit ? 0 : null);
      syncEndpointSnapshot(next);
      if (next.provider === "imessage-photon" || next.provider === "slack" || next.provider === "speko") {
        const resumed = new URLSearchParams(params);
        resumed.set("resume", next.id);
        setParams(resumed, { replace: true });
      }
      if (exit) navigate("/apps");
    },
    onError: (error) =>
      pushToast({
        title: T("pages.apps.chat.ChatEndpointSetup.couldnTStartSetup"),
        body: describeError(error).body,
        tone: "error",
      }),
  });
  const saveSlackDetails = useMutation({
    scope: { id: `slack-app-details:${endpoint?.id}` },
    mutationFn: (details: SlackAppConfiguration) => chatEndpointsApi.update(endpoint!.id, { slackApp: details }),
    onSuccess: next => syncEndpointSnapshot(next),
  });
  const persistSlackDetails = async () => {
    if (endpoint && slackDetailsEditable && slackDetailsValidation.success
      && JSON.stringify(slackDetailsValidation.data) !== JSON.stringify(endpoint.setup?.slackApp))
      await saveSlackDetails.mutateAsync(slackDetailsValidation.data);
  };
  const continueFromAgent = async (exit: boolean) => {
    if (exit && provider !== "slack") { navigate("/apps"); return; }
    if (!endpoint) {
      if (!agentId) { if (exit) navigate("/apps"); return; }
      createEndpoint.mutate({ exit });
      return;
    }
    try { if (provider === "slack") await persistSlackDetails(); }
    catch { return; }
    if (exit) navigate("/apps"); else { setManagedAutoStart(true); setViewedStep(null); }
  };
  const useOwnSlackApp = useMutation({
    mutationFn: async () => {
      if (!endpoint) return createEndpoint.mutateAsync({ ownApp: true });
      await persistSlackDetails();
      return chatEndpointsApi.update(endpoint.id, { slackSetupMethod: "automatic" });
    },
    onSuccess: next => { setManagedAutoStart(false); syncEndpointSnapshot(next); setViewedStep(1); },
    onError: () => pushToast({ title: T("pages.apps.chat.ChatEndpointSetup.couldnTSwitchSlack"), body: T("pages.apps.chat.ChatEndpointSetup.tryAgain"), tone: "error" }),
  });
  const setupAction = useMutation({
    mutationFn: async ({
      action,
      values,
    }: {
      action: ChatEndpointSetupAction;
      values?: Record<string, string>;
    }) => {
      const endpointId = endpoint!.id;
      try {
        return await chatEndpointsApi.setup(endpointId, provider === "imessage-photon" ? {
      action,
      ...(values?.projectSecret ? { credentials: { projectSecret: values.projectSecret } } : {}),
      ...(values?.projectId && values.allocation === "shared" ? { photon: { allocation: "shared" as const, projectId: values.projectId } } : values?.projectId && values?.lineId ? { photon: { allocation: "dedicated" as const, projectId: values.projectId, lineId: values.lineId } } : {}),
        } : { action, credentials: values });
      } catch (error) {
        // Another open tab may have completed verification, or the successful
        // response may have been lost. Read the canonical state before retrying.
        if (action === "verify") {
          const current = await chatEndpointsApi.get(endpointId).catch(() => null);
          if (current?.setup?.step === "test" || current?.setup?.step === "complete") return current;
        }
        throw error;
      }
    },
    onMutate: () => setSetupError(null),
    onSuccess: (next) => {
      setSetupError(null);
      setViewedStep(null);
      syncEndpointSnapshot(next);
      setCredentials({});
      if (next.setup?.step !== "test" && next.setup?.step !== "complete") setSlackIdentityReady(false);
    },
    onError: (error, variables) =>
      setSetupError(sanitizedSetupErrorMessage(error, variables.values)),
  });
  const generateSetupSecret = useMutation({
    mutationFn: () => chatEndpointsApi.generateSetupSecret(endpoint!.id),
    onMutate: async () => {
      const endpointId = endpoint!.id;
      await Promise.all([
        queryClient.cancelQueries({
          queryKey: ["chat-endpoint-github-webhook-verification", endpointId],
          exact: true,
        }),
        queryClient.cancelQueries({
          queryKey: ["chat-endpoint-setup-resume", endpointId],
          exact: true,
        }),
        queryClient.cancelQueries({
          queryKey: queryKeys.chatEndpoints.detail(endpointId),
          exact: true,
        }),
      ]);
      return { endpointId };
    },
    onSuccess: async ({ webhookSecret }, _variables, context) => {
      const endpointId = context.endpointId;
      const markRotated = (current: ChatEndpoint) => ({
        ...current,
        setup: {
          ...current.setup,
          step: "provider_setup" as const,
          webhookSecretConfigured: true,
          webhookVerifiedAt: null,
        },
      });

      queryClient.removeQueries({
        queryKey: ["chat-endpoint-github-webhook-verification", endpointId],
        exact: true,
      });
      setGeneratedWebhookSecret(webhookSecret);
      setEndpoint((current) =>
        current && current.id === endpointId ? markRotated(current) : current,
      );
      queryClient.setQueryData<ChatEndpoint>(
        ["chat-endpoint-setup-resume", endpointId],
        (current) => (current ? markRotated(current) : current),
      );
      queryClient.setQueryData<ChatEndpoint>(
        queryKeys.chatEndpoints.detail(endpointId),
        (current) => (current ? markRotated(current) : current),
      );

      try {
        const current = await chatEndpointsApi.get(endpointId);
        syncEndpointSnapshot(current, true);
      } catch {
        // Keep the one-time secret copyable. Verification polling will retry the
        // canonical endpoint read without restoring a pre-rotation snapshot.
      }
    },
    onError: (error) =>
      pushToast({
        title: T("pages.apps.chat.ChatEndpointSetup.couldnTGenerateWebhook"),
        body: describeError(error).body,
        tone: "error",
      }),
  });
  const finishSpekoWithoutTest = useMutation({
    mutationFn: () => chatEndpointsApi.finishSlackSetup(endpoint!.id),
    onSuccess: (next) => {
      syncEndpointSnapshot(next);
      if (next.status === "active") navigate(`/apps/chat/${next.id}/settings`);
    },
    onError: (error) =>
      pushToast({
        title: T("pages.apps.chat.ChatEndpointSetup.couldnTFinishSetup"),
        body: describeError(error).body,
        tone: "error",
      }),
  });
  const testConnection = useMutation({
    mutationFn: () => provider === "slack" ? chatEndpointsApi.finishSlackSetup(endpoint!.id) : chatEndpointsApi.test(endpoint!.id),
    onSuccess: (next) => {
      syncEndpointSnapshot(next);
      if (next.status === "active") navigate(`/apps/chat/${next.id}/settings`);
    },
    onError: (error) =>
      pushToast({
        title: provider === "slack" ? T("pages.apps.chat.ChatEndpointSetup.couldnTFinishSetup") : T("pages.apps.chat.ChatEndpointSetup.testNotComplete"),
        body: describeError(error).body,
        tone: "error",
      }),
  });
  const finishSetup = () => {
    if (provider === "slack" && endpoint?.setup?.step === "complete") {
      navigate(`/apps/chat/${endpoint.id}/settings`);
      return;
    }
    testConnection.mutate();
  };

  const repairing = isChatEndpointRepairing(
    endpoint,
    resumeEndpointId,
    reconnectRequested,
  );
  const isSlack = provider === "slack";
  const slackNavigation = slackSetupState({ endpoint, repairing, credentialsReady: slackCredentialsReady, identityReady: slackIdentityReady, defaultMethod: slackChoices.data?.defaultMethod });
  const automaticSlack = isSlack && slackNavigation.provisioned;
  const automaticSlackComplete = automaticSlack && slackNavigation.complete;
  const tryStep = isSlack ? slackNavigation.finalStage : 2;
  const availableStep = isSlack ? slackNavigation.availableStage : !endpoint ? 0
    : !repairing && (endpoint.setup?.step === "test" || endpoint.setup?.step === "complete") ? tryStep : 1;
  const step = Math.min(viewedStep ?? availableStep, availableStep);
  const agentStepBusy = automaticBusy || createEndpoint.isPending || saveSlackDetails.isPending || useOwnSlackApp.isPending;
  const slackVerificationQuery = useQuery({
    queryKey: ["chat-endpoint-slack-webhook-verification", endpoint?.id],
    queryFn: () => chatEndpointsApi.get(endpoint!.id),
    enabled: Boolean(isSlack && step === 3 && endpoint?.setup?.step === "provider_setup" &&
      !endpoint.setup.webhookVerifiedAt && !setupAction.isPending),
    refetchInterval: 1_500,
  });
  const slackVerificationView = useQueryView(slackVerificationQuery);
  useEffect(() => {
    const next = slackVerificationQuery.data;
    if (!next || !endpoint || next.id !== endpoint.id || setupAction.isPending ||
      endpoint.setup?.step !== "provider_setup" || endpoint.setup.webhookVerifiedAt ||
      !next.setup?.webhookVerifiedAt) return;
    setEndpoint(next);
  }, [slackVerificationQuery.data, endpoint, setupAction.isPending]);
  const autoVerificationAttempt = useRef<string | null>(null);
  useEffect(() => {
    if (!isSlack || step !== 3 || endpoint?.setup?.step !== "provider_setup" ||
      !endpoint.setup.webhookVerifiedAt || setupAction.isPending) return;
    const attempt = `${endpoint.id}:${endpoint.setup.webhookVerifiedAt}`;
    if (autoVerificationAttempt.current === attempt) return;
    autoVerificationAttempt.current = attempt;
    setupAction.mutate({ action: "verify" });
  }, [isSlack, step, endpoint, setupAction]);

  if (!provider)
    return (
      <p className="text-sm text-destructive">
        {T("pages.apps.chat.ChatEndpointSetup.thisChatProviderIs")}
      </p>
    );
  if (!selectedCompanyId)
    return (
      <p className="text-sm text-muted-foreground">
        {T("pages.apps.chat.ChatEndpointSetup.selectAnOrganizationTo")}
      </p>
    );

  if (purpose === "choice" && provider !== "speko") {
    return <ChatConnectionPurpose provider={provider} slackLabels={slackNavigation.labels} onChat={() => setPurpose("chat")} onTools={() => navigate(toolHref)} onClose={() => navigate("/apps")} />;
  }

  return (
    <div className={automaticSlackComplete && step === tryStep ? "mx-auto w-full max-w-2xl space-y-6" : "max-w-2xl space-y-6"}>
      <ChatSetupNavigation
        labels={isSlack ? slackNavigation.labels : undefined}
        step={isSlack ? slackNavigation.toVisible(step) : step}
        availableStep={isSlack ? slackNavigation.toVisible(availableStep) : availableStep}
        disabled={agentStepBusy || setupAction.isPending || generateSetupSecret.isPending || testConnection.isPending}
        onSelect={value => setViewedStep(isSlack ? slackNavigation.toStage(value) : value)}
      />
      <div className="min-w-0 space-y-6">
        {step === 0 ? (
          <>
            <div>
              <h1 className="text-xl font-bold">
                {T("pages.apps.chat.ChatEndpointSetup.whichAgentDoYou")}
              </h1>
              <p className="mt-1 text-sm text-muted-foreground">
                {T("pages.apps.chat.ChatEndpointSetup.thisAgentIsPermanent")}
              </p>
            </div>
            {endpoint ? (
              <Input aria-label={T("pages.apps.chat.ChatEndpointSetup.assignedAgent")} value={endpoint.assignedAgentName ?? selectedAgent?.name ?? agentId} readOnly />
            ) : <AgentSelect
              agents={activeAgents}
              value={agentId}
              onChange={setAgentId}
              placeholder={T("pages.apps.chat.ChatEndpointSetup.chooseAnActiveAgent")}
              emptyMessage={T("pages.apps.chat.ChatEndpointSetup.noActiveAgentsAre")}
            />}
            {isSlack && (selectedAgent || endpoint) && <SlackSetupAdvanced>
              <SlackAppDetails value={slackDetails} readOnly={!slackDetailsEditable || agentStepBusy}
                onChange={app => setSlackDraft({ agentId, app })}
                onBlur={() => void persistSlackDetails().catch(() => {})} />
              {saveSlackDetails.error && <p role="alert" className="text-sm text-destructive">{T("pages.apps.chat.ChatEndpointSetup.couldnTSaveThe")}</p>}
              {slackChoices.data?.defaultMethod === "managed" && (!endpoint || endpoint.setup?.slackSetupMethod === "managed") && !endpoint?.setup?.slackRegistration && <Button
                variant="link" className="h-auto p-0 text-muted-foreground"
                disabled={agentStepBusy || !slackDetailsValidation.success}
                onClick={() => useOwnSlackApp.mutate()}
              >{T("pages.apps.chat.ChatEndpointSetup.useYourOwnApp")}</Button>}
            </SlackSetupAdvanced>}
            {isSlack && !endpoint && !slackChoices.data && ((slackChoicesView.kind === "error")
              ? <div role="alert" className="text-sm text-destructive">{T("pages.apps.chat.ChatEndpointSetup.couldnTLoadSlack")} <Button variant="link" disabled={slackChoices.isFetching} onClick={() => void slackChoices.refetch()}>{T("pages.apps.chat.ChatEndpointSetup.retry")}</Button></div>
              : <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" />{T("pages.apps.chat.ChatEndpointSetup.loadingSlack")}</p>)}
            {provider === "github" && <GitHubAgentTrustWarning agent={selectedAgent} />}
            <SetupWizardFooter disabled={agentStepBusy || isSlack && !endpoint && Boolean(agentId) && !slackChoices.data} onSaveExit={() => void continueFromAgent(true)}>
              <Button
                disabled={!agentId || agentStepBusy || isSlack && (!slackDetailsValidation.success || !endpoint && !slackChoices.data)}
                onClick={() => void continueFromAgent(false)}
              >
                {createEndpoint.isPending && (
                  <Loader2 className="h-4 w-4 animate-spin" />
                )}
                {T("pages.apps.chat.ChatEndpointSetup.continue")}
              </Button>
            </SetupWizardFooter>
          </>
        ) : null}
        {endpoint && !(automaticSlackComplete && step === tryStep) && (
          <div hidden={step !== 1 && !(isSlack && (step === 2 || step === 3))} className="space-y-6">
            {setupError ? (
              <div
                role="alert"
                className="rounded-lg border border-destructive/30 bg-destructive/10 p-4 text-sm text-destructive"
              >
                <p className="font-medium">{T("pages.apps.chat.ChatEndpointSetup.connectionFailed")}</p>
                <p className="mt-1">{setupError}</p>
              </div>
            ) : null}
            <ProviderConnectStep
              key={`${provider}:${endpoint.id}`}
              provider={provider}
              managedAutoStart={managedAutoStart && step !== 0}
              slackStage={step === 1 ? "app" : step === 3 ? "finish" : "credentials"}
              onSlackCredentialsContinue={() => setViewedStep(3)}
              onSlackVerificationContinue={() => setViewedStep(4)}
              slackVerificationError={slackVerificationView.kind === "error"}
              onSlackAppCreated={() => {
                setSlackCredentialsReady(true);
                setViewedStep(2);
                const resumed = new URLSearchParams(params);
                resumed.set("resume", endpoint.id);
                resumed.set("stage", "credentials");
                setParams(resumed, { replace: true });
              }}
              agentName={selectedAgent?.name ?? endpoint.assignedAgentName}
              endpoint={endpoint}
              onEndpointSaved={syncEndpointSnapshot}
              credentials={credentials}
              setCredentials={setCredentials}
              repairing={repairing}
              pending={setupAction.isPending}
              onAutomaticBusy={setAutomaticBusy}
              generatedWebhookSecret={generatedWebhookSecret}
              generatingSetupSecret={generateSetupSecret.isPending}
              onGenerateSetupSecret={() => generateSetupSecret.mutate()}
              onAction={(action, values) =>
                setupAction.mutate({ action, values })
              }
            />
          </div>
        )}
        {endpoint && isSlack && !automaticSlack && step === 4 && (
          <SlackIdentityStep
            endpointId={endpoint.id}
            command={endpoint.setup?.slackApp?.command ?? endpoint.setup?.command ?? "/paperclip"}
            testStartedAt={endpoint.setup?.testStartedAt}
            onSaveExit={() => navigate("/apps")}
            onConnected={() => {
              setSlackIdentityReady(true);
              setViewedStep(5);
            }}
          />
        )}
        {endpoint && step === tryStep && provider === "speko" && (
          <div className="space-y-5">
            <h1 className="text-xl font-bold">{T("pages.apps.chat.ChatEndpointSetup.testYourSpekoVoice")}</h1>
            <p className="text-sm text-muted-foreground">{T("pages.apps.chat.ChatEndpointSetup.askTheAgentTo", { product: "Paperclip" })}</p>
            <NativeVoiceConversation companyId={endpoint.companyId} endpointId={endpoint.id} agentName={selectedAgent?.name ?? endpoint.assignedAgentName} />
            <SetupWizardFooter onSaveExit={() => navigate("/apps")}>
              <Button variant="outline" disabled={testConnection.isPending || finishSpekoWithoutTest.isPending} onClick={() => finishSpekoWithoutTest.mutate()}>{finishSpekoWithoutTest.isPending ? T("pages.apps.chat.ChatEndpointSetup.finishing") : T("pages.apps.chat.ChatEndpointSetup.skipTestFinish")}</Button>
              <Button disabled={testConnection.isPending || finishSpekoWithoutTest.isPending} onClick={() => testConnection.mutate()}>{T("pages.apps.chat.ChatEndpointSetup.verifyTestConversation")}</Button>
            </SetupWizardFooter>
          </div>
        )}
        {endpoint && step === tryStep && provider !== "speko" && (!automaticSlack || automaticSlackComplete) && (
          automaticSlack ? <div className="flex flex-col items-center gap-6 py-8 text-center">
            <AgentCharacter
              agent={selectedAgent ?? { id: endpoint.assignedAgentId, name: endpoint.assignedAgentName }}
              size={256} state="success" trackingScope="page"
              label={`${selectedAgent?.name ?? endpoint.assignedAgentName} avatar`}
            />
            <div className="flex flex-col items-center gap-3">
              <h1 className="flex items-center gap-2 text-2xl font-bold">
                <CheckCircle2 aria-hidden="true" className="size-6 text-(--status-task-done)" />
                {T("pages.apps.chat.ChatEndpointSetup.success")}
              </h1>
              <p className="flex flex-wrap items-center justify-center gap-2 text-base text-muted-foreground">
                <span>{T("pages.apps.chat.ChatEndpointSetup.youCanNowTalk")} {selectedAgent?.name ?? endpoint.assignedAgentName} {T("pages.apps.chat.ChatEndpointSetup.inSlack")}</span>
                <img src="/brands/apps/slack.svg" alt="" aria-hidden="true" className="size-6" />
              </p>
              <Button asChild variant="link"><a href={slackConversationUrl(endpoint, identitySettled ? userId : null)} target="_blank" rel="noopener noreferrer">{T("pages.apps.chat.ChatEndpointSetup.openSlack")} <ExternalLink className="size-4" /></a></Button>
            </div>
            <Button disabled={testConnection.isPending} onClick={finishSetup}>
              {testConnection.isPending && <Loader2 className="size-4 animate-spin" />}{T("pages.apps.chat.ChatEndpointSetup.done")}
            </Button>
          </div> : <TryStep
            endpointId={endpoint.id}
            provider={provider}
            agentName={selectedAgent?.name ?? endpoint.assignedAgentName}
            botLabel={endpoint.botLabel}
            botUsername={endpoint.botUsername}
            slackAccount={endpoint.setup?.slackAccount}
            photonAllocation={endpoint.photonAllocation}
            providerUrl={endpoint.setup?.slackAccount?.dmChannelId && endpoint.providerAccountId ? `https://app.slack.com/client/${encodeURIComponent(endpoint.providerAccountId)}/${encodeURIComponent(endpoint.setup.slackAccount.dmChannelId)}` : endpoint.setup?.providerUrl}
            guestIsolationState={
              experimentalSettingsQuery.isPending || experimentalSettingsView.kind === "reconnecting"
                ? "loading"
                : experimentalSettingsView.kind === "error"
                  ? "unknown"
                  : experimentalSettingsQuery.data?.enableIsolatedWorkspaces ===
                      true
                    ? "enabled"
                    : "disabled"
            }
            pending={testConnection.isPending}
            onOpenAccess={() => navigate(`/apps/chat/${endpoint.id}/access`)}
            onTest={finishSetup}
            onSaveExit={() => navigate("/apps")}
          />
        )}
        {step !== 0 && !isSlack && provider !== "speko" && <div className="flex justify-start">
          <Button className="text-muted-foreground" variant="ghost" onClick={() => navigate("/apps")}>
            {T("pages.apps.chat.ChatEndpointSetup.saveExit")}
          </Button>
        </div>}
      </div>
    </div>
  );
}

function ProviderConnectStep({
  provider,
  slackStage,
  onSlackCredentialsContinue,
  onSlackVerificationContinue,
  slackVerificationError,
  onSlackAppCreated,
  agentName,
  endpoint,
  credentials,
  setCredentials,
  repairing,
  pending,
  onAutomaticBusy,
  managedAutoStart = false,
  onEndpointSaved,
  generatedWebhookSecret,
  generatingSetupSecret,
  onGenerateSetupSecret,
  onAction,
}: {
  provider: ChatProvider;
  slackStage: "app" | "credentials" | "finish";
  onSlackCredentialsContinue: () => void;
  onSlackVerificationContinue: () => void;
  slackVerificationError: boolean;
  onSlackAppCreated: () => void;
  agentName: string;
  endpoint: ChatEndpoint;
  credentials: Record<string, string>;
  setCredentials: Dispatch<SetStateAction<Record<string, string>>>;
  repairing: boolean;
  pending: boolean;
  managedAutoStart?: boolean;
  onAutomaticBusy: (busy: boolean) => void;
  onEndpointSaved: (endpoint: ChatEndpoint) => void;
  generatedWebhookSecret: string;
  generatingSetupSecret: boolean;
  onGenerateSetupSecret: () => void;
  onAction: (
    action: ChatEndpointSetupAction,
    values?: Record<string, string>,
  ) => void;
}) {
  const { userId, settled: identitySettled } = useAccountIdentity();
  const { pushToast } = useToast();
  const navigate = useNavigate();
  const slackBotToken = (credentials.botToken ?? "").trim();
  const slackBotTokenInvalid = provider === "slack" && slackBotToken.length > 0 &&
    !slackBotToken.startsWith("xoxb-");
  const slackSigningSecretHasTokenPrefix = provider === "slack" &&
    /^x[a-z0-9]*-/i.test((credentials.signingSecret ?? "").trim());
  const slackCredentialsSaved = provider === "slack" && Boolean(endpoint.providerAccountId);
  const continueWithSavedSlackCredentials = slackCredentialsSaved && !repairing &&
    !slackBotToken && !credentials.signingSecret?.trim();
  const reportCopyFailure = () =>
    pushToast({
      title: T("pages.apps.chat.ChatEndpointSetup.couldnTCopyTo"),
      body: T("pages.apps.chat.ChatEndpointSetup.selectAndCopyThe"),
      tone: "error",
    });
  const field = (key: string, label: string, type = "password") => (
    <label className="grid gap-2 text-sm font-medium">
      {label}
      <Input
        type={type}
        value={credentials[key] ?? ""}
        onChange={(event) =>
          setCredentials({ ...credentials, [key]: event.target.value })
        }
      />
    </label>
  );
  const openProviderSetup = (fallback: string) =>
    window.open(
      endpoint.setup?.authorizationUrl ??
        endpoint.setup?.providerUrl ??
        fallback,
      "_blank",
      "noopener,noreferrer",
    );
  const endpointValue = (label: string, value: string | null | undefined) => (
    <div className="grid gap-2">
      <p className="text-sm font-medium">{label}</p>
      <div className="rounded-lg border border-border bg-muted p-3 font-mono text-xs break-all">
        {value ??
          T("pages.apps.chat.ChatEndpointSetup.thisEndpointIsUnavailable")}
      </div>
    </div>
  );
  const [manifestCopied, setManifestCopied] = useState(false);
  // A hook rather than a sticky boolean: this step stays mounted when the
  // secret is regenerated, so a latched "copied" would keep vouching for a
  // value the reader never copied. The status resets itself, and a refused
  // clipboard reads as a failure instead of a success.
  const webhookSecretCopy = useCopyAction();
  const [openingSlackApp, setOpeningSlackApp] = useState(false);
  const slackAdvanceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    setOpeningSlackApp(false);
    return () => {
      if (slackAdvanceTimer.current !== null) {
        clearTimeout(slackAdvanceTimer.current);
        slackAdvanceTimer.current = null;
      }
    };
  }, [slackStage]);
  const [privateKeyVisible, setPrivateKeyVisible] = useState(false);
  const [privateKeyFileError, setPrivateKeyFileError] = useState<string | null>(
    null,
  );
  const [privateKeyFileLoaded, setPrivateKeyFileLoaded] = useState(false);
  const [privateKeyFileLoading, setPrivateKeyFileLoading] = useState(false);
  const privateKeyFileInputRef = useRef<HTMLInputElement>(null);
  const privateKeyReadGuard = useRef(createGitHubPrivateKeyReadGuard()).current;
  useEffect(
    () => () => {
      privateKeyReadGuard.invalidate();
    },
    [privateKeyReadGuard],
  );
  const loadPrivateKeyFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;
    const readRevision = privateKeyReadGuard.start();
    setPrivateKeyFileError(null);
    setPrivateKeyFileLoaded(false);
    setPrivateKeyFileLoading(true);
    try {
      const privateKey = await readGitHubPrivateKeyFile(file);
      if (!privateKeyReadGuard.isCurrent(readRevision)) return;
      setCredentials((current) => ({ ...current, privateKey }));
      setPrivateKeyVisible(false);
      setPrivateKeyFileLoaded(true);
    } catch (error) {
      if (!privateKeyReadGuard.isCurrent(readRevision)) return;
      setPrivateKeyFileError(
        describeError(error).body,
      );
    } finally {
      if (privateKeyReadGuard.isCurrent(readRevision)) {
        setPrivateKeyFileLoading(false);
      }
    }
  };
  const replacePrivateKey = (privateKey: string) => {
    privateKeyReadGuard.invalidate();
    setPrivateKeyFileError(null);
    setPrivateKeyFileLoaded(false);
    setPrivateKeyFileLoading(false);
    setCredentials((current) => ({ ...current, privateKey }));
  };
  const slackApp = endpoint.setup?.slackApp ?? {
    ...defaultSlackAppConfiguration(agentName),
    ...(endpoint.setup?.command ? { command: endpoint.setup.command } : {}),
  };
  const automaticSlack = isProvisionedSlackSetup(endpoint.setup?.slackSetupMethod);
  const slackValidation = slackAppConfigurationSchema.safeParse(slackApp);
  const saveSlackAndExit = () => navigate("/apps");
  const slackAppName = slackApp.appName.trim();
  const slackBotName = slackApp.botName.trim();
  const slackCommand = slackApp.command.trim();
  const slackWebhookUrl =
    endpoint.setup?.webhookUrl ?? "<paperclip-webhook-url>";
  const slackManifest = JSON.stringify(buildSlackAppManifest({
    app: { appName: slackAppName, botName: slackBotName, command: slackCommand }, agentName,
    webhookUrl: slackWebhookUrl,
    ...(automaticSlack && endpoint.setup?.slackOAuthCallbackUri ? { redirectUri: endpoint.setup.slackOAuthCallbackUri } : {}),
  }), null, 2);
  const slackCreateUrl = `https://api.slack.com/apps?new_app=1&manifest_json=${encodeURIComponent(slackManifest)}`;
  useEffect(() => setManifestCopied(false), [slackManifest]);
  const teamsClientId =
    credentials.clientId?.trim() || "<application-client-id>";
  const teamsManifestSettings = JSON.stringify(
    {
      bots: [
        {
          botId: teamsClientId,
          scopes: ["personal", "team", "groupChat"],
          supportsFiles: true,
          isNotificationOnly: false,
          commandLists: [
            {
              scopes: ["personal", "groupChat"],
              commands: [
                {
                  title: "/status",
                  description: T("pages.apps.chat.ChatEndpointSetup.showTheActiveProduct", { product: "Paperclip" }),
                },
                {
                  title: "/new",
                  description: T("pages.apps.chat.ChatEndpointSetup.startANewProduct", { product: "Paperclip" }),
                },
                {
                  title: "/close",
                  description: T("pages.apps.chat.ChatEndpointSetup.closeTheActiveChat"),
                },
              ],
            },
          ],
        },
      ],
      webApplicationInfo: {
        id: teamsClientId,
        resource: "https://paperclip.ing",
      },
      authorization: {
        permissions: {
          resourceSpecific: [
            { name: "ChannelMessage.Read.Group", type: "Application" },
            { name: "ChatMessage.Read.Chat", type: "Application" },
          ],
        },
      },
    },
    null,
    2,
  );
  if (provider === "speko") return <SpekoProviderSetup onSaveExit={() => navigate("/apps")} agentName={agentName} credentials={credentials} onChange={setCredentials} onConnect={(values) => onAction(repairing ? "reconnect" : "configure", values)} callbackUrl={endpoint.setup?.webhookUrl} pending={pending} repairing={repairing} signingSecretConfigured={endpoint.setup?.webhookSecretConfigured} />;
  if (provider === "imessage-photon") return <PhotonConnectStep endpoint={endpoint} agentName={agentName} repairing={repairing} pending={pending} onAction={onAction} />;
  if (provider === "discord") {
    const applicationId = credentials.applicationId?.trim() ?? "";
    const guildId = credentials.guildId?.trim() ?? "";
    const installUrl = applicationId
      ? `https://discord.com/oauth2/authorize?client_id=${encodeURIComponent(applicationId)}&permissions=309237763136&scope=bot${guildId ? `&guild_id=${encodeURIComponent(guildId)}&disable_guild_select=true` : ""}`
      : null;
    return (
      <div className="space-y-5">
        <div>
          <h1 className="text-xl font-bold">{T("pages.apps.chat.ChatEndpointSetup.connectAgentnameToDiscord", { agentName })}</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {repairing
              ? T("pages.apps.chat.ChatEndpointSetup.reconnectVerifiesThisSame")
              : T("pages.apps.chat.ChatEndpointSetup.createOneDedicatedDiscord", { product: "Paperclip" })}
          </p>
        </div>
      <ol className="list-decimal space-y-2 pl-5 text-sm">
          <li>
            {T("pages.apps.chat.ChatEndpointSetup.inDiscordDeveloperPortal")}
          </li>
          <li>
            {T("pages.apps.chat.ChatEndpointSetup.openBotCreateThe")}
          </li>
          <li>
            {T("pages.apps.chat.ChatEndpointSetup.enableDeveloperModeIn")}
          </li>
          <li>
            {T("pages.apps.chat.ChatEndpointSetup.enterThoseValuesBelow")}
          </li>
        </ol>
        <Button
          variant="outline"
          onClick={() =>
            openProviderSetup("https://discord.com/developers/applications")
          }
        >
          {T("pages.apps.chat.ChatEndpointSetup.openDiscordDeveloperPortal")} <ExternalLink />
        </Button>
        {field("applicationId", T("pages.apps.chat.ChatEndpointSetup.applicationId"), "text")}
        {field("guildId", T("pages.apps.chat.ChatEndpointSetup.serverId"), "text")}
        {field("botToken", T("pages.apps.chat.ChatEndpointSetup.botToken"))}
        {installUrl && (
          <Button asChild variant="outline">
            <a href={installUrl} target="_blank" rel="noreferrer">
              {T("pages.apps.chat.ChatEndpointSetup.installBotInThis")} <ExternalLink />
            </a>
          </Button>
        )}
        <p className="text-sm text-muted-foreground">
          {T("pages.apps.chat.ChatEndpointSetup.theInstallLinkGrants", { product: "Paperclip" })}
        </p>
        <Button
          disabled={
            (!repairing &&
              (!credentials.applicationId ||
                !credentials.guildId ||
                !credentials.botToken)) ||
            pending
          }
          onClick={() =>
            onAction(repairing ? "reconnect" : "configure", credentials)
          }
        >
          {pending && <Loader2 className="h-4 w-4 animate-spin" />}
          {repairing ? T("pages.apps.chat.ChatEndpointSetup.reconnectDiscordBot") : T("pages.apps.chat.ChatEndpointSetup.connectDiscordBot")}
        </Button>
      </div>
    );
  }
  if (provider === "telegram")
    return (
      <div className="space-y-5">
        <div>
          <h1 className="text-xl font-bold">{T("pages.apps.chat.ChatEndpointSetup.createAgentnameInTelegram", { agentName })}</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {repairing
              ? T("pages.apps.chat.ChatEndpointSetup.reconnectVerifiesThisSame2", { product: "Paperclip" })
              : T("pages.apps.chat.ChatEndpointSetup.createABotWith")}
          </p>
        </div>
        <ol className="list-decimal space-y-2 pl-5 text-sm">
          <li>
            {T("pages.apps.chat.ChatEndpointSetup.openBotfatherAndSend")} <code>/newbot</code>.
          </li>
          <li>{T("pages.apps.chat.ChatEndpointSetup.enterTheBotDisplay")}</li>
          <li>
            {T("pages.apps.chat.ChatEndpointSetup.chooseAnAvailableUsername")} <code>bot</code>.
          </li>
        </ol>
        <p className="rounded-md border border-border bg-muted/40 p-3 text-sm text-muted-foreground">
          {T("pages.apps.chat.ChatEndpointSetup.productWorksWithTelegram", { product: "Paperclip" })}{" "}
          <code>/task@bot_username &lt;request&gt;</code>{T("pages.apps.chat.ChatEndpointSetup.orReplyDirectlyTo")}
        </p>
        <Button
          variant="outline"
          onClick={() => openProviderSetup("https://t.me/BotFather")}
        >
          {T("pages.apps.chat.ChatEndpointSetup.openBotfather")} <ExternalLink />
        </Button>
        {field("botToken", T("pages.apps.chat.ChatEndpointSetup.botToken"))}
        {(!endpoint.setup?.webhookUrl || automaticSlack && !endpoint.setup?.slackOAuthCallbackUri?.startsWith("https://")) && (
          <p className="text-sm text-destructive">
            {T("pages.apps.chat.ChatEndpointSetup.configureAPublicHttps", { product: "Paperclip" })}
          </p>
        )}
        <Button
          disabled={
            (!repairing && !credentials.botToken) ||
            !endpoint.setup?.webhookUrl ||
            pending
          }
          onClick={() =>
            onAction(repairing ? "reconnect" : "configure", credentials)
          }
        >
          {pending && <Loader2 className="h-4 w-4 animate-spin" />}
          {repairing ? T("pages.apps.chat.ChatEndpointSetup.reconnectBot") : T("pages.apps.chat.ChatEndpointSetup.connectBot")}
        </Button>
      </div>
    );
  if (provider === "microsoft-teams")
    return (
      <div className="space-y-5">
        <div>
          <h1 className="text-xl font-bold">
            {T("pages.apps.chat.ChatEndpointSetup.connectAgentnameToMicrosoft", { agentName })}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {repairing
              ? T("pages.apps.chat.ChatEndpointSetup.reconnectVerifiesThisSame3")
              : T("pages.apps.chat.ChatEndpointSetup.useYourOwnMicrosoft")}
          </p>
        </div>
        <p className="rounded-md border border-border bg-muted/40 p-3 text-sm text-muted-foreground">
          {T("pages.apps.chat.ChatEndpointSetup.thisSetupRequiresA")}
        </p>
        <ol className="list-decimal space-y-2 pl-5 text-sm">
          <li>
            {T("pages.apps.chat.ChatEndpointSetup.inMicrosoftEntraCreate")}
          </li>
          <li>
            {T("pages.apps.chat.ChatEndpointSetup.inAzureCreateAn", { product: "Paperclip" })}
          </li>
          <li>
            {T("pages.apps.chat.ChatEndpointSetup.inTeamsDeveloperPortal")}
          </li>
        </ol>
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="outline">
            <a
              href="https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade"
              target="_blank"
              rel="noreferrer"
            >
              {T("pages.apps.chat.ChatEndpointSetup.openMicrosoftEntra")} <ExternalLink />
            </a>
          </Button>
          <Button asChild variant="outline">
            <a
              href="https://portal.azure.com/#create/Microsoft.AzureBot"
              target="_blank"
              rel="noreferrer"
            >
              {T("pages.apps.chat.ChatEndpointSetup.createAzureBot")} <ExternalLink />
            </a>
          </Button>
          <Button asChild variant="outline">
            <a
              href="https://dev.teams.microsoft.com/apps"
              target="_blank"
              rel="noreferrer"
            >
              {T("pages.apps.chat.ChatEndpointSetup.openTeamsDeveloperPortal")} <ExternalLink />
            </a>
          </Button>
        </div>
        {endpointValue(
          T("pages.apps.chat.ChatEndpointSetup.productMessagingEndpoint", { product: "Paperclip" }),
          endpoint.setup?.messagingEndpoint,
        )}
        {field("clientId", T("pages.apps.chat.ChatEndpointSetup.applicationClientId2"), "text")}
        {field("tenantId", T("pages.apps.chat.ChatEndpointSetup.directoryTenantId2"), "text")}
        {field("clientSecret", T("pages.apps.chat.ChatEndpointSetup.clientSecretValue"))}
        <section className="space-y-3 rounded-lg border border-border p-4">
          <div>
            <h2 className="text-sm font-semibold">
              {T("pages.apps.chat.ChatEndpointSetup.microsoftPortalFieldMap")}
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">
              {T("pages.apps.chat.ChatEndpointSetup.useTheseExactPortal")}
            </p>
          </div>
          <ol className="list-decimal space-y-3 pl-5 text-sm">
            <li>
              <strong>{T("pages.apps.chat.ChatEndpointSetup.microsoftEntraAdminCenter")}</strong>{T("pages.apps.chat.ChatEndpointSetup.select")} <strong>{T("pages.apps.chat.ChatEndpointSetup.newRegistration")}</strong>{T("pages.apps.chat.ChatEndpointSetup.choose")}{" "}
              <strong>
                {T("pages.apps.chat.ChatEndpointSetup.accountsInThisOrganizational")}
              </strong>
              {T("pages.apps.chat.ChatEndpointSetup.thenSelect")} <strong>{T("pages.apps.chat.ChatEndpointSetup.register")}</strong>{T("pages.apps.chat.ChatEndpointSetup.copy")}{" "}
              <strong>{T("pages.apps.chat.ChatEndpointSetup.applicationClientId")}</strong> and{" "}
              <strong>{T("pages.apps.chat.ChatEndpointSetup.directoryTenantId")}</strong>{T("pages.apps.chat.ChatEndpointSetup.under")}{" "}
              <strong>{T("pages.apps.chat.ChatEndpointSetup.certificatesSecretsClientSecrets")}</strong>{T("pages.apps.chat.ChatEndpointSetup.select2")} <strong>{T("pages.apps.chat.ChatEndpointSetup.newClientSecret")}</strong> {T("pages.apps.chat.ChatEndpointSetup.andCopyIts")}{" "}
              <strong>{T("pages.apps.chat.ChatEndpointSetup.value")}</strong>{T("pages.apps.chat.ChatEndpointSetup.notItsSecretId")}
            </li>
            <li>
              <strong>{T("pages.apps.chat.ChatEndpointSetup.azureCreateAzureBot")}</strong>{T("pages.apps.chat.ChatEndpointSetup.set")}{" "}
              <strong>{T("pages.apps.chat.ChatEndpointSetup.microsoftAppId")}</strong> to{" "}
              <strong>{T("pages.apps.chat.ChatEndpointSetup.singleTenant")}</strong>{T("pages.apps.chat.ChatEndpointSetup.set2")} <strong>{T("pages.apps.chat.ChatEndpointSetup.creationType")}</strong>{" "}
              to <strong>{T("pages.apps.chat.ChatEndpointSetup.useExistingAppRegistration")}</strong>{T("pages.apps.chat.ChatEndpointSetup.andEnterTheApplication")}{" "}
              <strong>{T("pages.apps.chat.ChatEndpointSetup.settingsConfiguration")}</strong> {T("pages.apps.chat.ChatEndpointSetup.andPasteTheProduct", { product: "Paperclip" })}{" "}
              <strong>{T("pages.apps.chat.ChatEndpointSetup.messagingEndpoint")}</strong>{T("pages.apps.chat.ChatEndpointSetup.thenOpen")}{" "}
              <strong>{T("pages.apps.chat.ChatEndpointSetup.settingsChannels")}</strong> {T("pages.apps.chat.ChatEndpointSetup.andEnable")}{" "}
              <strong>{T("pages.apps.chat.ChatEndpointSetup.microsoftTeams")}</strong>.
            </li>
            <li>
              <strong>{T("pages.apps.chat.ChatEndpointSetup.teamsDeveloperPortalApps")}</strong>{T("pages.apps.chat.ChatEndpointSetup.select")}{" "}
              <strong>{T("pages.apps.chat.ChatEndpointSetup.newApp")}</strong>{T("pages.apps.chat.ChatEndpointSetup.under")}{" "}
              <strong>{T("pages.apps.chat.ChatEndpointSetup.configureAppFeaturesBot")}</strong>{T("pages.apps.chat.ChatEndpointSetup.addAnExistingBot")}{" "}
              <strong>{T("pages.apps.chat.ChatEndpointSetup.personal")}</strong>, <strong>{T("pages.apps.chat.ChatEndpointSetup.team")}</strong>{T("pages.apps.chat.ChatEndpointSetup.and")}{" "}
              <strong>{T("pages.apps.chat.ChatEndpointSetup.groupChat")}</strong> {T("pages.apps.chat.ChatEndpointSetup.scopesPlusFileSupport")}{" "}
              <strong>{T("pages.apps.chat.ChatEndpointSetup.configurePermissions")}</strong>{T("pages.apps.chat.ChatEndpointSetup.addTheTwoRsc")}{" "}
              <strong>{T("pages.apps.chat.ChatEndpointSetup.application")}</strong> {T("pages.apps.chat.ChatEndpointSetup.permissionsShownBelowComplete")}
            </li>
            <li>
              <strong>{T("pages.apps.chat.ChatEndpointSetup.microsoftTeamsAppsManage")}</strong>{T("pages.apps.chat.ChatEndpointSetup.select")}{" "}
              <strong>{T("pages.apps.chat.ChatEndpointSetup.uploadAnAppUpload")}</strong>{T("pages.apps.chat.ChatEndpointSetup.chooseTheDownloadedPackage")}
            </li>
          </ol>
        </section>
        <label className="grid gap-2 text-sm font-medium">
          {T("pages.apps.chat.ChatEndpointSetup.requiredTeamsAppManifest")}
          <Textarea
            className="min-h-80 font-mono text-xs"
            readOnly
            value={teamsManifestSettings}
          />
        </label>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            disabled={!credentials.clientId?.trim()}
            onClick={() => {
              void copyTextToClipboard(teamsManifestSettings).then(
                () => setManifestCopied(true),
                reportCopyFailure,
              );
            }}
          >
            {manifestCopied
              ? T("pages.apps.chat.ChatEndpointSetup.manifestSettingsCopied")
              : T("pages.apps.chat.ChatEndpointSetup.copyManifestSettings")}
          </Button>
        </div>
        <p className="text-sm text-muted-foreground">
          {T("pages.apps.chat.ChatEndpointSetup.enterTheApplicationClient", { product: "Paperclip" })}
        </p>
        <p className="text-sm text-muted-foreground">
          {T("pages.apps.chat.ChatEndpointSetup.productDoesNotUse", { product: "Paperclip" })} <code>webApplicationInfo</code> {T("pages.apps.chat.ChatEndpointSetup.entryOnlyAssociatesThe")}
        </p>
        <p className="text-sm text-muted-foreground">
          {T("pages.apps.chat.ChatEndpointSetup.theTwoApplicationRsc", { product: "Paperclip" })}
        </p>
        <p className="text-sm text-muted-foreground">
          {T("pages.apps.chat.ChatEndpointSetup.thisReleaseSupportsPersonal")} <code>{T("pages.apps.chat.ChatEndpointSetup.supportsfilesTrue")}</code>{" "}
          {T("pages.apps.chat.ChatEndpointSetup.enablesNativeFileReceipt")}
        </p>
        {!endpoint.setup?.messagingEndpoint && (
          <p className="text-sm text-destructive">
            {T("pages.apps.chat.ChatEndpointSetup.configureAPublicHttps2", { product: "Paperclip" })}
          </p>
        )}
        <Button
          disabled={
            (!repairing &&
              (!credentials.clientId ||
                !credentials.tenantId ||
                !credentials.clientSecret)) ||
            !endpoint.setup?.messagingEndpoint ||
            pending
          }
          onClick={() =>
            onAction(repairing ? "reconnect" : "configure", credentials)
          }
        >
          {pending && <Loader2 className="h-4 w-4 animate-spin" />}
          {repairing
            ? T("pages.apps.chat.ChatEndpointSetup.reconnectMicrosoftApp")
            : T("pages.apps.chat.ChatEndpointSetup.verifyMicrosoftCredentials")}
        </Button>
      </div>
    );
  if (provider === "github")
    return (
      <div className="space-y-5">
        <div>
          <h1 className="text-xl font-bold">
            {repairing
              ? T("pages.apps.chat.ChatEndpointSetup.reconnectGithubApp")
              : T("pages.apps.chat.ChatEndpointSetup.createOrConnectA")}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {repairing
              ? T("pages.apps.chat.ChatEndpointSetup.reconnectVerifiesThisSame4")
              : T("pages.apps.chat.ChatEndpointSetup.configureItsWebhookAnd", { product: "Paperclip" })}
          </p>
        </div>
        {!repairing && (
          <ol className="list-decimal space-y-2 pl-5 text-sm">
            <li>
              {T("pages.apps.chat.ChatEndpointSetup.underTheTargetUser", { product: "Paperclip" })}
            </li>
            <li>
              {T("pages.apps.chat.ChatEndpointSetup.keep")} <strong>{T("pages.apps.chat.ChatEndpointSetup.webhooksActive")}</strong> {T("pages.apps.chat.ChatEndpointSetup.onEnterTheProduct", { product: "Paperclip" })} <strong>{T("pages.apps.chat.ChatEndpointSetup.enableSslVerification")}</strong> selected.
            </li>
            <li>
              {T("pages.apps.chat.ChatEndpointSetup.underRepositoryPermissionsSet")} <strong>{T("pages.apps.chat.ChatEndpointSetup.issues")}</strong> and{" "}
              <strong>{T("pages.apps.chat.ChatEndpointSetup.pullRequests")}</strong> to{" "}
              <strong>{T("pages.apps.chat.ChatEndpointSetup.readWrite")}</strong>{T("pages.apps.chat.ChatEndpointSetup.leaveEveryOtherPermission")}
            </li>
            <li>
              {T("pages.apps.chat.ChatEndpointSetup.subscribeTo")} <strong>{T("pages.apps.chat.ChatEndpointSetup.issueComment")}</strong> (
              <code>issue_comment</code>),{" "}
              <strong>{T("pages.apps.chat.ChatEndpointSetup.pullRequestReviewComment")}</strong> (
              <code>pull_request_review_comment</code>{T("pages.apps.chat.ChatEndpointSetup.githubSends")}{" "}
              <code>installation</code> and{" "}
              <code>installation_repositories</code> {T("pages.apps.chat.ChatEndpointSetup.toEveryGithubApp")}
            </li>
            <li>
              {T("pages.apps.chat.ChatEndpointSetup.choose2")} <strong>{T("pages.apps.chat.ChatEndpointSetup.onlyOnThisAccount")}</strong>{T("pages.apps.chat.ChatEndpointSetup.createTheAppCopy")}
            </li>
          </ol>
        )}
        {endpointValue(
          T("pages.apps.chat.ChatEndpointSetup.productHomepageUrl", { product: "Paperclip" }),
          publicOrigin(endpoint.setup?.webhookUrl),
        )}
        {endpointValue(T("pages.apps.chat.ChatEndpointSetup.productWebhookUrl", { product: "Paperclip" }), endpoint.setup?.webhookUrl)}
        <Button
          variant="outline"
          onClick={() =>
            window.open(
              repairing
                ? "https://github.com/settings/apps"
                : (endpoint.setup?.authorizationUrl ??
                    "https://github.com/settings/apps/new"),
              "_blank",
              "noopener,noreferrer",
            )
          }
        >
          {repairing ? T("pages.apps.chat.ChatEndpointSetup.openGithubAppSettings") : T("pages.apps.chat.ChatEndpointSetup.openNewGithubApp")}{" "}
          <ExternalLink />
        </Button>
        {field("appId", T("pages.apps.chat.ChatEndpointSetup.githubAppId"), "text")}
        <div className="grid gap-2 text-sm font-medium">
          <label htmlFor="github-private-key">{T("pages.apps.chat.ChatEndpointSetup.privateKeyPem")}</label>
          <div className="relative">
            {privateKeyVisible ? (
              <Textarea
                id="github-private-key"
                className="min-h-24 pr-11 font-mono text-xs"
                value={credentials.privateKey ?? ""}
                onChange={(event) => replacePrivateKey(event.target.value)}
              />
            ) : (
              <Input
                id="github-private-key"
                type="password"
                className="pr-11 font-mono text-xs"
                value={credentials.privateKey ?? ""}
                onChange={(event) => replacePrivateKey(event.target.value)}
                onPaste={(event) => {
                  event.preventDefault();
                  replacePrivateKey(event.clipboardData.getData("text"));
                }}
              />
            )}
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="absolute right-1 top-1"
              aria-label={
                privateKeyVisible ? T("pages.apps.chat.ChatEndpointSetup.hidePrivateKey") : T("pages.apps.chat.ChatEndpointSetup.showPrivateKey")
              }
              onClick={() => setPrivateKeyVisible((visible) => !visible)}
            >
              {privateKeyVisible ? <EyeOff /> : <Eye />}
            </Button>
          </div>
          <input
            ref={privateKeyFileInputRef}
            type="file"
            accept=".pem,.key,application/x-pem-file,application/pkcs8,text/plain"
            className="hidden"
            aria-label={T("pages.apps.chat.ChatEndpointSetup.chooseGithubAppPrivate")}
            onChange={loadPrivateKeyFile}
          />
          <div>
            <Button
              type="button"
              variant="outline"
              onClick={() => privateKeyFileInputRef.current?.click()}
            >
              {T("pages.apps.chat.ChatEndpointSetup.choosePemFile")}
            </Button>
          </div>
          {privateKeyFileError ? (
            <p role="alert" className="text-sm text-destructive">
              {privateKeyFileError}
            </p>
          ) : null}
          {privateKeyFileLoading ? (
            <p
              role="status"
              aria-live="polite"
              className="text-sm text-muted-foreground"
            >
              {T("pages.apps.chat.ChatEndpointSetup.readingPrivateKeyFile")}
            </p>
          ) : privateKeyFileLoaded ? (
            <p
              role="status"
              aria-live="polite"
              className="text-sm text-muted-foreground"
            >
              {T("pages.apps.chat.ChatEndpointSetup.privateKeyLoadedIt")}
            </p>
          ) : null}
        </div>
        <div className="grid gap-2">
          <p className="text-sm font-medium">{T("pages.apps.chat.ChatEndpointSetup.webhookSecret")}</p>
          {generatedWebhookSecret ? (
            <>
              <Input
                aria-label={T("pages.apps.chat.ChatEndpointSetup.generatedWebhookSecret")}
                className="font-mono text-xs"
                readOnly
                value={generatedWebhookSecret}
              />
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    // Both signals, and each covers the other's blind spot.
                    // The toast is the loud one, the way this step's other two
                    // copy buttons report failure — but the provider dedupes an
                    // identical toast inside 3.5s, so a reader who clicks twice
                    // on a blocked clipboard would see nothing the second time.
                    // The inline state answers every click.
                    void webhookSecretCopy
                      .copy(generatedWebhookSecret)
                      .then((status) => {
                        if (status === "failed") reportCopyFailure();
                      });
                  }}
                >
                  {webhookSecretCopy.copied
                    ? T("pages.apps.chat.ChatEndpointSetup.webhookSecretCopied")
                    : webhookSecretCopy.failed
                      ? T("pages.apps.chat.ChatEndpointSetup.couldnTCopySelect")
                      : T("pages.apps.chat.ChatEndpointSetup.copyWebhookSecret")}
                </Button>
              </div>
              <p className="text-sm text-muted-foreground">
                {T("pages.apps.chat.ChatEndpointSetup.copyThisValueNow", { product: "Paperclip" })}
              </p>
            </>
          ) : (
            <p className="text-sm text-muted-foreground">
              {endpoint.setup?.webhookSecretConfigured
                ? T("pages.apps.chat.ChatEndpointSetup.aWebhookSecretIs")
                : T("pages.apps.chat.ChatEndpointSetup.generateTheSecretIn", { product: "Paperclip" })}
            </p>
          )}
          <div>
            <Button
              type="button"
              variant="outline"
              disabled={generatingSetupSecret}
              onClick={onGenerateSetupSecret}
            >
              {generatingSetupSecret && (
                <Loader2 className="h-4 w-4 animate-spin" />
              )}
              {endpoint.setup?.webhookSecretConfigured
                ? T("pages.apps.chat.ChatEndpointSetup.regenerateWebhookSecret")
                : T("pages.apps.chat.ChatEndpointSetup.generateWebhookSecret")}
            </Button>
          </div>
          {endpoint.setup?.webhookSecretConfigured && (
            <p className="text-sm text-muted-foreground">
              {endpoint.providerAccountId || endpoint.botExternalId
                ? T("pages.apps.chat.ChatEndpointSetup.regeneratingImmediatelyInvalidatesGithub")
                : T("pages.apps.chat.ChatEndpointSetup.generatingAnotherSecretReplaces")}
            </p>
          )}
          {endpoint.setup?.webhookSecretConfigured && (
            <p
              className={`text-sm ${endpoint.setup.webhookVerifiedAt ? "text-foreground" : "text-muted-foreground"}`}
            >
              {endpoint.setup.webhookVerifiedAt
                ? T("pages.apps.chat.ChatEndpointSetup.githubHasVerifiedThis")
                : T("pages.apps.chat.ChatEndpointSetup.waitingForGithubTo")}
            </p>
          )}
        </div>
        {(!endpoint.setup?.webhookUrl || automaticSlack && !endpoint.setup?.slackOAuthCallbackUri?.startsWith("https://")) && (
          <p className="text-sm text-destructive">
            {T("pages.apps.chat.ChatEndpointSetup.configureAPublicHttps3", { product: "Paperclip" })}
          </p>
        )}
        <Button
          disabled={
            (!repairing && (!credentials.appId || !credentials.privateKey)) ||
            !endpoint.setup?.webhookSecretConfigured ||
            !endpoint.setup?.webhookVerifiedAt ||
            !endpoint.setup?.webhookUrl ||
            privateKeyFileLoading ||
            generatingSetupSecret ||
            pending
          }
          onClick={() =>
            onAction(repairing ? "reconnect" : "configure", credentials)
          }
        >
          {pending && <Loader2 className="h-4 w-4 animate-spin" />}
          {repairing ? T("pages.apps.chat.ChatEndpointSetup.reconnectAndVerify") : T("pages.apps.chat.ChatEndpointSetup.connectAndVerify")}
        </Button>
      </div>
    );
  const slackRequestUrlInstructions = <ol className="list-decimal space-y-2 pl-5 text-sm">
      <li><a className="underline underline-offset-4" href={endpoint.setup?.slackRegistration?.appId ? `https://api.slack.com/apps/${encodeURIComponent(endpoint.setup.slackRegistration.appId)}/event-subscriptions` : "https://api.slack.com/apps"} target="_blank" rel="noopener noreferrer">{T("pages.apps.chat.ChatEndpointSetup.openSlackAppSettings")} <ExternalLink className="inline size-3" /></a> {T("pages.apps.chat.ChatEndpointSetup.andChoose")} <strong>{slackApp.appName}</strong>.</li>
      <li>{T("pages.apps.chat.ChatEndpointSetup.choose2")} <strong>{T("pages.apps.chat.ChatEndpointSetup.eventSubscriptions")}</strong>.</li>
      <li>{T("pages.apps.chat.ChatEndpointSetup.besideThePrefilled")} <strong>{T("pages.apps.chat.ChatEndpointSetup.requestUrl")}</strong>{T("pages.apps.chat.ChatEndpointSetup.click")} <strong>{T("pages.apps.chat.ChatEndpointSetup.retry")}</strong> {T("pages.apps.chat.ChatEndpointSetup.ifItIsnT")}</li>
    </ol>;
  if (slackStage === "finish")
    return (
      <div className="space-y-5">
        <div>
          <h1 className="text-xl font-bold">{automaticSlack ? T("pages.apps.chat.ChatEndpointSetup.sendAMessageTo") : T("pages.apps.chat.ChatEndpointSetup.verifySlackConnection")}</h1>
          {!automaticSlack && <p className="mt-1 text-sm text-muted-foreground">{T("pages.apps.chat.ChatEndpointSetup.slackNeedsToConfirm", { product: "Paperclip" })}</p>}
        </div>
        {automaticSlack ? <Button asChild variant="outline"><a href={slackConversationUrl(endpoint, identitySettled ? userId : null)} target="_blank" rel="noopener noreferrer">{T("pages.apps.chat.ChatEndpointSetup.openSlack")} <ExternalLink className="size-4" /></a></Button> : slackRequestUrlInstructions}
        {endpoint.setup?.webhookVerifiedAt ? (
          <p role="status" className="flex items-center gap-2 text-sm">
            <CheckCircle2 className="size-4 text-(--status-task-done)" />
            {T("pages.apps.chat.ChatEndpointSetup.yourSlackConnectionIs")}{pending ? automaticSlack ? T("pages.apps.chat.ChatEndpointSetup.finishingSetup") : T("pages.apps.chat.ChatEndpointSetup.openingTheMessageTest") : ""}
          </p>
        ) : slackVerificationError ? (
          <p role="alert" className="text-sm text-destructive">{T("pages.apps.chat.ChatEndpointSetup.couldnTCheckVerification")}</p>
        ) : (
          <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" /> {automaticSlack ? T("pages.apps.chat.ChatEndpointSetup.waitingForYourMessage") : T("pages.apps.chat.ChatEndpointSetup.waitingForSlackWe")}
          </p>
        )}
        <SlackSetupAdvanced label={automaticSlack ? T("pages.apps.chat.ChatEndpointSetup.didnTWork") : T("pages.apps.chat.ChatEndpointSetup.troubleshooting")}>
          {automaticSlack && slackRequestUrlInstructions}
          <p className="text-muted-foreground">{T("pages.apps.chat.ChatEndpointSetup.ifTheRequestUrl")}</p>
          {endpointValue(T("pages.apps.chat.ChatEndpointSetup.productWebhookUrl", { product: "Paperclip" }), endpoint.setup?.webhookUrl)}
        </SlackSetupAdvanced>
        <div className="flex items-center justify-between gap-3">
          <Button variant="ghost" className="text-muted-foreground" onClick={() => navigate("/apps")}>{T("pages.apps.chat.ChatEndpointSetup.saveExit")}</Button>
          {(!automaticSlack || endpoint.setup?.webhookVerifiedAt) && <Button disabled={pending || !endpoint.setup?.webhookVerifiedAt} onClick={() =>
            endpoint.setup?.step === "provider_setup" ? onAction("verify") : onSlackVerificationContinue()
          }>
            {pending && <Loader2 className="size-4 animate-spin" />}
            {T("pages.apps.chat.ChatEndpointSetup.continue")}
          </Button>}
        </div>
      </div>
    );

  return (
    <div className="space-y-5">
      {(!endpoint.setup?.webhookUrl || automaticSlack && !endpoint.setup?.slackOAuthCallbackUri?.startsWith("https://")) && (
        <div role="alert" className="flex items-start gap-3 rounded-lg border border-destructive/30 bg-destructive/10 p-4">
          <AlertTriangle className="size-5 shrink-0 text-destructive" />
          <div className="space-y-1">
            <p className="text-sm font-semibold">{T("pages.apps.chat.ChatEndpointSetup.publicHttpsUrlRequired")}</p>
            <p className="text-sm">
              {T("pages.apps.chat.ChatEndpointSetup.slackNeedsAPublic", { product: "Paperclip" })}
            </p>
            <a
              href="https://docs.paperclip.ing/reference/deploy/https/"
              target="_blank"
              rel="noopener noreferrer"
              className="text-sm underline underline-offset-4"
            >
              {T("pages.apps.chat.ChatEndpointSetup.learnHowToSet")}
            </a>
          </div>
        </div>
      )}
      <div>
        <h1 className="text-xl font-bold">{endpoint.setup?.slackSetupMethod === "managed" ? T("pages.apps.chat.ChatEndpointSetup.connectToSlack") : slackStage === "app" ? automaticSlack ? T("pages.apps.chat.ChatEndpointSetup.appConfigurationAccessToken") : T("pages.apps.chat.ChatEndpointSetup.createASlackApp") : automaticSlack ? T("pages.apps.chat.ChatEndpointSetup.installSlackApp") : T("pages.apps.chat.ChatEndpointSetup.addSlackCredentials")}</h1>
        {repairing && !automaticSlack && (
          <p className="mt-1 text-sm text-muted-foreground">
            {T("pages.apps.chat.ChatEndpointSetup.reconnectVerifiesOrReplaces")}
          </p>
        )}
      </div>
      <div hidden={slackStage !== "app" || automaticSlack} className="space-y-5">
        <div className="space-y-3 text-sm">
          <div className="flex justify-end">
            <Dialog>
              <DialogTrigger asChild>
                <Button variant="link" className="h-auto p-0 text-xs text-muted-foreground underline underline-offset-4">
                  {T("pages.apps.chat.ChatEndpointSetup.viewSlackAppManifest")}
                </Button>
              </DialogTrigger>
              <DialogContent className={cn("sm:max-w-2xl", ANALYTICS_MASK_CLASS)}>
                <DialogHeader>
                  <DialogTitle>{T("pages.apps.chat.ChatEndpointSetup.slackAppManifest")}</DialogTitle>
                  <DialogDescription>
                    {T("pages.apps.chat.ChatEndpointSetup.generatedFromYourApp")}
                  </DialogDescription>
                </DialogHeader>
                <Textarea
                  aria-label={T("pages.apps.chat.ChatEndpointSetup.slackAppManifest")}
                  className="h-80 font-mono text-xs"
                  readOnly
                  value={slackManifest}
                />
                <DialogFooter>
                  <Button
                    variant="outline"
                    disabled={!slackValidation.success}
                    onClick={() => {
                      void copyTextToClipboard(slackManifest).then(
                        () => setManifestCopied(true),
                        reportCopyFailure,
                      );
                    }}
                  >
                    {manifestCopied ? T("pages.apps.chat.ChatEndpointSetup.manifestCopied") : T("pages.apps.chat.ChatEndpointSetup.copyManifest")}
                  </Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
          </div>
        </div>
        {!automaticSlack && <div className="flex flex-wrap items-center justify-between gap-3 pt-3">
          <Button variant="ghost" className="text-muted-foreground" onClick={() => void saveSlackAndExit()}>
            {T("pages.apps.chat.ChatEndpointSetup.saveExit")}
          </Button>
          <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
            <Button variant="outline" disabled={openingSlackApp || !endpoint.setup?.webhookUrl || !slackValidation.success} onClick={onSlackAppCreated}>
              {T("pages.apps.chat.ChatEndpointSetup.iAlreadyCreatedThe")}
            </Button>
            {!repairing && (
              <Button
                disabled={openingSlackApp || !endpoint.setup?.webhookUrl || !slackValidation.success}
                onClick={() => {
                  window.open(slackCreateUrl, "_blank", "noopener,noreferrer");
                  setOpeningSlackApp(true);
                  // Let Slack open before changing the step behind its new tab.
                  slackAdvanceTimer.current = setTimeout(() => {
                    slackAdvanceTimer.current = null;
                    setOpeningSlackApp(false);
                    onSlackAppCreated();
                  }, 1000);
                }}
              >
                {T("pages.apps.chat.ChatEndpointSetup.createSlackApp")} <ExternalLink />
              </Button>
            )}
          </div>
        </div>}
      </div>
      {automaticSlack && <SlackSetup
        key={endpoint.id}
        autoStart={managedAutoStart}
        reconnect={repairing}
        endpoint={endpoint} stage={slackStage} disabled={!endpoint.setup?.webhookUrl || !endpoint.setup?.slackOAuthCallbackUri?.startsWith("https://") || !slackValidation.success}
        saveDetails={async () => {}}
        onBusy={onAutomaticBusy} onSaved={onEndpointSaved} onContinue={onSlackAppCreated}
        onManual={async existing => {
          onEndpointSaved(await chatEndpointsApi.update(endpoint.id, { slackSetupMethod: existing ? "existing" : "manual" }));
          if (existing) onSlackAppCreated();
        }}
        onSaveExit={() => void saveSlackAndExit()}
      />}
      {!automaticSlack && <div hidden={slackStage !== "credentials"} className="space-y-5">
        <p className="text-sm">
          {T("pages.apps.chat.ChatEndpointSetup.nowYouNeedTo")}
        </p>
        {slackCredentialsSaved && !repairing && (
          <p className="text-sm text-muted-foreground">{T("pages.apps.chat.ChatEndpointSetup.yourCredentialsAreSaved")}</p>
        )}
        <section className="space-y-3">
          <h2 className="text-sm font-semibold"><label htmlFor="slack-bot-token">{T("pages.apps.chat.ChatEndpointSetup.botUserOauthToken")}</label></h2>
          <ul id="slack-bot-token-help" className="list-disc space-y-1 pl-5 text-sm">
            <li>
              <a href="https://api.slack.com/apps" target="_blank" rel="noopener noreferrer" className="underline underline-offset-4">
                {T("pages.apps.chat.ChatEndpointSetup.openSlackAppSettings")} <ExternalLink className="inline size-3" />
              </a> {T("pages.apps.chat.ChatEndpointSetup.andChoose")} <strong>{slackApp.appName}</strong>.
            </li>
            <li>{T("pages.apps.chat.ChatEndpointSetup.choose2")} <strong>{T("pages.apps.chat.ChatEndpointSetup.oauthPermissions")}</strong></li>
            <li>{T("pages.apps.chat.ChatEndpointSetup.copyAndPasteYour")} <strong>{T("pages.apps.chat.ChatEndpointSetup.botOauthToken")}</strong></li>
          </ul>
          <Input
            id="slack-bot-token"
            type="password"
            placeholder={slackCredentialsSaved ? T("pages.apps.chat.ChatEndpointSetup.savedLeaveBlankTo") : undefined}
            value={credentials.botToken ?? ""}
            aria-invalid={slackBotTokenInvalid || undefined}
            aria-describedby={`slack-bot-token-help${slackBotTokenInvalid ? " slack-bot-token-warning" : ""}`}
            onChange={(event) => setCredentials({ ...credentials, botToken: event.target.value })}
          />
          {slackBotTokenInvalid && (
            <p id="slack-bot-token-warning" role="alert" className="text-sm text-destructive">
              {T("pages.apps.chat.ChatEndpointSetup.yourBotUserOauth")} <code>xoxb-</code>{T("pages.apps.chat.ChatEndpointSetup.copyItFrom")} <strong>{T("pages.apps.chat.ChatEndpointSetup.oauthPermissions")}</strong>.
            </p>
          )}
        </section>
        <section className="space-y-3">
          <h2 className="text-sm font-semibold"><label htmlFor="slack-signing-secret">{T("pages.apps.chat.ChatEndpointSetup.signingSecret")}</label></h2>
          <ul id="slack-signing-secret-help" className="list-disc space-y-1 pl-5 text-sm">
            <li>
              <a href="https://api.slack.com/apps" target="_blank" rel="noopener noreferrer" className="underline underline-offset-4">
                {T("pages.apps.chat.ChatEndpointSetup.openSlackAppSettings")} <ExternalLink className="inline size-3" />
              </a> {T("pages.apps.chat.ChatEndpointSetup.andChoose")} <strong>{slackApp.appName}</strong>.
            </li>
            <li>{T("pages.apps.chat.ChatEndpointSetup.choose2")} <strong>{T("pages.apps.chat.ChatEndpointSetup.basicInformation")}</strong></li>
            <li>{T("pages.apps.chat.ChatEndpointSetup.copyAndPasteYour")} <strong>{T("pages.apps.chat.ChatEndpointSetup.signingSecret")}</strong></li>
          </ul>
          <Input
            id="slack-signing-secret"
            type="password"
            placeholder={slackCredentialsSaved ? T("pages.apps.chat.ChatEndpointSetup.savedLeaveBlankTo") : undefined}
            value={credentials.signingSecret ?? ""}
            aria-invalid={slackSigningSecretHasTokenPrefix || undefined}
            aria-describedby={`slack-signing-secret-help${slackSigningSecretHasTokenPrefix ? " slack-signing-secret-warning" : ""}`}
            onChange={(event) => setCredentials({ ...credentials, signingSecret: event.target.value })}
          />
          {slackSigningSecretHasTokenPrefix && (
            <p id="slack-signing-secret-warning" role="alert" className="text-sm text-destructive">
              {T("pages.apps.chat.ChatEndpointSetup.useThe")} <strong>{T("pages.apps.chat.ChatEndpointSetup.signingSecret")}</strong>{T("pages.apps.chat.ChatEndpointSetup.notAnAppOr")}
            </p>
          )}
        </section>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Button variant="ghost" className="text-muted-foreground" onClick={() => navigate("/apps")}>
            {T("pages.apps.chat.ChatEndpointSetup.saveExit")}
          </Button>
          <Button
            className="ml-auto"
            disabled={
              (!repairing && !slackCredentialsSaved && (!slackBotToken || !credentials.signingSecret?.trim())) ||
              !endpoint.setup?.webhookUrl || !slackValidation.success ||
              pending || slackSigningSecretHasTokenPrefix || slackBotTokenInvalid
            }
            onClick={() => continueWithSavedSlackCredentials
              ? onSlackCredentialsContinue()
              : onAction(repairing || slackCredentialsSaved ? "reconnect" : "configure", credentials)}
          >
            {pending && <Loader2 className="h-4 w-4 animate-spin" />}
            {continueWithSavedSlackCredentials ? T("pages.apps.chat.ChatEndpointSetup.continue") : repairing || slackCredentialsSaved ? T("pages.apps.chat.ChatEndpointSetup.reconnectSlackApp") : T("pages.apps.chat.ChatEndpointSetup.connectSlackApp")}
          </Button>
        </div>
      </div>}
    </div>
  );
}

function TryStep({
  endpointId,
  provider,
  agentName,
  botLabel,
  botUsername,
  slackAccount,
  photonAllocation,
  providerUrl,
  guestIsolationState,
  pending,
  onOpenAccess,
  onTest,
  onSaveExit,
}: {
  endpointId: string;
  provider: ChatProvider;
  agentName: string;
  botLabel?: string | null;
  botUsername?: string | null;
  slackAccount?: import("@paperclipai/shared").SlackAccountState;
  photonAllocation?: "dedicated" | "shared";
  providerUrl?: string | null;
  guestIsolationState: "loading" | "enabled" | "disabled" | "unknown";
  pending: boolean;
  onOpenAccess: () => void;
  onTest: () => void;
  onSaveExit: () => void;
}) {
  const [commandCopied, setCommandCopied] = useState(false);
  const [commandCopyError, setCommandCopyError] = useState(false);
  const principalsQuery = useQuery({
    queryKey: queryKeys.chatEndpoints.principals(endpointId),
    queryFn: () => chatEndpointsApi.listPrincipals(endpointId),
    enabled: provider !== "slack",
    refetchInterval: 1_500,
  });
  const principalsView = useQueryView(principalsQuery);
  const principalsLoaded = principalsView.kind === "ready" || principalsView.kind === "stale";
  const principalsFailed = principalsView.kind === "error";
  const [numberCopied, setNumberCopied] = useState(false);
  const [copyError, setCopyError] = useState<string | null>(null);
  const identities = principalsQuery.data ?? [];
  const unlinkedIdentities = identities.filter(
    (identity) => identity.status !== "linked",
  );
  const freshConversationInstruction =
    provider === "imessage-photon" ? "send a fresh message to your Photon number" : provider === "telegram"
      ? "start a fresh conversation with /new and send the test message again"
      : provider === "github"
        ? "start a new issue or pull request conversation and mention the agent again"
        : provider === "microsoft-teams"
          ? "start a new channel post and mention the agent again"
          : "send a new root mention to the agent";
  const identityGuidance = provider === "slack" ? null : provider === "imessage-photon" && principalsLoaded && (identities.length === 0 || unlinkedIdentities.length > 0)
    ? { tone: "info" as const, title: T("pages.apps.chat.ChatEndpointSetup.linkYourMessagesIdentity"), body: T("pages.apps.chat.ChatEndpointSetup.sendOneMessageTo") }
    : principalsFailed
    ? {
        tone: "warning" as const,
        title: T("pages.apps.chat.ChatEndpointSetup.identityReadinessCouldNot"),
        body: T("pages.apps.chat.ChatEndpointSetup.reviewAccessBeforeExpecting", { freshConversationInstruction }),
      }
    : !principalsLoaded || guestIsolationState === "loading"
      ? null
      : identities.length === 0
        ? guestIsolationState === "disabled"
          ? {
              tone: "warning" as const,
              title: T("pages.apps.chat.ChatEndpointSetup.linkTheAccountYou"),
              body:
                provider === "telegram"
                  ? T("pages.apps.chat.ChatEndpointSetup.tapStartInTelegram")
                  : T("pages.apps.chat.ChatEndpointSetup.yourFirstProviderMessage", { provider: providerNames[provider], agentName, freshConversationInstruction }),
            }
          : {
              tone: "info" as const,
              title: T("pages.apps.chat.ChatEndpointSetup.yourFirstMessageIdentifies"),
              body:
                provider === "telegram"
                  ? T("pages.apps.chat.ChatEndpointSetup.tapStartInTelegram2")
                  : T("pages.apps.chat.ChatEndpointSetup.untilLinkedTheAccount", { freshConversationInstruction }),
            }
        : unlinkedIdentities.length > 0
          ? guestIsolationState === "disabled"
            ? {
                tone: "warning" as const,
                title: T("pages.apps.chat.ChatEndpointSetup.linkTheAccountYou"),
                body: T("pages.apps.chat.ChatEndpointSetup.anObservedExternalAccount", { agentName, freshConversationInstruction, product: "Paperclip" }),
              }
            : {
                tone: "info" as const,
                title: T("pages.apps.chat.ChatEndpointSetup.unlinkedIdentityDetected"),
                body: T("pages.apps.chat.ChatEndpointSetup.anUnlinkedAccountIs", { freshConversationInstruction }),
              }
          : null;
  const providerBotUsername = botUsername?.replace(/^@/, "");
  const normalizedBotUsername =
    provider === "github"
      ? providerBotUsername?.replace(/\[bot\]$/i, "")
      : providerBotUsername;
  const botMention = normalizedBotUsername
    ? `@${normalizedBotUsername}`
    : (botLabel ?? agentName);
  const slackTestMessage = slackAccount?.status === "linked" ? T("pages.apps.chat.ChatEndpointSetup.youThere") : T("pages.apps.chat.ChatEndpointSetup.valueYouThere", { value: botMention.startsWith("@") ? botMention : `@${botMention}` });
  const instructions =
    provider === "imessage-photon" ? [
      photonAllocation === "shared" ? T("pages.apps.chat.ChatEndpointSetup.inYourPhotonProject") : T("pages.apps.chat.ChatEndpointSetup.openAppleMessagesAnd", { value: botUsername ?? botLabel ?? "the dedicated number" }),
      T("pages.apps.chat.ChatEndpointSetup.linkTheDiscoveredSender", { product: "Paperclip" }),
      T("pages.apps.chat.ChatEndpointSetup.waitForTheAgent"),
      ...(photonAllocation === "shared" ? [T("pages.apps.chat.ChatEndpointSetup.thisProCompatibleChannel")] : [T("pages.apps.chat.ChatEndpointSetup.forAGroupAdd")]),
    ] : provider === "discord"
      ? [
          T("pages.apps.chat.ChatEndpointSetup.openATextChannel"),
          T("pages.apps.chat.ChatEndpointSetup.mentionBotmentionInA", { botMention }),
          T("pages.apps.chat.ChatEndpointSetup.replyOnceInsideAgentname", { agentName }),
        ]
      : provider === "telegram"
        ? [
            T("pages.apps.chat.ChatEndpointSetup.openTheBotS"),
            T("pages.apps.chat.ChatEndpointSetup.tapStart"),
            T("pages.apps.chat.ChatEndpointSetup.sendHelpMeTest"),
          ]
        : provider === "github"
          ? [
              T("pages.apps.chat.ChatEndpointSetup.openAnInstalledIssue"),
              T("pages.apps.chat.ChatEndpointSetup.mentionBotmentionInA2", { botMention }),
              T("pages.apps.chat.ChatEndpointSetup.addAnotherCommentTo"),
            ]
          : provider === "microsoft-teams"
            ? [
                T("pages.apps.chat.ChatEndpointSetup.openAnInstalledChannel"),
                T("pages.apps.chat.ChatEndpointSetup.mentionBotmentionInThe", { botMention }),
                T("pages.apps.chat.ChatEndpointSetup.replyOnceBeneathThe"),
              ]
            : [
                T("pages.apps.chat.ChatEndpointSetup.openAChannelAnd", { botMention }),
                T("pages.apps.chat.ChatEndpointSetup.mentionBotmentionInA3", { botMention }),
                T("pages.apps.chat.ChatEndpointSetup.replyOnceInAgentname", { agentName }),
              ];
  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold">
          {T("pages.apps.chat.ChatEndpointSetup.tryAgentnameIn", { agentName })} {providerNames[provider]}
        </h1>
        {provider !== "slack" && <p className="mt-1 text-sm text-muted-foreground">
          {T("pages.apps.chat.ChatEndpointSetup.completeThisRealConversation")}
        </p>}
      </div>
      {provider !== "slack" && (!principalsLoaded || guestIsolationState === "loading") &&
      !principalsFailed ? (
        <p role="status" className="text-sm text-muted-foreground">
          {T("pages.apps.chat.ChatEndpointSetup.checkingIdentityAndGuest")}
        </p>
      ) : null}
      {identityGuidance ? (
        <div
          role={identityGuidance.tone === "warning" ? "alert" : "status"}
          className={
            identityGuidance.tone === "warning"
              ? "rounded-lg border border-destructive/30 bg-destructive/10 p-4 text-sm"
              : "rounded-lg border border-border bg-muted/30 p-4 text-sm"
          }
        >
          <h2 className="font-medium">{identityGuidance.title}</h2>
          <p className="mt-1 text-muted-foreground">{identityGuidance.body}</p>
          <Button
            className="mt-3"
            size="sm"
            variant="outline"
            onClick={onOpenAccess}
          >
            {T("pages.apps.chat.ChatEndpointSetup.reviewIdentityAccess")}
          </Button>
        </div>
      ) : null}
      {provider === "imessage-photon" && botUsername && <div className="space-y-2"><Button variant="outline" onClick={() => { void copyTextToClipboard(botUsername).then(() => { setNumberCopied(true); setCopyError(null); }, () => setCopyError(T("pages.apps.chat.ChatEndpointSetup.couldNotCopyThe"))); }}>{numberCopied ? T("pages.apps.chat.ChatEndpointSetup.numberCopied") : T("pages.apps.chat.ChatEndpointSetup.copyBotusername", { botUsername })}</Button>{copyError && <p role="alert" className="text-sm text-destructive">{copyError}</p>}</div>}
      {provider === "slack" ? (
        <>
          <ol className="list-decimal space-y-4 pl-5 text-sm">
            <li>{slackAccount?.status === "linked" ? <Button asChild variant="outline"><a href={providerUrl ?? "https://app.slack.com"} target="_blank" rel="noopener noreferrer">{slackAccount.dmChannelId ? T("pages.apps.chat.ChatEndpointSetup.openYourSlackDm") : T("pages.apps.chat.ChatEndpointSetup.openSlack")}<ExternalLink /></a></Button> : <>{T("pages.apps.chat.ChatEndpointSetup.openAChannelAnd", { botMention })}</>}</li>
            <li>
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border p-3">
                <code>{slackTestMessage}</code>
                <Button size="sm" variant="ghost" onClick={() => {
                  void copyTextToClipboard(slackTestMessage).then(() => { setCommandCopied(true); setCommandCopyError(false); }, () => setCommandCopyError(true));
                }}><Copy className="size-4" />{commandCopied ? T("pages.apps.chat.ChatEndpointSetup.copied") : T("pages.apps.chat.ChatEndpointSetup.copyMessage")}</Button>
              </div>
              {slackAccount?.status !== "linked" && <p className="mt-2 text-muted-foreground">{T("pages.apps.chat.ChatEndpointSetup.selectTheBotFrom")}</p>}
            </li>
            <li>{T("pages.apps.chat.ChatEndpointSetup.continueTheConversationIn")}</li>
          </ol>
          {commandCopyError && <p role="alert" className="text-sm text-destructive">{T("pages.apps.chat.ChatEndpointSetup.couldnTCopySelect2")}</p>}
          <SetupWizardFooter onSaveExit={onSaveExit} disabled={pending}>
            <Button disabled={pending} onClick={onTest}>{pending && <Loader2 className="size-4 animate-spin" />}{T("pages.apps.chat.ChatEndpointSetup.done")}</Button>
          </SetupWizardFooter>
        </>
      ) : <>
      <ol className="list-decimal space-y-2 pl-5 text-sm">
        {instructions.map((item) => <li key={item}>{item}</li>)}
      </ol>
      <div className="flex flex-wrap gap-2">
        {providerUrl && (
          <Button asChild variant="outline">
            <a href={providerUrl} target="_blank" rel="noopener noreferrer">
              {T("pages.apps.chat.ChatEndpointSetup.open")} {providerNames[provider]} <ExternalLink />
            </a>
          </Button>
        )}
        <Button disabled={pending} onClick={onTest}>
          {pending && <Loader2 className="h-4 w-4 animate-spin" />}
          {T("pages.apps.chat.ChatEndpointSetup.iVeSentThe")}
        </Button>
      </div>
      </>}
    </div>
  );
}
