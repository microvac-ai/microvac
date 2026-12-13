// Microvac global policies (docs/microvac/global-policies.md): instance-wide
// rules for every agent of every company. One switch per policy turns on both
// its prompt text and, when it has one, its server guard. The contract is
// shared by the server (state, journal, guards, prompt injection) and the UI
// (Settings).

/** "CI is watched by a script, never by the agent" (MON-1568). */
export const MICROVAC_CI_SCRIPT_MONITOR_POLICY_ID = "ci-script-monitor";

export const MICROVAC_GLOBAL_POLICY_IDS = [MICROVAC_CI_SCRIPT_MONITOR_POLICY_ID] as const;

export type MicrovacGlobalPolicyId = (typeof MICROVAC_GLOBAL_POLICY_IDS)[number];

/** `server`: a server guard refuses the forbidden action; `guidance`: prompt text only. */
export type MicrovacGlobalPolicyEnforcement = "server" | "guidance";

export interface MicrovacGlobalPolicyActor {
  type: "user" | "agent";
  id: string;
}

export interface MicrovacGlobalPolicy {
  id: MicrovacGlobalPolicyId;
  title: string;
  /** The block injected before the company and agent instructions while the policy is on. */
  instructions: string;
  enforcement: MicrovacGlobalPolicyEnforcement;
  defaultEnabled: boolean;
  enabled: boolean;
  /** Last switch; null while the policy has its default state. */
  changedAt: string | null;
  changedBy: MicrovacGlobalPolicyActor | null;
}

export interface MicrovacGlobalPolicies {
  /** Increases by one at each switch; send it back as `expectedRevision` to refuse a concurrent change. */
  revision: number;
  policies: MicrovacGlobalPolicy[];
}

/** One journal entry: who switched which policy, when, from what to what. */
export interface MicrovacGlobalPolicyChange {
  /** Increasing, never reused. */
  number: number;
  policyId: MicrovacGlobalPolicyId;
  enabled: boolean;
  previousEnabled: boolean;
  /** The store revision this change produced. */
  revision: number;
  actor: MicrovacGlobalPolicyActor;
  at: string;
}

export interface MicrovacGlobalPolicySwitchRequest {
  enabled: boolean;
  /** When set, the switch is refused with 409 if the revision moved meanwhile. */
  expectedRevision?: number;
}

export interface MicrovacGlobalPolicySwitchResult {
  /** False when the policy already had the requested state: nothing is journaled. */
  changed: boolean;
  revision: number;
  policy: MicrovacGlobalPolicy;
  change: MicrovacGlobalPolicyChange | null;
}

export function isMicrovacGlobalPolicyId(value: unknown): value is MicrovacGlobalPolicyId {
  return typeof value === "string" && (MICROVAC_GLOBAL_POLICY_IDS as readonly string[]).includes(value);
}

/**
 * The live policy state, in-process only: the server's global policy store
 * (server/src/microvac/global-policies/store.ts) registers itself here at
 * boot, so every adapter module in the same process reads the same switches
 * without importing server-internal code or serializing state through a run's
 * context. No registration (a server started without the Microvac kernel, or
 * a test that never mounts a store) means no policy block, matching the
 * guards' own unmounted fallback.
 */
export type MicrovacGlobalPolicyPromptSource = () => readonly Pick<MicrovacGlobalPolicy, "instructions" | "enabled">[];

let activePromptSource: MicrovacGlobalPolicyPromptSource | null = null;

/** Registers the live policy snapshot source; returns the matching unregister. */
export function registerMicrovacGlobalPoliciesPromptSource(source: MicrovacGlobalPolicyPromptSource): () => void {
  activePromptSource = source;
  return () => {
    if (activePromptSource === source) activePromptSource = null;
  };
}

/**
 * The block every adapter prepends first in a run's prompt, before the
 * company and agent instructions (docs/microvac/global-policies.md): the
 * `instructions` of each enabled policy, in catalog order, separated by a
 * blank line. Empty when no policy is enabled or none is registered.
 */
export function activeMicrovacGlobalPoliciesPromptBlock(): string {
  if (!activePromptSource) return "";
  return activePromptSource()
    .filter((policy) => policy.enabled)
    .map((policy) => policy.instructions.trim())
    .filter((text) => text.length > 0)
    .join("\n\n");
}
