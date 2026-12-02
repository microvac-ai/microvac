import { ShieldCheck, ShieldAlert } from "lucide-react";
import { MICROVAC_TRUST_LEVEL_LABELS, trustNeedsConsent, type MicrovacTrustLevel } from "@paperclipai/shared";
import { Badge } from "@/components/ui/badge";

/** Trust level of a plugin (ADR 0011), shown on every Installed row and detail page. */
export function TrustBadge({ level }: { level: MicrovacTrustLevel }) {
  const vetted = !trustNeedsConsent(level);
  const Icon = vetted ? ShieldCheck : ShieldAlert;
  return (
    <Badge variant={vetted ? "secondary" : "outline"} data-trust-level={level} className="gap-1">
      <Icon className="h-3 w-3" aria-hidden />
      {MICROVAC_TRUST_LEVEL_LABELS[level]}
    </Badge>
  );
}
