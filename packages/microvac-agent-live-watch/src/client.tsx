/**
 * Client face of the `agent-live-watch` plugin: a "Live" toggle in the
 * conversation view of an issue (`paperclip.taskDetailView`), which shows or
 * hides a panel of the running agent's live output (MON-1233).
 *
 * Reuses `useAgentRunWatch` (Microvac UI 1.7.0+), itself built on the host's
 * existing live-transcript subscription — same WebSocket channel, visibility
 * and redaction as native run transcripts. No new transport; the toggle
 * drives the hook's own `enabled` flag, so closing the panel unsubscribes.
 */
import { useState } from "react";
import { Badge, Button, cn, useAgentRunWatch } from "@microvac/ui";
import { useT } from "./i18n.js";

export const name = "@microvac/plugin-agent-live-watch";
export const inject = ["slots"];

/** `paperclipSlotKey("taskDetailView")` in `ui/src/microvac/kernel/paperclip-slots.tsx`. */
export const TASK_DETAIL_VIEW_SLOT = "paperclip.taskDetailView";

export interface SlotContext {
  companyId?: string | null;
  entityId?: string | null;
  entityType?: string | null;
}

interface SlotOwner {
  context?: SlotContext;
}

interface AgentLiveWatchClientContext {
  slots: {
    register(options: { name: string; id: string }, component: (props: SlotOwner) => unknown): () => void;
  };
  effect(start: () => () => void, label?: string): unknown;
}

function eventText(event: Record<string, unknown>): string {
  if (typeof event.text === "string") return event.text;
  if (typeof event.message === "string") return event.message;
  return JSON.stringify(event);
}

/** Renders the Live toggle and panel on an issue's conversation view only. */
export function AgentLiveWatchOccupant(props: SlotOwner) {
  const context = props.context;
  const t = useT();
  const [open, setOpen] = useState(false);
  const issueId = context?.entityType === "issue" ? (context.entityId ?? null) : null;
  const watch = useAgentRunWatch(issueId, { companyId: context?.companyId ?? undefined, enabled: open });

  if (!issueId) return null;

  return (
    <div className="agent-live-watch">
      <Button
        type="button"
        aria-pressed={open}
        onClick={() => setOpen((current) => !current)}
        className={cn("agent-live-watch-toggle")}
      >
        <Badge data-live={open && watch.connected ? "on" : "off"}>{open ? t("toggle.close") : t("toggle.open")}</Badge>
      </Button>
      {open ? (
        <div className="agent-live-watch-panel" role="log" aria-label={t("panel.title")}>
          {watch.accessLost ? (
            <p>{t("panel.accessLost")}</p>
          ) : !watch.running ? (
            <p>{t("panel.noRun")}</p>
          ) : watch.events.length === 0 ? (
            <p>{t("panel.empty")}</p>
          ) : (
            <ul>
              {watch.events.map((event, index) => (
                <li key={index}>{eventText(event)}</li>
              ))}
            </ul>
          )}
        </div>
      ) : null}
    </div>
  );
}

export function apply(ctx: AgentLiveWatchClientContext) {
  ctx.effect(
    () => ctx.slots.register({ name: TASK_DETAIL_VIEW_SLOT, id: name }, AgentLiveWatchOccupant),
    "agent-live-watch: conversation live panel",
  );
}
