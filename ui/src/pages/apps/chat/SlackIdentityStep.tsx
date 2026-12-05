import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Copy, ExternalLink, Loader2 } from "lucide-react";
import { authApi } from "@/api/auth";
import { healthApi } from "@/api/health";
import { chatEndpointsApi } from "@/api/chatEndpoints";
import { Button } from "@/components/ui/button";
import { useQueryView } from "@/components/QueryView";
import { copyTextToClipboard } from "@/lib/clipboard";
import { queryKeys } from "@/lib/queryKeys";
import { ANALYTICS_MASK_CLASS } from "@/lib/analytics/privacy";
import { cn } from "@/lib/utils";
import { t as T } from "@/i18n";

export function SlackIdentityStep({ endpointId, command, testStartedAt, onConnected, onSaveExit }: {
  endpointId: string;
  command: string;
  testStartedAt?: string | null;
  onConnected: () => void;
  onSaveExit: () => void;
}) {
  const client = useQueryClient();
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState(false);
  const session = useQuery({ queryKey: queryKeys.auth.session, queryFn: authApi.getSession });
  const sessionView = useQueryView(session);
  const health = useQuery({ queryKey: queryKeys.health, queryFn: healthApi.get });
  const healthView = useQueryView(health);
  const identities = useQuery({
    queryKey: queryKeys.chatEndpoints.principals(endpointId),
    queryFn: () => chatEndpointsApi.listPrincipals(endpointId),
    refetchInterval: 1_500,
  });
  const identitiesView = useQueryView(identities);
  const local = health.data?.deploymentMode === "local_trusted";
  const userId = local ? "local-board" : session.data?.user.id;
  const userLabel = local ? T("pages.apps.chat.SlackIdentityStep.localBoard") : session.data?.user.name || session.data?.user.email;
  const candidates = (identities.data ?? []).filter((identity) => identity.lastConnectAt &&
    (!testStartedAt || Date.parse(identity.lastConnectAt) >= Date.parse(testStartedAt)));
  const linkedToMe = candidates.some((identity) => identity.status === "linked" && identity.paperclipUserId === userId);
  const connectCommand = `${command} connect`;
  const link = useMutation({
    mutationFn: async (principalId: string) => {
      const { confirmationUrl } = await chatEndpointsApi.createLinkIntent(endpointId, principalId);
      const token = new URL(confirmationUrl, window.location.origin).searchParams.get("token");
      if (!token) throw new Error(T("pages.apps.chat.SlackIdentityStep.couldNotCreateThe"));
      await chatEndpointsApi.confirmIdentityLink(token);
    },
    onSuccess: () => client.invalidateQueries({ queryKey: queryKeys.chatEndpoints.principals(endpointId) }),
  });

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold">{T("pages.apps.chat.SlackIdentityStep.connectYourSlackAccount")}</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {T("pages.apps.chat.SlackIdentityStep.sendThisCommandIn")}
        </p>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border p-3">
        <code className="text-sm">{connectCommand}</code>
        <Button variant="ghost" size="sm" onClick={() => {
          void copyTextToClipboard(connectCommand).then(() => { setCopied(true); setCopyError(false); }, () => setCopyError(true));
        }}><Copy className="size-4" />{copied ? T("pages.apps.chat.SlackIdentityStep.copied") : T("pages.apps.chat.SlackIdentityStep.copyCommand")}</Button>
      </div>
      {copyError && <p role="alert" className="text-sm text-destructive">{T("pages.apps.chat.SlackIdentityStep.couldnTCopyThe")}</p>}
      <p className="text-sm">
        <a href="https://app.slack.com/" target="_blank" rel="noopener noreferrer" className="underline underline-offset-4">{T("pages.apps.chat.SlackIdentityStep.openSlack")} <ExternalLink className="inline size-3" /></a>{T("pages.apps.chat.SlackIdentityStep.sendTheCommandIn")}
      </p>
      {identitiesView.kind === "error" ? (
        <p role="alert" className="text-sm text-destructive">{T("pages.apps.chat.SlackIdentityStep.couldnTCheckFor")}</p>
      ) : candidates.length === 0 ? (
        <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" />{T("pages.apps.chat.SlackIdentityStep.waitingForYourConnect")}</p>
      ) : (
        <div className={`space-y-3 rounded-lg border p-4 ${linkedToMe
          ? "border-(--status-task-done)/30 bg-(--status-task-done)/10"
          : "border-(--status-task-todo)/30 bg-(--status-task-todo)/10"}`}>
          <p className="text-sm">{T("pages.apps.chat.SlackIdentityStep.chooseYourSlackAccount")} <strong>{userLabel ?? T("pages.apps.chat.SlackIdentityStep.yourProductAccount", { product: "Paperclip" })}</strong>{T("pages.apps.chat.SlackIdentityStep.onlyConfirmAnAccount", { product: "Paperclip" })}</p>
          {candidates.map((identity) => {
            const mine = identity.status === "linked" && identity.paperclipUserId === userId;
            return (
              <div key={identity.principalId} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border p-3">
                <div className={cn("min-w-0", ANALYTICS_MASK_CLASS)}>
                  <p className="text-sm font-medium">{identity.externalLabel}</p>
                  <p className="text-xs text-muted-foreground">{identity.externalDetail}</p>
                </div>
                {mine ? <p role="status" className="flex items-center gap-2 text-sm"><CheckCircle2 className="size-4 text-(--status-task-done)" />{T("pages.apps.chat.SlackIdentityStep.linkedToYou")}</p>
                  : identity.status === "linked" ? <p className="text-sm text-muted-foreground">{T("pages.apps.chat.SlackIdentityStep.linkedTo")} {identity.paperclipUserLabel ?? T("pages.apps.chat.SlackIdentityStep.anotherProductAccount", { product: "Paperclip" })}</p>
                  : <Button variant="outline" disabled={!userId || link.isPending} onClick={() => link.mutate(identity.principalId)} aria-label={T("pages.apps.chat.SlackIdentityStep.linkExternallabelToMy", { externalLabel: identity.externalLabel, product: "Paperclip" })}>
                    {link.isPending && link.variables === identity.principalId && <Loader2 className="size-4 animate-spin" />}{T("pages.apps.chat.SlackIdentityStep.thisIsMySlack")}
                  </Button>}
              </div>
            );
          })}
        </div>
      )}
      {!userId && !session.isPending && !health.isPending && sessionView.kind !== "reconnecting" && healthView.kind !== "reconnecting" && <p role="alert" className="text-sm text-destructive">{T("pages.apps.chat.SlackIdentityStep.signInToProduct", { product: "Paperclip" })}</p>}
      {link.error ? <p role="alert" className="text-sm text-destructive">{T("pages.apps.chat.SlackIdentityStep.couldnTLinkYour")}</p> : null}
      <div className="flex items-center justify-between gap-3">
        <Button variant="ghost" className="text-muted-foreground" onClick={onSaveExit}>{T("pages.apps.chat.SlackIdentityStep.saveExit")}</Button>
        {linkedToMe && <Button onClick={onConnected}>{T("pages.apps.chat.SlackIdentityStep.continueToMessageTest")}</Button>}
      </div>
    </div>
  );
}
