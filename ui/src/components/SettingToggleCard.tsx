import type { ReactNode } from "react";
import { Lock } from "lucide-react";
import type { InstanceFeatureKey, ManagedSettingMetadata } from "@paperclipai/shared";
import { experimentalSettingKey } from "@paperclipai/shared";
import { useHiddenSettings } from "@/hooks/useHiddenSettings";
import { ToggleSwitch } from "@/components/ui/toggle-switch";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { t as T } from "@/i18n";

/**
 * A single boolean-flag row backed by `/instance/settings/experimental`
 * (MON-1632). Shared by every Settings page that renders one of these
 * toggles — Appearance, Environments, Connections, Features, Developer and
 * the reduced Experimental page — so the card, the "managed" lock badge and
 * the operator-hidden-settings behavior stay identical wherever the toggle
 * lives. The API and storage are unchanged: this only decides how the row
 * renders, not where the data lives.
 */
export function ManagedByCloudBadge() {
  return (
    <Badge variant="outline" className="text-muted-foreground">
      <Lock aria-hidden="true" />
      {T("pages.InstanceExperimentalSettings.managedByProductCloud", { product: "Paperclip" })}
    </Badge>
  );
}

export function SettingToggleCard({
  title,
  description,
  footnote,
  checked,
  onCheckedChange,
  disabled,
  settingKey,
  managed,
  ariaLabel,
}: {
  title: string;
  description: string;
  footnote?: ReactNode;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  disabled: boolean;
  /** Flag key backing this card; operator-hidden keys render nothing. */
  settingKey: InstanceFeatureKey;
  managed?: ManagedSettingMetadata;
  ariaLabel: string;
}) {
  const { hidden: hiddenSettings } = useHiddenSettings();
  const isManaged = managed?.managed === true;
  if (hiddenSettings.has(experimentalSettingKey(settingKey))) return null;
  return (
    <Card id={`experimental-${settingKey}`} className="block scroll-mt-4 bg-transparent p-5">
      <div className="flex items-start justify-between gap-4">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-semibold">{title}</h3>
            {isManaged ? <ManagedByCloudBadge /> : null}
          </div>
          <p className="max-w-2xl text-sm text-muted-foreground">{description}</p>
          {footnote ? <p className="max-w-2xl text-xs text-muted-foreground">{footnote}</p> : null}
        </div>
        <ToggleSwitch
          checked={checked}
          onCheckedChange={(next) => {
            if (isManaged) return;
            onCheckedChange(next);
          }}
          disabled={disabled || isManaged}
          aria-label={ariaLabel}
        />
      </div>
    </Card>
  );
}

/** @deprecated use {@link SettingToggleCard}; kept during the MON-1632 migration. */
export const ExperimentalToggleCard = SettingToggleCard;
