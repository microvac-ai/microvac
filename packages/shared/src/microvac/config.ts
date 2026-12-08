/**
 * Configuration catalog, config tools and configuration journal (ADR 0013).
 * One server service lists every key an LLM may touch, reads and writes it,
 * and journals each write with its before and after values.
 *
 * Key ids:
 * - `instance.general.<field>` and `instance.experimental.<field>`: instance settings;
 * - `plugins.<entry id>.config.<dotted path>`: a field of a `microvac.yml` plugin's config;
 * - `plugins.<entry id>.disabled`: whether that plugin is stopped;
 * - `microvac.<field>`: a Microvac policy setting (ADR 0014), such as the delegation mode;
 * - `startup.<dotted path>`: a key of the instance startup file `config.json`.
 */

import type { PluginConfigScalarValue } from "./plugin-settings.js";

export type MicrovacConfigScope = "instance" | "plugin" | "startup";

export type MicrovacConfigValueType = "boolean" | "string" | "number" | "choice" | "object" | "json";

/** ADR 0014: a risky change waits for a human answer; a reversible one applies at once. */
export type MicrovacConfigRisk = "reversible" | "risky";

/** Value shown for a secret key: never its content. */
export type MicrovacConfigSecretState = "set" | "unset";

export interface MicrovacConfigKey {
  key: string;
  scope: MicrovacConfigScope;
  type: MicrovacConfigValueType;
  /** Short label (the UI's), when one exists. */
  title: string | null;
  /** What the key does; null when nobody wrote a description yet. */
  description: string | null;
  /** Allowed values of a `choice`. */
  options?: PluginConfigScalarValue[];
  secret: boolean;
  /** Current value; a secret shows `set` or `unset`. */
  value: unknown;
  default?: unknown;
  /** Risk class of a write to this key, decided by the server. */
  risk: MicrovacConfigRisk;
  /** Plugin entry id, for a plugin key. */
  pluginId?: string;
}

export interface MicrovacConfigPluginSkill {
  pluginId: string;
  pluginName: string;
  /** Markdown the plugin ships (`microvac.skill` in its `package.json`). */
  skill: string;
}

/** `describe(query?)`: the matching keys and the skills of the plugins they belong to. */
export interface MicrovacConfigDescription {
  keys: MicrovacConfigKey[];
  skills: MicrovacConfigPluginSkill[];
}

export type MicrovacConfigActorType = "user" | "agent" | "mcp" | "system";

export interface MicrovacConfigActor {
  type: MicrovacConfigActorType;
  id: string;
  agentId?: string | null;
  runId?: string | null;
}

/** Whether the request came straight from the instance admin (ADR 0014). */
export type MicrovacConfigOrigin = "direct" | "delegated";

/** A numbered entry of the configuration journal. */
export interface MicrovacConfigChange {
  number: number;
  key: string;
  scope: MicrovacConfigScope;
  /** Value before the change; null for a secret (see `secretChange`). */
  before: unknown;
  after: unknown;
  /** For a secret key, what happened to it; its value is never journaled. */
  secretChange?: "set" | "cleared";
  actor: MicrovacConfigActor;
  origin: MicrovacConfigOrigin;
  confirmationId: string | null;
  /** The change this entry undoes. */
  undoOf: number | null;
  /** Undo can restore `before`: false for secrets. */
  undoable: boolean;
  at: string;
}

/** `POST /microvac/config/read`. */
export interface MicrovacConfigReadRequest {
  keys: string[];
}

export interface MicrovacConfigReadResult {
  values: Record<string, unknown>;
  /** Requested keys the catalog does not know. */
  unknown: string[];
}

/** `POST /microvac/config/set`. */
export interface MicrovacConfigSetRequest {
  key: string;
  value: unknown;
}

/** What happens to a delegated request (ADR 0014): confirm every write, refuse it, or execute it like a direct one. */
export type MicrovacDelegationMode = "confirm" | "refuse" | "execute";

export const MICROVAC_DELEGATION_MODES: readonly MicrovacDelegationMode[] = ["confirm", "refuse", "execute"];

/** Why a change waits for a human answer. */
export type MicrovacConfirmationReason = "risky" | "delegated";

export type MicrovacConfirmationStatus = "pending" | "applied" | "rejected" | "expired" | "failed";

/** A change held by the server until a human answers (ADR 0014, configuration confirmation). */
export interface MicrovacConfigConfirmation {
  id: string;
  key: string;
  /** Value to write; never a secret (secrets go through a link). */
  value: unknown;
  /** Value when the change was asked. */
  before: unknown;
  reason: MicrovacConfirmationReason;
  status: MicrovacConfirmationStatus;
  actor: MicrovacConfigActor;
  origin: MicrovacConfigOrigin;
  /** The journal change this one undoes, for an undo that waits. */
  undoOf: number | null;
  /** Where the card is: the issue of the asking run and its interaction. */
  companyId: string | null;
  issueId: string | null;
  interactionId: string | null;
  createdAt: string;
  expiresAt: string;
  resolvedAt: string | null;
  resolvedByUserId: string | null;
  /** Why the change failed or was not applied. */
  error: string | null;
  /** Journal entries the applied change added. */
  changeNumbers: number[];
}

