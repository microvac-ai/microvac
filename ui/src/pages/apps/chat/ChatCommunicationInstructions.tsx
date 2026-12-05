import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { describeError } from "@/api/errors";
import { t as T } from "@/i18n";

export function ChatCommunicationInstructions({ value, onSave }: {
  value: string;
  onSave: (instructions: string) => Promise<void>;
}) {
  const id = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const text = draft ?? value;
  const dirty = text.trim() !== value;
  return (
    <form className="space-y-3" aria-labelledby={`${id}-label`} onSubmit={async (event) => {
      event.preventDefault();
      if (pending || !dirty) return;
      setPending(true);
      setError(null);
      setSaved(false);
      try {
        await onSave(text.trim());
        setDraft(null);
        setSaved(true);
      } catch (cause) {
        setError(describeError(cause).body);
      } finally {
        setPending(false);
      }
    }}>
      <div className="space-y-1">
        <label id={`${id}-label`} htmlFor={id} className="text-sm font-semibold">{T("pages.apps.chat.ChatCommunicationInstructions.additionalCommunicationInstructions")}</label>
        <p id={`${id}-help`} className="text-sm text-muted-foreground">
          {T("pages.apps.chat.ChatCommunicationInstructions.appliesToNewConversations")}
        </p>
      </div>
      <Textarea
        id={id}
        aria-describedby={`${id}-help`}
        value={text}
        disabled={pending}
        maxLength={4000}
        rows={4}
        placeholder={T("pages.apps.chat.ChatCommunicationInstructions.forExampleKeepReplies")}
        onChange={(event) => { setDraft(event.target.value); setSaved(false); setError(null); }}
      />
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <div className="flex items-center justify-between gap-3">
        <div>
          {dirty ? <Button type="button" variant="ghost" disabled={pending} onClick={() => { setDraft(null); setError(null); setSaved(false); }}>{T("pages.apps.chat.ChatCommunicationInstructions.cancel")}</Button>
            : saved ? <span role="status" className="text-sm text-muted-foreground">{T("pages.apps.chat.ChatCommunicationInstructions.savedAppliesToNew")}</span> : null}
        </div>
        <Button type="submit" disabled={!dirty || pending}>{pending ? T("pages.apps.chat.ChatCommunicationInstructions.saving") : T("pages.apps.chat.ChatCommunicationInstructions.saveInstructions")}</Button>
      </div>
    </form>
  );
}
