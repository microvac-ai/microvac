import {
  MICROVAC_CI_SCRIPT_MONITOR_POLICY_ID,
  type MicrovacGlobalPolicyEnforcement,
  type MicrovacGlobalPolicyId,
} from "@paperclipai/shared";

/**
 * The catalog of Microvac global policies (docs/microvac/global-policies.md).
 * Each entry is one switch for its prompt block and, when `enforcement` is
 * `server`, for the server guard that reads the same state.
 */

export interface GlobalPolicyDefinition {
  id: MicrovacGlobalPolicyId;
  title: string;
  instructions: string;
  enforcement: MicrovacGlobalPolicyEnforcement;
  defaultEnabled: boolean;
}

export const GLOBAL_POLICY_CATALOG: readonly GlobalPolicyDefinition[] = [
  {
    id: MICROVAC_CI_SCRIPT_MONITOR_POLICY_ID,
    title: "CI watched by a script",
    instructions:
      "CI is watched by a script, never by you. After pushing a pull request, run "
      + "`microvac issue monitor-pr <issueId> --pr <url>`; for a GitHub Actions run without a pull request, "
      + "schedule a monitor of kind github_workflow_run. Then end the run: the server reads GitHub and wakes you "
      + "only on a final result. Never sleep, poll, or schedule an external_service monitor to read CI.",
    enforcement: "server",
    defaultEnabled: true,
  },
];

export function globalPolicyDefinition(id: string): GlobalPolicyDefinition | null {
  return GLOBAL_POLICY_CATALOG.find((policy) => policy.id === id) ?? null;
}
