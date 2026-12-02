import { useId } from "react";
import { trustNeedsConsent, type MicrovacPackageKind, type MicrovacTrustLevel } from "@paperclipai/shared";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { TrustBadge } from "./TrustBadge";

const LEVEL_NOTES: Record<MicrovacTrustLevel, string> = {
  internal: "Ships with Microvac.",
  "official-microvac": "Published by Microvac, with npm provenance from github.com/microvac-ai.",
  "official-dsh": "Published under the @deepseek-ai scope.",
  "official-paperclip": "Published under the @paperclipai scope.",
  "community-microvac": "Published by someone else for Microvac. Nobody reviewed this code.",
  "community-dsh": "Published by someone else for DSH. Nobody reviewed this code.",
  "community-paperclip": "Published by someone else for Paperclip. Nobody reviewed this code.",
  custom: "From a package or source you named. Nobody reviewed this code.",
};

/** What a plugin of this kind can do once installed, for the consent line. */
export function consentLabel(kind: MicrovacPackageKind): string {
  return kind === "isolated" ? "This plugin gets the rights listed below" : "This code gets full server rights";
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
  return (
    <div className="space-y-3" data-testid="trust-consent">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <TrustBadge level={level} />
        <span className="text-muted-foreground">{LEVEL_NOTES[level]}</span>
      </div>
      {kind === "isolated" ? (
        <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
          <li>Runs in its own worker process, not inside the server.</li>
          <li>Gets the capabilities its manifest declares; its settings page lists them after install.</li>
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">
          It runs inside the Microvac server, with access to its data, secrets and network.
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
