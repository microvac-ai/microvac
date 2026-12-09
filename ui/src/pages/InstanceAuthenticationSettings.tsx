import { useEffect, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, LockKeyhole, XCircle } from "lucide-react";
import type {
  MicrovacAuthSetting,
  MicrovacAuthenticationStatus,
  MicrovacAuthenticationUpdate,
  MicrovacAuthenticationUpdateResult,
  MicrovacMcpPrerequisite,
} from "@paperclipai/shared";
import { describeError } from "@/api/errors";
import { microvacConfigApi } from "@/api/microvacConfig";
import { QueryErrorState } from "@/components/QueryView";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ToggleSwitch } from "@/components/ui/toggle-switch";
import { useBreadcrumbs } from "@/context/BreadcrumbContext";
import { t as T } from "@/i18n";
import { queryKeys } from "@/lib/queryKeys";
import { StartupSafetyNet } from "@/microvac/settings/StartupSafetyNet";
import { useIsInstanceAdmin } from "@/microvac/updates/useCoreUpdates";

/**
 * Settings > Authentication (ADR 0024): how the instance signs people in, its
 * public URL, and whether assistant connections (MCP) can work. Saving writes
 * `config.json` through the config catalog and restarts under the startup
 * safety net (ADR 0014); a value the environment sets is shown, not edited.
 */


function sourceLabel(setting: MicrovacAuthSetting<unknown>): string {
  switch (setting.source) {
    case "env":
      return T("pages.InstanceAuthenticationSettings.sourceEnv", { name: setting.envVar ?? "" });
    case "managed":
      return T("pages.InstanceAuthenticationSettings.sourceManaged", { name: setting.envVar ?? "" });
    case "file":
      return T("pages.InstanceAuthenticationSettings.sourceFile");
    default:
      return T("pages.InstanceAuthenticationSettings.sourceDefault");
  }
}

function fromEnv(setting: MicrovacAuthSetting<unknown>): boolean {
  return setting.source === "env" || setting.source === "managed";
}

function modeLabel(mode: "local_trusted" | "authenticated"): string {
  return mode === "authenticated" ? T("pages.InstanceAuthenticationSettings.modeAuthenticated") : T("pages.InstanceAuthenticationSettings.modeLocalTrusted");
}

function prerequisiteLabel(id: MicrovacMcpPrerequisite["id"]): string {
  switch (id) {
    case "public_url":
      return T("pages.InstanceAuthenticationSettings.prerequisitePublicUrl");
    case "authenticated":
      return T("pages.InstanceAuthenticationSettings.prerequisiteAuthenticated");
    default:
      return T("pages.InstanceAuthenticationSettings.prerequisiteInstanceAdmin");
  }
}

function Row({ label, value, setting }: { label: string; value: ReactNode; setting?: MicrovacAuthSetting<unknown> }) {
  return (
    <div className="grid gap-1 py-2 sm:grid-cols-[12rem_1fr]">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="min-w-0 space-y-0.5 text-sm">
        <div className="break-words">{value}</div>
        {setting ? <div className="text-xs text-muted-foreground">{sourceLabel(setting)}</div> : null}
      </dd>
    </div>
  );
}

function McpPrerequisites({ mcp }: { mcp: MicrovacAuthenticationStatus["mcp"] }) {
  return (
    <section className="space-y-3" aria-labelledby="auth-mcp-title">
      <h2 id="auth-mcp-title" className="text-base font-semibold">{T("pages.InstanceAuthenticationSettings.mcpTitle")}</h2>
      <p className="text-sm text-muted-foreground">
        {mcp.available ? T("pages.InstanceAuthenticationSettings.mcpAvailable") : T("pages.InstanceAuthenticationSettings.mcpUnavailable")}
      </p>
      <ul className="space-y-2" aria-label={T("pages.InstanceAuthenticationSettings.mcpTitle")}>
        {mcp.prerequisites.map((prerequisite) => (
          <li key={prerequisite.id} className="flex items-start gap-2 text-sm" data-met={prerequisite.met}>
            {prerequisite.met ? (
              <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-(--status-task-done)" aria-hidden />
            ) : (
              <XCircle className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
            )}
            <span>
              {prerequisiteLabel(prerequisite.id)}
              <span className="sr-only"> — {prerequisite.met ? T("pages.InstanceAuthenticationSettings.met") : T("pages.InstanceAuthenticationSettings.notMet")}</span>
            </span>
          </li>
        ))}
      </ul>
      <p className="text-xs text-muted-foreground">{T("pages.InstanceAuthenticationSettings.mcpProxyNote")}</p>
    </section>
  );
}

