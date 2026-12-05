import type { PluginConfigNode } from "@paperclipai/shared";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/select";
import { ToggleSwitch } from "@/components/ui/toggle-switch";
import { useTranslation } from "@/i18n";

/**
 * Form generated from a Cordis plugin's config schema (the form tree the
 * server describes). Controlled: `value` is the config being edited, without
 * secret values. An unset field shows the default the plugin applies, and
 * clearing a field removes its key so that default applies again.
 */

type ConfigRecord = Record<string, unknown>;

export interface PluginConfigFormProps {
  /** Prefix of the controls' ids; unique per form on the page. */
  idPrefix: string;
  schema: PluginConfigNode;
  value: ConfigRecord;
  /** Dotted paths of the secret fields that hold a value on the server. */
  secretsSet: readonly string[];
  onChange: (value: ConfigRecord) => void;
  disabled?: boolean;
}

function isRecord(value: unknown): value is ConfigRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function withKey(record: ConfigRecord, key: string, next: unknown): ConfigRecord {
  const result = { ...record };
  if (next === undefined) delete result[key];
  else result[key] = next;
  return result;
}

function formatDefault(value: unknown): string {
  return typeof value === "string" ? value : JSON.stringify(value);
}

interface FieldProps {
  id: string;
  path: string;
  name: string;
  node: PluginConfigNode;
  value: unknown;
  secretsSet: readonly string[];
  onChange: (next: unknown) => void;
  disabled?: boolean;
}

function FieldControl({ id, path, node, value, secretsSet, onChange, disabled }: FieldProps) {
  const { t } = useTranslation();
  switch (node.type) {
    case "string": {
      const configured = node.secret && secretsSet.includes(path);
      return (
        <Input
          id={id}
          type={node.secret ? "password" : "text"}
          autoComplete={node.secret ? "new-password" : "off"}
          value={typeof value === "string" ? value : ""}
          placeholder={configured ? t("microvac.configForm.secretSet") : node.default !== undefined ? formatDefault(node.default) : undefined}
          required={node.required}
          disabled={disabled}
          onChange={(event) => onChange(event.target.value === "" ? undefined : event.target.value)}
        />
      );
    }
    case "number":
      return (
        <Input
          id={id}
          type="number"
          className="font-mono"
          value={typeof value === "number" ? String(value) : ""}
          placeholder={node.default !== undefined ? formatDefault(node.default) : undefined}
          min={node.min}
          max={node.max}
          step={node.step}
          required={node.required}
          disabled={disabled}
          onChange={(event) => {
            const text = event.target.value;
            onChange(text === "" || Number.isNaN(Number(text)) ? undefined : Number(text));
          }}
        />
      );
    case "boolean":
      return (
        <ToggleSwitch
          id={id}
          checked={typeof value === "boolean" ? value : node.default === true}
          disabled={disabled}
          onCheckedChange={(checked) => onChange(checked)}
        />
      );
    case "choice": {
      const selected = node.options.findIndex((option) => option === value);
      return (
        <NativeSelect
          id={id}
          value={selected === -1 ? "" : String(selected)}
          disabled={disabled}
          onChange={(event) => onChange(event.target.value === "" ? undefined : node.options[Number(event.target.value)])}
        >
          <option value="">{node.default !== undefined ? t("microvac.configForm.default", { value: formatDefault(node.default) }) : t("microvac.configForm.notSet")}</option>
          {node.options.map((option, index) => (
            <option key={String(option)} value={String(index)}>
              {String(option)}
            </option>
          ))}
        </NativeSelect>
      );
    }
    case "unsupported":
      return (
        <p id={id} className="font-mono text-sm text-muted-foreground">
          {value === undefined ? t("microvac.configForm.notSet") : JSON.stringify(value)}
          <span className="ml-2 font-sans">{t("microvac.configForm.editInFile")}</span>
        </p>
      );
    case "object":
      return null;
  }
}

function Field(props: FieldProps) {
  const { id, path, name, node, value, secretsSet, onChange, disabled } = props;
  if (node.type === "object") {
    return (
      <fieldset className="space-y-4">
        <legend className="text-sm font-medium">{name}</legend>
        {node.description ? <p className="text-sm text-muted-foreground">{node.description}</p> : null}
        <div className="space-y-4 border-l border-border pl-4">
          <Fields
            idPrefix={id}
            pathPrefix={`${path}.`}
            fields={node.fields}
            value={isRecord(value) ? value : {}}
            secretsSet={secretsSet}
            onChange={(next) => onChange(Object.keys(next).length === 0 ? undefined : next)}
            disabled={disabled}
          />
        </div>
      </fieldset>
    );
  }
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{name}</Label>
      <FieldControl {...props} />
      {node.description ? <p className="text-sm text-muted-foreground">{node.description}</p> : null}
    </div>
  );
}

function Fields({
  idPrefix,
  pathPrefix,
  fields,
  value,
  secretsSet,
  onChange,
  disabled,
}: {
  idPrefix: string;
  pathPrefix: string;
  fields: { key: string; node: PluginConfigNode }[];
  value: ConfigRecord;
  secretsSet: readonly string[];
  onChange: (value: ConfigRecord) => void;
  disabled?: boolean;
}) {
  return (
    <>
      {fields.map(({ key, node }) => (
        <Field
          key={key}
          id={`${idPrefix}-${key}`}
          path={`${pathPrefix}${key}`}
          name={key}
          node={node}
          value={value[key]}
          secretsSet={secretsSet}
          onChange={(next) => onChange(withKey(value, key, next))}
          disabled={disabled}
        />
      ))}
    </>
  );
}

export function PluginConfigForm({ idPrefix, schema, value, secretsSet, onChange, disabled }: PluginConfigFormProps) {
  const { t } = useTranslation();
  if (schema.type !== "object") {
    return <p className="text-sm text-muted-foreground">{t("microvac.configForm.notObject")}</p>;
  }
  return (
    <div className="space-y-4">
      <Fields
        idPrefix={idPrefix}
        pathPrefix=""
        fields={schema.fields}
        value={value}
        secretsSet={secretsSet}
        onChange={onChange}
        disabled={disabled}
      />
    </div>
  );
}
