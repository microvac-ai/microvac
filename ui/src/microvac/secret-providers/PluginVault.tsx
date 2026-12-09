import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { isBuiltinSecretProvider } from "@paperclipai/shared";
import type {
  CompanySecretProviderConfig,
  SecretProvider,
  SecretProviderPanelAction,
  SecretProviderPanelField,
  SecretProviderVaultPanel,
} from "@paperclipai/shared";
import { api } from "@/api/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useTranslation } from "@/i18n";
import { apiErrorText } from "../secret-requests/SecretScope";

/**
 * The panel a plugin-provided vault describes (ADR 0023). The core draws it
 * from the provider descriptor and never knows which provider it is.
 */

type FieldValues = Record<string, string>;

/** AWS and plugin-provided vaults can list their secrets for an import. */
export function isImportableProvider(provider: SecretProvider) {
  return provider === "aws_secrets_manager" || !isBuiltinSecretProvider(provider);
}

function fieldId(scope: string, key: string) {
  return `plugin-vault-${scope}-${key}`.replace(/[^a-zA-Z0-9_-]+/g, "-");
}

function PanelField({
  scope,
  field,
  value,
  disabled,
  onChange,
}: {
  scope: string;
  field: SecretProviderPanelField;
  value: string;
  disabled?: boolean;
  onChange: (value: string) => void;
}) {
  const { t } = useTranslation();
  const id = fieldId(scope, field.key);
  return (
    <div className="grid content-start gap-1.5">
      <label className="text-sm font-medium" htmlFor={id}>
        {field.label}
        {field.required ? null : <span className="font-normal text-muted-foreground"> {t("microvac.vaultPanel.optional")}</span>}
      </label>
      {field.type === "select" ? (
        <select
          id={id}
          className="h-9 w-full min-w-0 rounded-md border border-input bg-transparent px-3 text-sm text-foreground"
          value={value || field.defaultValue || ""}
          disabled={disabled}
          onChange={(event) => onChange(event.target.value)}
        >
          {(field.options ?? []).map((option) => (
            <option key={option.value} value={option.value}>{option.label}</option>
          ))}
        </select>
      ) : (
        <Input
          id={id}
          type={field.type === "password" ? "password" : "text"}
          autoComplete={field.type === "password" ? "new-password" : "off"}
          spellCheck={false}
          value={value}
          disabled={disabled}
          onChange={(event) => onChange(event.target.value)}
        />
      )}
      {field.help ? <p className="text-xs text-muted-foreground">{field.help}</p> : null}
    </div>
  );
}

/** Setup guide and config fields of a plugin vault, inside the vault form. */
export function PluginVaultConfigFields({
  panel,
  values,
  onChange,
}: {
  panel: SecretProviderVaultPanel;
  values: FieldValues;
  onChange: (values: FieldValues) => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="grid gap-4" data-slot="plugin-vault-config">
      {panel.guide?.length ? (
        <div className="grid gap-1.5 rounded-md border border-border p-3">
          <p className="text-sm font-medium">{t("microvac.vaultPanel.setup")}</p>
          <ol className="list-decimal space-y-1 pl-5 text-sm text-muted-foreground">
            {panel.guide.map((step) => <li key={step}>{step}</li>)}
          </ol>
        </div>
      ) : null}
      <div className="grid gap-3 sm:grid-cols-2">
        {panel.configFields.map((field) => (
          <PanelField
            key={field.key}
            scope="config"
            field={field}
            value={values[field.key] ?? ""}
            onChange={(value) => onChange({ ...values, [field.key]: value })}
          />
        ))}
      </div>
    </div>
  );
}

/** Config values of a plugin vault form: defaults first, then the stored config. */
export function pluginVaultFormValues(
  panel: SecretProviderVaultPanel | undefined,
  config: Record<string, unknown> | null | undefined,
): FieldValues {
  const values: FieldValues = {};
  for (const field of panel?.configFields ?? []) {
    if (field.defaultValue) values[field.key] = field.defaultValue;
  }
  for (const [key, value] of Object.entries(config ?? {})) {
    if (typeof value === "string") values[key] = value;
  }
  return values;
}

