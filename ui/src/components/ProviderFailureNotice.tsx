import { t as T } from "@/i18n";
import type { ReactNode } from "react";
import type { ProviderFailure } from "@paperclipai/shared";
import { InlineBanner } from "./InlineBanner";

const labels: Record<ProviderFailure["category"], string> = {
  get rate_limit() { return T("components.ProviderFailureNotice.rateLimitReached"); }, get quota_exhausted() { return T("components.ProviderFailureNotice.usageAllowanceExhausted"); },
  get authentication() { return T("components.ProviderFailureNotice.authenticationFailed"); }, get permission() { return T("components.ProviderFailureNotice.accessDenied"); },
  get model_unavailable() { return T("components.ProviderFailureNotice.modelUnavailable"); }, get invalid_request() { return T("components.ProviderFailureNotice.requestRejected"); },
  get overloaded() { return T("components.ProviderFailureNotice.providerAtCapacity"); }, get timeout() { return T("components.ProviderFailureNotice.providerTimedOut"); }, get unknown() { return T("components.ProviderFailureNotice.providerError"); },
};

export function ProviderFailureNotice({ failure, actions, children, className }: {
  failure: ProviderFailure; actions?: ReactNode; children?: ReactNode; className?: string;
}) {
  const provider = ({ anthropic: "Claude", openai: "OpenAI", antigravity: "Google Antigravity", google: "Google", sandbox: "Sandbox provider" } as Record<string, string>)[failure.provider] ?? failure.provider;
  return (
    <InlineBanner tone="danger" title={`${provider}: ${labels[failure.category]}`} actions={actions} className={className}>
      <div className="flex flex-col gap-2">
        <p className="whitespace-pre-wrap break-words">{failure.message}</p>
        <p className="text-xs text-muted-foreground">
          {/* Provider codes and HTTP statuses stay in the run's diagnostics, not in front of people. */}
          {failure.phase === "startup" ? T("components.ProviderFailureNotice.failedBeforeWorkStarted") : T("components.ProviderFailureNotice.failedDuringWork")}
        </p>
        {failure.requestId && <p className="font-mono text-xs text-muted-foreground">{T("components.ProviderFailureNotice.request")} {failure.requestId}</p>}
        {children}
      </div>
    </InlineBanner>
  );
}