/**
 * What a write did:
 * - `applied`: the journal entries it added;
 * - `unchanged`: the value was already set;
 * - `pending`: a human must answer `confirmation` first;
 * - `secret_link`: a secret is pasted by a human at `url`, never sent through the config tools.
 */
export interface MicrovacConfigWriteResult {
  status: "applied" | "unchanged" | "pending" | "secret_link";
  changes: MicrovacConfigChange[];
  key: MicrovacConfigKey;
  confirmation?: MicrovacConfigConfirmation;
  url?: string;
}

/** An agent and whether it holds Configure Microvac (granted by a human, or implied, as for Daneel). */
export interface MicrovacConfigGrant {
  agentId: string;
  agentName: string;
  companyId: string;
  companyName: string;
  granted: boolean;
  /** Held without a grant (Daneel); cannot be revoked here. */
  implicit: boolean;
}

/** `PUT /microvac/config/grants/:agentId`. */
export interface MicrovacConfigGrantRequest {
  granted: boolean;
}

/** `POST /microvac/config/undo`. */
export interface MicrovacConfigUndoRequest {
  change: number;
}

/** Daneel's setup in one company (ADR 0013). */
export interface MicrovacDaneelStatus {
  /** Whether `microvac.yml` runs the Daneel plugin. */
  enabled: boolean;
  /** The company's Daneel agent, when provisioned and not terminated. */
  agent: { id: string; name: string; status: string } | null;
  /** The agent code change issues are assigned to (`codeChangeAssignee`), when it resolves in this company. */
  codeChangeAssignee: { id: string; name: string } | null;
  /** The agent "Report to agent" on the Blocked page assigns to: the setting, else Daneel. */
  reportToAgentId: string | null;
  reportToSource: "setting" | "daneel" | null;
}

/**
 * Phase of the startup safety net after a `config.json` change (ADR 0014):
 * the server restarts, then the new file waits for a human to keep it until
 * the window ends; otherwise, or when the server does not come back, the
 * previous file is restored and the server restarted.
 */
export type MicrovacStartupPhase = "restarting" | "waiting" | "kept" | "restoring" | "restored" | "done" | "failed";

/** `GET /microvac/config/startup`: the last `config.json` change and its safety net. */
export interface MicrovacStartupStatus {
  /** Null when no `config.json` change was made through the config tools yet. */
  change: {
    id: string;
    phase: MicrovacStartupPhase;
    keys: string[];
    changeNumbers: number[];
    requestedAt: string;
    /** End of the confirmation window, while waiting. */
    deadline: string | null;
    windowMinutes: number;
    message: string | null;
  } | null;
}

/** Where an authentication setting comes from (ADR 0024). */
export type MicrovacAuthSettingSource = "env" | "file" | "default" | "managed";

/** One authentication setting: its value for the next start, and where it comes from. */
export interface MicrovacAuthSetting<T> {
  value: T;
  source: MicrovacAuthSettingSource;
  /** The environment variable that sets it, when `source` is `env`: change it there, not here. */
  envVar: string | null;
}

/** A prerequisite of assistant connections (MCP), checked on the running server. */
export interface MicrovacMcpPrerequisite {
  id: "public_url" | "authenticated" | "instance_admin";
  met: boolean;
}

/** `GET /microvac/config/authentication`: the instance's authentication (ADR 0024). */
export interface MicrovacAuthenticationStatus {
  /** Values `config.json` and the environment give the next start. */
  deploymentMode: MicrovacAuthSetting<"local_trusted" | "authenticated">;
  exposure: MicrovacAuthSetting<"private" | "public">;
  publicUrl: MicrovacAuthSetting<string | null>;
  baseUrlMode: MicrovacAuthSetting<"auto" | "explicit">;
  signUpDisabled: MicrovacAuthSetting<boolean>;
  allowedHostnames: MicrovacAuthSetting<string[]>;
  /** What the running server uses; differs from the values above until a restart applies them. */
  running: { deploymentMode: "local_trusted" | "authenticated"; exposure: "private" | "public"; publicUrl: string | null };
  /** Whether this server may rewrite its `config.json` (not on a cloud-managed instance). */
  editable: boolean;
  /** Accounts of real people (not the local board user), and whether one is an instance admin. */
  accounts: { users: number; instanceAdmins: number };
  /** Assistant connections (MCP): available once every prerequisite is met. */
  mcp: { available: boolean; prerequisites: MicrovacMcpPrerequisite[] };
}

/** `POST /microvac/config/authentication`: what the instance admin changes; absent fields stay. */
export interface MicrovacAuthenticationUpdate {
  deploymentMode?: "local_trusted" | "authenticated";
  /** An HTTPS origin, or an HTTP loopback origin; null clears it (back to automatic). */
  publicUrl?: string | null;
  signUpDisabled?: boolean;
}

/** The answer to an authentication update: the `config.json` write, and how to take the instance over after a switch. */
export interface MicrovacAuthenticationUpdateResult {
  status: "applied" | "unchanged";
  changes: MicrovacConfigChange[];
  /**
   * After a switch to `authenticated` while no real person is instance admin:
   * the one-time link (path) that hands the instance to the account opening it.
   */
  boardClaimPath: string | null;
}
