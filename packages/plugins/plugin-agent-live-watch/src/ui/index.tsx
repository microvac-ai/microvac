import type { PluginDetailTabProps } from "@paperclipai/plugin-sdk/ui";
import { useAgentRunWatch, type PluginAgentRunWatchResult } from "@paperclipai/plugin-sdk/ui";

const EMPTY_STATE_LABEL = "No agent run is currently executing this issue.";

function EmptyState() {
  return (
    <div className="border border-dashed border-border bg-background px-4 py-6 text-center text-sm text-muted-foreground">
      {EMPTY_STATE_LABEL}
    </div>
  );
}

function AccessLostState() {
  return (
    <div className="border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm" role="alert">
      <div className="font-medium text-foreground">Access to this run was lost.</div>
      <div className="mt-1 text-muted-foreground">The live view has closed.</div>
    </div>
  );
}

function ErrorState({ message }: { message: string }) {
  return (
    <div className="border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm" role="alert">
      <div className="font-medium text-foreground">Unable to load the live run.</div>
      <div className="mt-1 text-muted-foreground">{message}</div>
    </div>
  );
}

function ConnectingState() {
  return (
    <div className="border border-dashed border-border bg-background px-4 py-6 text-center text-sm text-muted-foreground">
      Connecting to the live run…
    </div>
  );
}

function renderEventText(event: Record<string, unknown>): string {
  if (typeof event.text === "string") return event.text;
  if (typeof event.content === "string") return event.content;
  try {
    return JSON.stringify(event);
  } catch {
    return String(event);
  }
}

export function eventKey(event: Record<string, unknown>, index: number): string {
  if (typeof event.id === "string") return event.id;
  if (typeof event.seq === "number") return String(event.seq);
  return String(index);
}

function EventList({ events }: { events: Array<Record<string, unknown>> }) {
  if (events.length === 0) {
    return (
      <div className="px-1 py-6 text-center text-sm text-muted-foreground">
        Waiting for the agent's first output…
      </div>
    );
  }
  return (
    <div className="space-y-2">
      {events.map((event, index) => (
        <pre
          key={eventKey(event, index)}
          className="whitespace-pre-wrap break-words border border-border bg-background px-3 py-2 font-mono text-xs"
        >
          {renderEventText(event)}
        </pre>
      ))}
    </div>
  );
}

/**
 * Derive the panel's presentational state from the hook result, as a pure
 * function so it can be unit tested without the live SDK bridge.
 */
export type LiveRunPanelState =
  | { kind: "idle" }
  | { kind: "connecting" }
  | { kind: "accessLost" }
  | { kind: "error"; message: string }
  | { kind: "live"; events: Array<Record<string, unknown>> };

export function deriveLiveRunPanelState(watch: PluginAgentRunWatchResult): LiveRunPanelState {
  if (watch.accessLost) return { kind: "accessLost" };
  if (!watch.running) return { kind: "idle" };
  if (watch.error) return { kind: "error", message: watch.error };
  if (!watch.hydrated) return { kind: "connecting" };
  return { kind: "live", events: watch.events };
}

export function IssueLiveRunTab({ context }: PluginDetailTabProps) {
  const watch = useAgentRunWatch(context.entityType === "issue" ? context.entityId : null);
  const state = deriveLiveRunPanelState(watch);

  switch (state.kind) {
    case "idle":
      return <EmptyState />;
    case "accessLost":
      return <AccessLostState />;
    case "error":
      return <ErrorState message={state.message} />;
    case "connecting":
      return <ConnectingState />;
    case "live":
      return <EventList events={state.events} />;
  }
}
