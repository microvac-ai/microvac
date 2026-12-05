import { ShieldCheck, ShieldAlert } from "lucide-react";
import { MICROVAC_TRUST_LEVEL_LABELS, trustNeedsConsent, type MicrovacTrustLevel } from "@paperclipai/shared";
import { Badge } from "@/components/ui/badge";
import { t } from "@/i18n";

/** Label of a trust level, in the UI language. */
export function trustLevelLabel(level: MicrovacTrustLevel): string {
  switch (level) {
    case "internal": return t("microvac.trust.internal");
    case "official-microvac": return t("microvac.trust.officialMicrovac");
    case "official-dsh": return t("microvac.trust.officialDsh");
    case "official-paperclip": return t("microvac.trust.officialPaperclip");
    case "community-microvac": return t("microvac.trust.communityMicrovac");
    case "community-dsh": return t("microvac.trust.communityDsh");
    case "community-paperclip": return t("microvac.trust.communityPaperclip");
    case "custom": return t("microvac.trust.custom");
    default: return MICROVAC_TRUST_LEVEL_LABELS[level] ?? level;
  }
}

/** Trust level of a plugin (ADR 0011), shown on every Installed row and detail page. */
export function TrustBadge({ level }: { level: MicrovacTrustLevel }) {
  const vetted = !trustNeedsConsent(level);
  const Icon = vetted ? ShieldCheck : ShieldAlert;
  return (
    <Badge variant={vetted ? "secondary" : "outline"} data-trust-level={level} className="gap-1">
      <Icon className="h-3 w-3" aria-hidden />
      {trustLevelLabel(level)}
    </Badge>
  );
}
