import { useId } from "react";
import { trustNeedsConsent, type MicrovacPackageKind, type MicrovacTrustLevel } from "@paperclipai/shared";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { t, useTranslation } from "@/i18n";
import { TrustBadge } from "./TrustBadge";

function levelNote(level: MicrovacTrustLevel): string {
  switch (level) {
    case "internal": return t("microvac.trust.note.internal");
    case "official-microvac": return t("microvac.trust.note.officialMicrovac");
    case "official-dsh": return t("microvac.trust.note.officialDsh");
    case "official-paperclip": return t("microvac.trust.note.officialPaperclip");
    case "community-microvac": return t("microvac.trust.note.community", { ecosystem: "Microvac" });
    case "community-dsh": return t("microvac.trust.note.community", { ecosystem: "DSH" });
    case "community-paperclip": return t("microvac.trust.note.community", { ecosystem: "Paperclip" });
    default: return t("microvac.trust.note.custom");
  }
}

/** What a plugin of this kind can do once installed, for the consent line. */
export function consentLabel(kind: MicrovacPackageKind): string {
  return kind === "isolated" ? t("microvac.trust.consent.isolated") : t("microvac.trust.consent.full");
}

/**
 * The trust warning of every install, update and marketplace pick (ADR 0011).
 * Internal and official levels only state the level; community and custom
 * levels also need the box ticked, which `onConsentChange` reports.
 */
export function TrustConsent({
  level,
  kind,
  consent,
  onConsentChange,
}: {
  level: MicrovacTrustLevel;
  kind: MicrovacPackageKind;
  consent: boolean;
  onConsentChange: (consent: boolean) => void;
}) {
  const id = useId();
  const { t } = useTranslation();
  return (
    <div className="space-y-3" data-testid="trust-consent">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <TrustBadge level={level} />
        <span className="text-muted-foreground">{levelNote(level)}</span>
      </div>
      {kind === "isolated" ? (
        <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
          <li>{t("microvac.trust.isolated.worker")}</li>
          <li>{t("microvac.trust.isolated.capabilities")}</li>
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">
          {t("microvac.trust.fullRights")}
        </p>
      )}
      {trustNeedsConsent(level) ? (
        <div className="flex items-center gap-2">
          <Checkbox id={id} checked={consent} onCheckedChange={(value) => onConsentChange(value === true)} />
          <Label htmlFor={id} className="text-sm font-medium">
            {consentLabel(kind)}
          </Label>
        </div>
      ) : null}
    </div>
  );
}

/** True when the install button may be pressed for this level. */
export function consentGiven(level: MicrovacTrustLevel, consent: boolean): boolean {
  return !trustNeedsConsent(level) || consent;
}
