import { t as T } from "@/i18n";
import type { ProviderTraceMetadata } from "@paperclipai/shared";
import { Bug, CircleOff } from "lucide-react";
import { cn } from "@/lib/utils";

export function runRequestedProviderTrace(
  contextSnapshot: Record<string, unknown> | null | undefined,
) {
  if (!contextSnapshot) return false;
  const debug = contextSnapshot.debug;
  return (
    typeof debug === "object" &&
    debug !== null &&
    !Array.isArray(debug) &&
    (debug as Record<string, unknown>).providerTrace === "raw"
  );
}

export function ProviderTraceStatusBadge({
  trace,
  requested = false,
  showOff = false,
  className,
}: {
  trace?: ProviderTraceMetadata | null;
  requested?: boolean;
  showOff?: boolean;
  className?: string;
}) {
  const status = trace?.status;
  const expired = trace
    ? new Date(trace.expiresAt).getTime() <= Date.now()
    : false;
  const label = expired
    ? T("components.ProviderTraceStatusBadge.traceExpired")
    : status === "capturing"
      ? T("components.ProviderTraceStatusBadge.rawTracingEnabled")
      : status === "complete"
        ? T("components.ProviderTraceStatusBadge.traceCaptured")
        : status === "incomplete"
          ? T("components.ProviderTraceStatusBadge.traceIncomplete")
          : status === "truncated"
            ? T("components.ProviderTraceStatusBadge.traceTruncated")
            : status === "expired"
              ? T("components.ProviderTraceStatusBadge.traceExpired")
              : status === "deleted"
                ? T("components.ProviderTraceStatusBadge.traceDeleted")
                : requested
                  ? T("components.ProviderTraceStatusBadge.traceRequested")
                  : showOff
                    ? T("components.ProviderTraceStatusBadge.traceOff")
                    : null;
  if (!label) return null;
  const warning =
    status === "incomplete" ||
    status === "truncated" ||
    status === "expired" ||
    status === "deleted" ||
    expired;
  const Icon = label === "Trace off" ? CircleOff : Bug;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-(length:--text-micro) font-medium",
        label === "Trace off" || label === "Trace deleted" || label === "Trace expired"
          ? "border-border bg-background text-muted-foreground"
          : warning
            ? "border-red-500/30 bg-red-500/10 text-red-700 dark:text-red-300"
            : "border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-200",
        className,
      )}
      title={
        trace
          ? T("components.ProviderTraceStatusBadge.framecountFramesBytecountBytes", { frameCount: trace.frameCount, byteCount: trace.byteCount, value: new Date(trace.expiresAt).toLocaleString() })
          : requested
            ? T("components.ProviderTraceStatusBadge.thisRunRequestedSensitive")
            : T("components.ProviderTraceStatusBadge.rawProviderFrameCapture")
      }
    >
      <Icon className="h-3 w-3" />
      {label}
    </span>
  );
}