function State({ status }: { status: MicrovacAuthenticationStatus }) {
  const pending =
    status.running.deploymentMode !== status.deploymentMode.value ||
    status.running.exposure !== status.exposure.value ||
    status.running.publicUrl !== status.publicUrl.value;
  return (
    <section className="space-y-2" aria-labelledby="auth-state-title">
      <h2 id="auth-state-title" className="text-base font-semibold">{T("pages.InstanceAuthenticationSettings.stateTitle")}</h2>
      {pending ? <p className="text-sm text-muted-foreground">{T("pages.InstanceAuthenticationSettings.pendingRestart")}</p> : null}
      <dl className="divide-y divide-border">
        <Row label={T("pages.InstanceAuthenticationSettings.deploymentMode")} value={modeLabel(status.deploymentMode.value)} setting={status.deploymentMode} />
        <Row
          label={T("pages.InstanceAuthenticationSettings.exposure")}
          value={status.exposure.value === "public" ? T("pages.InstanceAuthenticationSettings.exposurePublic") : T("pages.InstanceAuthenticationSettings.exposurePrivate")}
          setting={status.exposure}
        />
        <Row
          label={T("pages.InstanceAuthenticationSettings.publicUrl")}
          value={status.publicUrl.value ? <code className="font-mono text-xs">{status.publicUrl.value}</code> : T("pages.InstanceAuthenticationSettings.publicUrlAuto")}
          setting={status.publicUrl}
        />
        <Row
          label={T("pages.InstanceAuthenticationSettings.signUp")}
          value={status.signUpDisabled.value ? T("pages.InstanceAuthenticationSettings.signUpClosed") : T("pages.InstanceAuthenticationSettings.signUpOpen")}
          setting={status.signUpDisabled}
        />
        <Row
          label={T("pages.InstanceAuthenticationSettings.allowedHostnames")}
          value={status.allowedHostnames.value.length > 0 ? status.allowedHostnames.value.join(", ") : T("pages.InstanceAuthenticationSettings.none")}
          setting={status.allowedHostnames}
        />
        <Row
          label={T("pages.InstanceAuthenticationSettings.accounts")}
          value={T("pages.InstanceAuthenticationSettings.accountsValue", { users: status.accounts.users, admins: status.accounts.instanceAdmins })}
        />
      </dl>
    </section>
  );
}

function EnvNote({ setting }: { setting: MicrovacAuthSetting<unknown> }) {
  if (!fromEnv(setting)) return null;
  return <p className="text-xs text-muted-foreground">{T("pages.InstanceAuthenticationSettings.envReadOnly", { name: setting.envVar ?? "" })}</p>;
}

function SaveResult({ result }: { result: MicrovacAuthenticationUpdateResult }) {
  if (result.status !== "applied") return null;
  return (
    <div role="status" className="space-y-2 rounded-md border border-border p-3 text-sm">
      <p>{T("pages.InstanceAuthenticationSettings.saved")}</p>
      {result.boardClaimPath ? (
        <p>
          {T("pages.InstanceAuthenticationSettings.boardClaim")}{" "}
          <a className="break-all font-mono text-xs underline" href={result.boardClaimPath}>
            {`${window.location.origin}${result.boardClaimPath}`}
          </a>
        </p>
      ) : null}
    </div>
  );
}

