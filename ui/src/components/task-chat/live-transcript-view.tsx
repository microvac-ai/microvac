import { createContext, useContext, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { t as T } from "@/i18n";

/**
 * Compact / detailed view of a live transcript (see docs/microvac/GLOSSARY.md).
 *
 * Compact is the default rendering: one rolling activity row per phase, with
 * history expandable by hand. Detailed opens every step: each activity group's
 * history and each tool call's input and result. The choice is not
 * remembered: a page visit and every new run start compact.
 */
const TaskChatDetailedViewContext = createContext(false);

/** True while the live transcript around this row is in the detailed view. */
export function useTaskChatDetailedView(): boolean {
  return useContext(TaskChatDetailedViewContext);
}

/** Detailed-view state scoped to one run: a new run id resets it to compact. */
export function useLiveTranscriptDetail(runId: string | null | undefined): [boolean, (detailed: boolean) => void] {
  const [state, setState] = useState<{ runId: string | null; detailed: boolean }>({ runId: null, detailed: false });
  const current = runId ?? null;
  const detailed = state.runId === current && state.detailed;
  return [detailed, (next) => setState({ runId: current, detailed: next })];
}

export function TaskChatLiveViewToggle({
  detailed,
  onChange,
}: {
  detailed: boolean;
  onChange: (detailed: boolean) => void;
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="xs"
      className="ml-auto text-muted-foreground"
      data-testid="task-chat-live-view-toggle"
      aria-pressed={detailed}
      onClick={() => onChange(!detailed)}
    >
      {detailed
        ? T("components.TaskChatThread.compactView")
        : T("components.TaskChatThread.detailedView")}
    </Button>
  );
}

/**
 * Live transcript of one run with its view toggle. `header` receives the
 * toggle (null when no run streams) to place next to the status pill; the
 * children render in the chosen view.
 */
export function TaskChatLiveTranscript({
  runId,
  header,
  children,
}: {
  runId: string | null | undefined;
  header: (toggle: ReactNode) => ReactNode;
  children: ReactNode;
}) {
  const [detailed, setDetailed] = useLiveTranscriptDetail(runId);
  const toggle = runId ? <TaskChatLiveViewToggle detailed={detailed} onChange={setDetailed} /> : null;
  return (
    <TaskChatDetailedViewContext.Provider value={Boolean(runId) && detailed}>
      {header(toggle)}
      {children}
    </TaskChatDetailedViewContext.Provider>
  );
}
