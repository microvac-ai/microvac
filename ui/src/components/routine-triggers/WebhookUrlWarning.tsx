import { InlineBanner } from "@/components/InlineBanner";
import { webhookUrlWarningReason } from "@/lib/webhook-url-warning";
import { t as T } from "@/i18n";

const warnings = {
  loopback: {
    get title() { return T("components.routineTriggers.WebhookUrlWarning.otherAppsCanT"); },
    get message() { return T("components.routineTriggers.WebhookUrlWarning.thisAddressPointsBack", { product: "Paperclip" }); },
  },
  private: {
    get title() { return T("components.routineTriggers.WebhookUrlWarning.thisWebhookUrlAppears"); },
    get message() { return T("components.routineTriggers.WebhookUrlWarning.onlySendersWithAccess"); },
  },
  tailscale: {
    get title() { return T("components.routineTriggers.WebhookUrlWarning.thisTailscaleUrlMay"); },
    get message() { return T("components.routineTriggers.WebhookUrlWarning.tailscaleServeIsPrivate"); },
  },
  https: {
    get title() { return T("components.routineTriggers.WebhookUrlWarning.useHttpsForWebhooks"); },
    get message() { return T("components.routineTriggers.WebhookUrlWarning.thisUrlUsesHttp"); },
  },
  invalid: {
    get title() { return T("components.routineTriggers.WebhookUrlWarning.checkTheWebhookUrl"); },
    get message() { return T("components.routineTriggers.WebhookUrlWarning.thisIsNotA"); },
  },
};

export function WebhookUrlWarning({ url }: { url: string }) {
  const reason = webhookUrlWarningReason(url);
  if (!reason) return null;
  const warning = warnings[reason];
  return <InlineBanner tone="warning" title={warning.title}>
    <div className="space-y-2">
      <p>{warning.message}</p>
      <p>{T("components.routineTriggers.WebhookUrlWarning.youCanContinueFor")}</p>
      <a className="underline underline-offset-4" href="https://docs.paperclip.ing/reference/deploy/https/" target="_blank" rel="noopener noreferrer">{T("components.routineTriggers.WebhookUrlWarning.learnHowToSet")}</a>
    </div>
  </InlineBanner>;
}
