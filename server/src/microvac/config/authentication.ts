import {
  inferBindModeFromHost,
  type MicrovacAuthSetting,
  type MicrovacAuthenticationStatus,
  type MicrovacAuthenticationUpdate,
} from "@paperclipai/shared";
import { conflict, unprocessable } from "../../errors.js";

/**
 * Settings > Authentication (ADR 0024): the instance's deployment mode, public
 * URL and sign-up, read from `config.json` and the environment the way
 * `server/src/config.ts` resolves them, and the `config.json` keys an update
 * writes, checked against what the server would refuse to start with.
 */

type Env = NodeJS.ProcessEnv;
type Settings = Omit<MicrovacAuthenticationStatus, "running" | "editable" | "accounts" | "mcp">;
type Accounts = MicrovacAuthenticationStatus["accounts"];

const PUBLIC_URL_ENV_VARS = ["PAPERCLIP_AUTH_PUBLIC_BASE_URL", "BETTER_AUTH_URL", "BETTER_AUTH_BASE_URL", "PAPERCLIP_PUBLIC_URL"] as const;
const LOOPBACK_HOSTNAMES = new Set(["localhost", "127.0.0.1", "[::1]"]);

function section(file: Record<string, unknown>, name: string): Record<string, unknown> {
  const value = file[name];
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function present(env: Env, name: string): string | null {
  const value = env[name]?.trim();
  return value ? value : null;
}

function fromEnvOrFile<T>(
  env: Env,
  envVar: string,
  parseEnv: (raw: string) => T | null,
  fileValue: T | undefined,
  fallback: T,
): MicrovacAuthSetting<T> {
  const raw = present(env, envVar);
  const parsed = raw === null ? null : parseEnv(raw);
  if (parsed !== null) return { value: parsed, source: "env", envVar };
  if (fileValue !== undefined) return { value: fileValue, source: "file", envVar: null };
  return { value: fallback, source: "default", envVar: null };
}

function oneOf<T extends string>(values: readonly T[]) {
  return (raw: unknown): T | null => (typeof raw === "string" && (values as readonly string[]).includes(raw) ? (raw as T) : null);
}

const deploymentModeOf = oneOf(["local_trusted", "authenticated"] as const);
const exposureOf = oneOf(["private", "public"] as const);
const baseUrlModeOf = oneOf(["auto", "explicit"] as const);

/** The authentication settings the next server start gets from `file` and `env`. */
export function authenticationSettings(file: Record<string, unknown>, env: Env): Settings {
  const server = section(file, "server");
  const auth = section(file, "auth");
  const deploymentMode = fromEnvOrFile(env, "PAPERCLIP_DEPLOYMENT_MODE", deploymentModeOf, deploymentModeOf(server.deploymentMode) ?? undefined, "local_trusted");
  const exposure: MicrovacAuthSetting<"private" | "public"> =
    deploymentMode.value === "local_trusted"
      ? { value: "private", source: deploymentMode.source, envVar: deploymentMode.envVar }
      : fromEnvOrFile(env, "PAPERCLIP_DEPLOYMENT_EXPOSURE", exposureOf, exposureOf(server.exposure) ?? undefined, "private");

  const publicUrlEnvVar = PUBLIC_URL_ENV_VARS.find((name) => present(env, name) !== null) ?? null;
  const filePublicUrl = typeof auth.publicBaseUrl === "string" && auth.publicBaseUrl.trim() ? auth.publicBaseUrl.trim() : null;
  const managedUrl = present(env, "PAPERCLIP_MANAGED_RUNTIME_PUBLIC_URL");
  const publicUrl: MicrovacAuthSetting<string | null> = publicUrlEnvVar
    ? { value: originOf(present(env, publicUrlEnvVar)!), source: "env", envVar: publicUrlEnvVar }
    : filePublicUrl
      ? { value: originOf(filePublicUrl), source: "file", envVar: null }
      : managedUrl
        ? { value: originOf(managedUrl), source: "managed", envVar: "PAPERCLIP_MANAGED_RUNTIME_PUBLIC_URL" }
        : { value: null, source: "default", envVar: null };

  const baseUrlMode = fromEnvOrFile(
    env,
    "PAPERCLIP_AUTH_BASE_URL_MODE",
    baseUrlModeOf,
    baseUrlModeOf(auth.baseUrlMode) ?? undefined,
    publicUrl.value ? "explicit" : "auto",
  );
  const signUpDisabled = fromEnvOrFile(
    env,
    "PAPERCLIP_AUTH_DISABLE_SIGN_UP",
    (raw) => raw === "true",
    typeof auth.disableSignUp === "boolean" ? auth.disableSignUp : undefined,
    false,
  );
  const fileHostnames = Array.isArray(server.allowedHostnames)
    ? server.allowedHostnames.filter((value): value is string => typeof value === "string")
    : undefined;
  const allowedHostnames = fromEnvOrFile(
    env,
    "PAPERCLIP_ALLOWED_HOSTNAMES",
    (raw) => raw.split(",").map((value) => value.trim()).filter(Boolean),
    fileHostnames,
    [],
  );
  return { deploymentMode, exposure, publicUrl, baseUrlMode, signUpDisabled, allowedHostnames };
}

/**
 * `value` as an origin when it is one: the server stores `auth.publicBaseUrl`
 * with a trailing slash at start, and the screen compares it with the origin
 * the running server uses.
 */
function originOf(value: string): string {
  try {
    const url = new URL(value);
    if (url.pathname === "/" && !url.search && !url.hash && !url.username && !url.password) return url.origin;
  } catch {
    // Not a URL: shown as written, so the admin sees what to fix.
  }
  return value;
}

/**
 * The origin of `value` when it can serve assistant connections and the auth
 * callbacks: HTTPS, or HTTP on a loopback host for development; no path,
 * query, fragment or credentials. Throws a 422 otherwise.
 */
export function normalizePublicUrl(value: string): string {
  const invalid = () =>
    unprocessable("The public URL must be an HTTPS origin such as https://microvac.example.com (HTTP is allowed on localhost only)", {
      code: "auth_public_url_invalid",
    });
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    throw invalid();
  }
  const loopback = LOOPBACK_HOSTNAMES.has(url.hostname);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) throw invalid();
  if (url.username || url.password || url.search || url.hash || url.pathname !== "/") throw invalid();
  return url.origin;
}