function SettingsForm({
  status,
  onSaved,
}: {
  status: MicrovacAuthenticationStatus;
  onSaved: (result: MicrovacAuthenticationUpdateResult) => void;
}) {
  const queryClient = useQueryClient();
  const [mode, setMode] = useState(status.deploymentMode.value);
  const [publicUrl, setPublicUrl] = useState(status.publicUrl.source === "file" ? status.publicUrl.value ?? "" : "");
  const [signUpDisabled, setSignUpDisabled] = useState(status.signUpDisabled.value);
  const save = useMutation({
    mutationFn: (update: MicrovacAuthenticationUpdate) => microvacConfigApi.updateAuthentication(update),
    onSuccess: (result) => {
      onSaved(result);
      void queryClient.invalidateQueries({ queryKey: queryKeys.instance.authentication });
      void queryClient.invalidateQueries({ queryKey: queryKeys.instance.configStartup });
      void queryClient.invalidateQueries({ queryKey: queryKeys.instance.configJournal });
    },
  });

  const update: MicrovacAuthenticationUpdate = {};
  if (!fromEnv(status.deploymentMode) && mode !== status.deploymentMode.value) update.deploymentMode = mode;
  if (!fromEnv(status.publicUrl)) {
    const current = status.publicUrl.source === "file" ? status.publicUrl.value ?? "" : "";
    if (publicUrl.trim() !== current) update.publicUrl = publicUrl.trim() === "" ? null : publicUrl.trim();
  }
  if (!fromEnv(status.signUpDisabled) && signUpDisabled !== status.signUpDisabled.value) update.signUpDisabled = signUpDisabled;
  const dirty = Object.keys(update).length > 0;

  if (!status.editable) {
    return <p className="text-sm text-muted-foreground">{T("pages.InstanceAuthenticationSettings.operatorManaged")}</p>;
  }

  return (
    <form
      className="space-y-5"
      aria-labelledby="auth-edit-title"
      onSubmit={(event) => {
        event.preventDefault();
        if (dirty) save.mutate(update);
      }}
    >
      <h2 id="auth-edit-title" className="text-base font-semibold">{T("pages.InstanceAuthenticationSettings.editTitle")}</h2>
      <p className="text-sm text-muted-foreground">{T("pages.InstanceAuthenticationSettings.editHint")}</p>

      <fieldset className="space-y-2" disabled={fromEnv(status.deploymentMode) || save.isPending}>
        <legend className="text-sm font-medium">{T("pages.InstanceAuthenticationSettings.deploymentMode")}</legend>
        {(["local_trusted", "authenticated"] as const).map((value) => (
          <label key={value} className="flex items-start gap-2 text-sm">
            <input
              type="radio"
              name="deploymentMode"
              value={value}
              checked={mode === value}
              onChange={() => setMode(value)}
              className="mt-1"
            />
            <span>
              <span className="font-medium">{modeLabel(value)}</span>
              <span className="block text-muted-foreground">
                {value === "authenticated" ? T("pages.InstanceAuthenticationSettings.modeAuthenticatedHint") : T("pages.InstanceAuthenticationSettings.modeLocalTrustedHint")}
              </span>
            </span>
          </label>
        ))}
        <EnvNote setting={status.deploymentMode} />
      </fieldset>

      <div className="space-y-2">
        <label htmlFor="auth-public-url" className="text-sm font-medium">{T("pages.InstanceAuthenticationSettings.publicUrl")}</label>
        <Input
          id="auth-public-url"
          type="url"
          inputMode="url"
          placeholder="https://microvac.example.com"
          value={fromEnv(status.publicUrl) ? status.publicUrl.value ?? "" : publicUrl}
          disabled={fromEnv(status.publicUrl) || save.isPending}
          onChange={(event) => setPublicUrl(event.target.value)}
        />
        <p className="text-xs text-muted-foreground">{T("pages.InstanceAuthenticationSettings.publicUrlHint")}</p>
        <EnvNote setting={status.publicUrl} />
      </div>

      <div className="space-y-2">
        <div className="flex items-center justify-between gap-4">
          <span id="auth-sign-up" className="text-sm font-medium">{T("pages.InstanceAuthenticationSettings.closeSignUp")}</span>
          <ToggleSwitch
            aria-labelledby="auth-sign-up"
            checked={signUpDisabled}
            disabled={fromEnv(status.signUpDisabled) || save.isPending}
            onCheckedChange={setSignUpDisabled}
          />
        </div>
        <p className="text-xs text-muted-foreground">{T("pages.InstanceAuthenticationSettings.closeSignUpHint")}</p>
        <EnvNote setting={status.signUpDisabled} />
      </div>

      {save.error ? (
        <p role="alert" className="text-sm text-destructive">
          {describeError(save.error, { action: T("pages.InstanceAuthenticationSettings.saveAction") }).body}
        </p>
      ) : null}
      <div className="flex items-center justify-end gap-2 border-t border-border pt-4">
        <Button type="submit" disabled={!dirty || save.isPending}>
          {save.isPending ? T("pages.InstanceAuthenticationSettings.saving") : T("pages.InstanceAuthenticationSettings.save")}
        </Button>
      </div>
    </form>
  );
}

export function InstanceAuthenticationSettings() {
  const { setBreadcrumbs } = useBreadcrumbs();
  const isAdmin = useIsInstanceAdmin();
  // Kept here: a save refetches the status, which remounts the form, and the
  // board claim link must survive that.
  const [saved, setSaved] = useState<MicrovacAuthenticationUpdateResult | null>(null);
  const status = useQuery({
    queryKey: queryKeys.instance.authentication,
    queryFn: () => microvacConfigApi.authentication(),
    enabled: isAdmin,
  });

  useEffect(() => {
    setBreadcrumbs([
      { label: T("pages.InstanceAuthenticationSettings.settings"), href: "/company/settings" },
      { label: T("pages.InstanceAuthenticationSettings.authentication") },
    ]);
  }, [setBreadcrumbs]);

  return (
    <div className="max-w-3xl space-y-8">
      <div className="flex items-center gap-2">
        <LockKeyhole className="h-5 w-5 text-muted-foreground" />
        <h1 className="text-lg font-semibold">{T("pages.InstanceAuthenticationSettings.authentication")}</h1>
      </div>
      {!isAdmin ? (
        <p className="text-sm text-muted-foreground">{T("pages.InstanceAuthenticationSettings.adminOnly")}</p>
      ) : status.error ? (
        <QueryErrorState error={status.error} action={T("pages.InstanceAuthenticationSettings.loadAction")} onRetry={() => void status.refetch()} retrying={status.isFetching} />
      ) : !status.data ? (
        <p className="text-sm text-muted-foreground">{T("pages.InstanceAuthenticationSettings.loading")}</p>
      ) : (
        <>
          <StartupSafetyNet />
          {saved ? <SaveResult result={saved} /> : null}
          <McpPrerequisites mcp={status.data.mcp} />
          <State status={status.data} />
          <SettingsForm key={JSON.stringify(status.data)} status={status.data} onSaved={setSaved} />
        </>
      )}
    </div>
  );
}
