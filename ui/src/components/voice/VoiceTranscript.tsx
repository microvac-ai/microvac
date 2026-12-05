import type { VoiceTranscriptEntry } from "@/lib/voice-transcript";
import { ANALYTICS_MASK_CLASS } from "@/lib/analytics/privacy";
import { cn } from "@/lib/utils";
import { t as T } from "@/i18n";

export interface VoiceTranscriptProps {
  entries: readonly VoiceTranscriptEntry[];
  agentName: string;
  unavailable?: boolean;
}

/** Announcements belong to the session controller, once per final segment. */
export function VoiceTranscript({ entries, agentName, unavailable = false }: VoiceTranscriptProps) {
  if (unavailable) return <p className="text-sm text-muted-foreground">{T("components.voice.VoiceTranscript.theTranscriptIsUnavailable")}</p>;
  if (!entries.length) return <p className="text-sm text-muted-foreground">{T("components.voice.VoiceTranscript.yourConversationWillAppear")}</p>;
  return (
    <ol aria-label={T("components.voice.VoiceTranscript.conversationTranscript")} aria-live="off" className={cn("flex min-w-0 flex-col gap-4", ANALYTICS_MASK_CLASS)}>
      {entries.map((entry) => (
        <li key={entry.id} className="flex min-w-0 flex-col gap-1">
          <span className="text-xs font-medium text-muted-foreground break-words">
            {entry.source === "user" ? T("components.voice.VoiceTranscript.you") : entry.source === "application" ? T("components.voice.VoiceTranscript.product", { product: "Paperclip" }) : agentName}
            {!entry.final && !entry.interrupted && <span> {T("components.voice.VoiceTranscript.speaking")}</span>}
            {entry.interrupted && <span> {T("components.voice.VoiceTranscript.interrupted")}</span>}
          </span>
          <p className="whitespace-pre-wrap break-words text-sm">{entry.text}</p>
        </li>
      ))}
    </ol>
  );
}