/** Whether the running server mounts assistant connections, per prerequisite. */
export function mcpPrerequisites(input: {
  publicMcp: boolean;
  deploymentMode: "local_trusted" | "authenticated";
  accounts: Accounts;
}): MicrovacAuthenticationStatus["mcp"] {
  const prerequisites: MicrovacAuthenticationStatus["mcp"]["prerequisites"] = [
    { id: "public_url", met: input.publicMcp },
    { id: "authenticated", met: input.deploymentMode === "authenticated" },
    { id: "instance_admin", met: input.accounts.instanceAdmins > 0 },
  ];
  return { available: prerequisites.every((prerequisite) => prerequisite.met), prerequisites };
}

export interface AuthenticationPlan {
  /** `startup.*` keys and their new values, written in one `config.json` change. */
  entries: Array<{ key: string; value: unknown }>;
  switchesToAuthenticated: boolean;
}

function assertNotFromEnv(setting: MicrovacAuthSetting<unknown>, label: string): void {
  if (setting.source !== "env" && setting.source !== "managed") return;
  throw conflict(`${label} is set by the environment variable ${setting.envVar}: change it where the server's environment is defined`, {
    code: "auth_setting_env_managed",
    envVar: setting.envVar,
  });
}

/**
 * The `config.json` keys `update` writes, or an error when the server would
 * refuse to start with the result, or when the switch would lock everyone out.
 */
export function planAuthenticationUpdate(
  file: Record<string, unknown>,
  env: Env,
  update: MicrovacAuthenticationUpdate,
  accounts: Accounts,
): AuthenticationPlan {
  const current = authenticationSettings(file, env);
  const server = section(file, "server");
  const entries: AuthenticationPlan["entries"] = [];

  let publicUrl = current.publicUrl.value;
  if (update.publicUrl !== undefined) {
    const next = update.publicUrl === null || update.publicUrl.trim() === "" ? null : normalizePublicUrl(update.publicUrl);
    if (next !== current.publicUrl.value) {
      assertNotFromEnv(current.publicUrl, "The public URL");
      assertNotFromEnv(current.baseUrlMode, "The base URL mode");
      entries.push({ key: "startup.auth.publicBaseUrl", value: next });
      const mode = next ? "explicit" : "auto";
      if (mode !== current.baseUrlMode.value) entries.push({ key: "startup.auth.baseUrlMode", value: mode });
      publicUrl = next;
    }
  }

  let signUpDisabled = current.signUpDisabled.value;
  if (update.signUpDisabled !== undefined && update.signUpDisabled !== current.signUpDisabled.value) {
    assertNotFromEnv(current.signUpDisabled, "Sign-up");
    entries.push({ key: "startup.auth.disableSignUp", value: update.signUpDisabled });
    signUpDisabled = update.signUpDisabled;
  }

  let mode = current.deploymentMode.value;
  let exposure = current.exposure.value;
  if (update.deploymentMode !== undefined && update.deploymentMode !== current.deploymentMode.value) {
    assertNotFromEnv(current.deploymentMode, "The deployment mode");
    mode = update.deploymentMode;
    entries.push({ key: "startup.server.deploymentMode", value: mode });
    if (mode === "local_trusted") {
      const host = present(env, "HOST") ?? (typeof server.host === "string" ? server.host : "127.0.0.1");
      const bind = present(env, "PAPERCLIP_BIND") ?? (typeof server.bind === "string" ? server.bind : inferBindModeFromHost(host));
      if (bind !== "loopback") {
        throw unprocessable("local_trusted only listens on a loopback address: set server.bind to loopback first (microvac configure)", {
          code: "auth_loopback_required",
        });
      }
      const fileExposure = exposureOf(server.exposure);
      if (fileExposure && fileExposure !== "private") entries.push({ key: "startup.server.exposure", value: "private" });
      exposure = "private";
    } else {
      exposure = exposureOf(server.exposure) ?? "private";
      if (present(env, "PAPERCLIP_DEPLOYMENT_EXPOSURE")) exposure = exposureOf(present(env, "PAPERCLIP_DEPLOYMENT_EXPOSURE")) ?? exposure;
    }
  }

  if (mode === "authenticated") {
    if (exposure === "public" && !publicUrl) {
      throw unprocessable("A public exposure needs a public URL: the server would refuse to start without one", {
        code: "auth_public_url_required",
      });
    }
    if (signUpDisabled && accounts.users === 0) {
      throw conflict("Sign-up is closed and nobody has an account yet: nobody could sign in after the switch. Open sign-up first.", {
        code: "auth_no_account",
      });
    }
  }

  return { entries, switchesToAuthenticated: mode === "authenticated" && current.deploymentMode.value !== "authenticated" };
}
