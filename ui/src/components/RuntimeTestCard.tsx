import { t as T } from "@/i18n";
import {
  CircleCheck,
  CircleAlert,
  Loader2,
  Play,
  ChevronRight,
} from "lucide-react";
import type { AdapterEnvironmentTestResult } from "@paperclipai/shared";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
export type TestState = "idle" | "running" | "pass" | "fail";

const copy = {
  idle: {
    get title() { return T("components.RuntimeTestCard.testYourAgent"); },
    get description() { return T("components.RuntimeTestCard.checkThatYourRuntime"); },
    get action() { return T("components.RuntimeTestCard.runTest"); },
  },
  running: {
    get title() { return T("components.RuntimeTestCard.testingConnection"); },
    get description() { return T("components.RuntimeTestCard.checkingTheRuntimeAnd"); },
    get action() { return T("components.RuntimeTestCard.testing"); },
  },
  pass: {
    get title() { return T("components.RuntimeTestCard.connectionSuccessful"); },
    get description() { return T("components.RuntimeTestCard.yourRuntimeChecksPassed"); },
    get action() { return T("components.RuntimeTestCard.testAgain"); },
  },
  warn: {
    get title() { return T("components.RuntimeTestCard.connectionNeedsAttention"); },
    get description() { return T("components.RuntimeTestCard.reviewTheTestDetails"); },
    get action() { return T("components.RuntimeTestCard.testAgain"); },
  },
  fail: {
    get title() { return T("components.RuntimeTestCard.couldnTConnect"); },
    get description() { return T("components.RuntimeTestCard.checkYourModelAnd"); },
    get action() { return T("components.RuntimeTestCard.retryTest"); },
  },
} as const;

const prerequisiteCopy = {
  idle: { get title() { return T("components.RuntimeTestCard.checkPrerequisites"); }, get description() { return T("components.RuntimeTestCard.checkInstanceSettingsAnd"); }, get action() { return T("components.RuntimeTestCard.checkSetup"); } },
  running: { get title() { return T("components.RuntimeTestCard.checkingPrerequisites"); }, get description() { return T("components.RuntimeTestCard.checkingInstanceSettingsAnd"); }, get action() { return T("components.RuntimeTestCard.checking"); } },
  pass: { get title() { return T("components.RuntimeTestCard.setupChecksPassed"); }, get description() { return T("components.RuntimeTestCard.reviewTheSetupDetails"); }, get action() { return T("components.RuntimeTestCard.checkAgain"); } },
  warn: { get title() { return T("components.RuntimeTestCard.pairingRequired"); }, get description() { return T("components.RuntimeTestCard.createThisAgentThen"); }, get action() { return T("components.RuntimeTestCard.checkAgain"); } },
  fail: { get title() { return T("components.RuntimeTestCard.prerequisiteCheckFailed"); }, get description() { return T("components.RuntimeTestCard.reviewTheSetupDetails2"); }, get action() { return T("components.RuntimeTestCard.retryCheck"); } },
} as const;

export function RuntimeTestCard({
  state,
  result,
  error,
  onTest,
  disabled = false,
  variant = "connection",
  metadataOnly = false,
  tone = "card",
}: {
  state: TestState | "warn";
  result: AdapterEnvironmentTestResult | null;
  error?: string | null;
  onTest: () => void;
  disabled?: boolean;
  variant?: "connection" | "prerequisites";
  metadataOnly?: boolean;
  tone?: "card" | "tile";
}) {
  const missingRuntime = state === "fail"
    ? result?.checks.find(check => check.code === "acpx_runtime_package_missing")
    : undefined;
  const content = missingRuntime
    ? { ...copy.fail, title: T("components.RuntimeTestCard.runtimeMissing"), description: missingRuntime.message }
    : (variant === "prerequisites" ? prerequisiteCopy : copy)[state];
  const description = metadataOnly && state === "idle"
    ? T("components.RuntimeTestCard.verifyYourSavedToken")
    : metadataOnly && state === "running"
      ? T("components.RuntimeTestCard.checkingTheSavedToken")
      : content.description;
  const Icon =
    state === "running"
      ? Loader2
      : state === "pass"
        ? CircleCheck
        : state === "fail" || state === "warn"
          ? CircleAlert
          : Play;
  return (
    <section
      aria-label={T("components.RuntimeTestCard.runtimeTest")}
      data-agent-tile={tone === "tile" ? "" : undefined}
      className={tone === "tile" ? "rounded-lg bg-(--agent-detail-tile)" : "rounded-lg border border-border bg-card"}
    >
      <div className={cn("flex items-start gap-3 sm:items-center", tone === "tile" ? "p-(--agent-detail-module-inset)" : "p-4")}>
        <span
          aria-hidden="true"
          className={cn(
            "flex size-9 shrink-0 items-center justify-center rounded-full bg-muted",
            state === "pass"
              ? "text-green-600 dark:text-green-400"
              : state === "fail"
                ? "text-destructive"
                : "text-muted-foreground",
          )}
        >
          <Icon
            className={cn(
              "size-4",
              state === "running" && "animate-spin motion-reduce:animate-none",
            )}
          />
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div
            role={state === "fail" ? "alert" : "status"}
            aria-atomic="true"
            className="min-w-0 space-y-1"
          >
            <h3 className="text-sm font-medium">{content.title}</h3>
            <p className="text-xs leading-relaxed text-muted-foreground">
              {state === "fail" && error ? error : description}
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="shrink-0 self-start sm:self-center"
            disabled={disabled || state === "running"}
            onClick={onTest}
          >
            {content.action}
          </Button>
        </div>
      </div>
      {result && result.checks.length > 0 && (
        <details
          key={`${state}:${result.testedAt}`}
          className="group border-t border-border"
        >
          <summary className="flex cursor-pointer list-none items-center gap-1.5 px-4 py-2.5 text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
            <ChevronRight
              aria-hidden="true"
              className="size-3 transition-transform group-open:rotate-90"
            />
            {T("components.RuntimeTestCard.testDetails")}
          </summary>
          <ul className="space-y-3 px-4 pb-4">
            {result.checks.map((check) => (
              <li
                key={check.code}
                className="flex gap-2 text-xs leading-relaxed"
              >
                {check.level === "error" || check.level === "warn" ? (
                  <CircleAlert
                    aria-hidden="true"
                    className="mt-0.5 size-3.5 shrink-0 text-destructive"
                  />
                ) : (
                  <CircleCheck
                    aria-hidden="true"
                    className="mt-0.5 size-3.5 shrink-0 text-muted-foreground"
                  />
                )}
                <div className="min-w-0 space-y-1">
                  <p className="break-words text-foreground">{check.message}</p>
                  {check.detail && (
                    <p className="break-all text-muted-foreground">
                      {check.detail}
                    </p>
                  )}
                  {check.hint && (
                    <p className="text-muted-foreground">{check.hint}</p>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