/** The config a plugin vault form sends: trimmed strings, empty ones left out. */
export function pluginVaultConfigFromValues(values: FieldValues): Record<string, string> {
  return Object.fromEntries(
    Object.entries(values)
      .map(([key, value]) => [key, value.trim()] as const)
      .filter(([, value]) => value.length > 0),
  );
}

function actionVisible(action: SecretProviderPanelAction, config: CompanySecretProviderConfig) {
  if (!action.whenHealthCode) return true;
  // An unchecked vault shows every action: its state is unknown.
  return !config.healthDetails || config.healthDetails.code === action.whenHealthCode;
}

/**
 * The provider's actions on a stored vault (credentials, unlock, lock…).
 * Values go from the fields to the action route and nowhere else.
 */
export function PluginVaultActions({
  config,
  panel,
  onDone,
}: {
  config: CompanySecretProviderConfig;
  panel: SecretProviderVaultPanel;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState<SecretProviderPanelAction | null>(null);
  const [values, setValues] = useState<FieldValues>({});
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const actions = panel.actions.filter((action) => actionVisible(action, config));
  if (actions.length === 0) return null;

  async function run(action: SecretProviderPanelAction, input: FieldValues) {
    setSending(true);
    setError(null);
    setNotice(null);
    try {
      const outcome = await api.post<Record<string, unknown> & { wokenRuns?: number }>(
        `/microvac/companies/${config.companyId}/secret-provider-configs/${config.id}/actions/${action.id}`,
        input,
      );
      setValues({});
      setOpen(null);
      const message = typeof outcome.message === "string" ? outcome.message : null;
      const woken = outcome.wokenRuns ?? 0;
      setNotice(
        woken > 0
          ? t("microvac.vaultPanel.doneWoken", { count: woken })
          : message ?? t("microvac.vaultPanel.done"),
      );
      await queryClient.invalidateQueries({ queryKey: ["secret-provider-health", config.companyId] });
      onDone();
    } catch (cause) {
      setError(apiErrorText(cause, t("microvac.vaultPanel.failed")));
    } finally {
      setSending(false);
    }
  }

  const missing = open?.fields.some((field) => field.required && !values[field.key]?.trim()) ?? false;

  return (
    <div className="grid gap-2 pt-1" data-slot="plugin-vault-actions">
      <div className="flex flex-wrap gap-2">
        {actions.map((action) => (
          <Button
            key={action.id}
            type="button"
            variant={open?.id === action.id ? "secondary" : "outline"}
            size="xs"
            disabled={sending}
            title={action.description}
            onClick={() => {
              setError(null);
              setNotice(null);
              setValues({});
              if (action.fields.length === 0) {
                setOpen(null);
                void run(action, {});
              } else {
                setOpen(open?.id === action.id ? null : action);
              }
            }}
          >
            {action.label}
          </Button>
        ))}
      </div>
      {open ? (
        <form
          className="grid max-w-md gap-3 rounded-md border border-border p-3"
          autoComplete="off"
          onSubmit={(event) => {
            event.preventDefault();
            if (!missing) void run(open, values);
          }}
        >
          {open.description ? <p className="text-xs text-muted-foreground">{open.description}</p> : null}
          {open.fields.map((field) => (
            <PanelField
              key={field.key}
              scope={`${config.id}-${open.id}`}
              field={field}
              value={values[field.key] ?? ""}
              disabled={sending}
              onChange={(value) => setValues((current) => ({ ...current, [field.key]: value }))}
            />
          ))}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" size="sm" disabled={sending} onClick={() => setOpen(null)}>
              {t("microvac.vaultPanel.cancel")}
            </Button>
            <Button type="submit" size="sm" disabled={sending || missing}>
              {sending ? t("microvac.common.saving") : open.label}
            </Button>
          </div>
        </form>
      ) : null}
      {error ? <p className="text-sm text-destructive" role="alert">{error}</p> : null}
      {notice ? <p className="text-xs text-muted-foreground" role="status">{notice}</p> : null}
    </div>
  );
}
