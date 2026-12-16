import { MICROVAC_CI_SCRIPT_MONITOR_POLICY_ID } from "@paperclipai/shared";
import { AGENT_CI_MONITOR_REFUSAL, isGenericCiWaitMonitor } from "@microvac/plugin-pr-ci-monitor";
import { unprocessable } from "../../errors.js";
import { isGlobalPolicyEnabled } from "../global-policies/store.js";

export { AGENT_CI_MONITOR_REFUSAL, isGenericCiWaitMonitor } from "@microvac/plugin-pr-ci-monitor";

export function assertAgentCiWaitUsesScriptMonitor(
  actor: { type?: string | null } | null | undefined,
  monitor: unknown,
  policyEnabled: boolean = isGlobalPolicyEnabled(MICROVAC_CI_SCRIPT_MONITOR_POLICY_ID),
): void {
  if (!policyEnabled || actor?.type !== "agent") return;
  if (isGenericCiWaitMonitor(monitor)) {
    throw unprocessable(AGENT_CI_MONITOR_REFUSAL);
  }
}
