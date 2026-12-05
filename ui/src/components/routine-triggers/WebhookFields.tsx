import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { copyTextToClipboard } from "@/lib/clipboard";
import { AgentSetupPrompt } from "@/components/AgentSetupPrompt";
import { ANALYTICS_NO_CAPTURE_CLASS } from "@/lib/analytics/privacy";
import { t as T } from "@/i18n";

export function CopyField({
  label,
  value,
  help,
}: {
  label: string;
  value: string;
  help?: string;
}) {
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState(false);
  return (
    <div className="space-y-1.5">
      <Label className="text-xs">{label}</Label>
      <div className="flex min-w-0 items-center gap-2 rounded-md border border-border bg-background px-3 py-2">
        <code title={value} className={`min-w-0 flex-1 truncate text-xs ${ANALYTICS_NO_CAPTURE_CLASS}`}>
          {value}
        </code>
        <Button
          variant="ghost"
          size="sm"
          aria-label={T("components.routineTriggers.WebhookFields.copyLabel", { label })}
          onClick={async () => {
            try {
              await copyTextToClipboard(value);
              setCopied(true);
              setError(false);
            } catch {
              setError(true);
            }
          }}
        >
          {copied ? (
            <Check className="h-3.5 w-3.5" />
          ) : (
            <Copy className="h-3.5 w-3.5" />
          )}
          {copied ? T("components.routineTriggers.WebhookFields.copied") : T("components.routineTriggers.WebhookFields.copy")}
        </Button>
      </div>
      {help && <p className="text-xs text-muted-foreground">{help}</p>}
      {error && (
        <div className="space-y-2">
          <p role="alert" className="text-xs text-destructive">
            {T("components.routineTriggers.WebhookFields.copyFailedSelectAnd")}
          </p>
          <textarea
            readOnly
            aria-label={`${label} text`}
            value={value}
            rows={5}
            className="w-full rounded-md border border-input bg-background p-3 font-mono text-xs"
          />
        </div>
      )}
    </div>
  );
}

export function AgentInstructions({ value }: { value: string }) {
  return (
    <section
      aria-label={T("components.routineTriggers.WebhookFields.agentInstructions")}
      className="space-y-3 rounded-md bg-muted/40 p-4"
    >
      <div className="space-y-1">
        <h2 className="text-sm font-medium">{T("components.routineTriggers.WebhookFields.agentInstructions")}</h2>
        <p className="text-sm text-muted-foreground">
          {T("components.routineTriggers.WebhookFields.giveYourAgentEverything")}
        </p>
      </div>
      <AgentSetupPrompt
        prompt={value}
        label={T("components.routineTriggers.WebhookFields.copyForYourAgent")}
        title={T("components.routineTriggers.WebhookFields.webhookSetup")}
        description={T("components.routineTriggers.WebhookFields.pasteThisIntoYour")}
      />
    </section>
  );
}
