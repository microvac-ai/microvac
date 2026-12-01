/** Levels `hermes chat --reasoning` accepts (Hermes Agent v0.23). */
export const HERMES_REASONING_LEVELS = ["none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra"] as const;

export type HermesReasoningLevel = (typeof HERMES_REASONING_LEVELS)[number];

const REASONING_FLAGS = new Set(["--reasoning", "--reasoning-effort"]);

function isReasoningLevel(value: unknown): value is HermesReasoningLevel {
  return typeof value === "string" && (HERMES_REASONING_LEVELS as readonly string[]).includes(value);
}

/**
 * The `--reasoning` arguments for `config.reasoningEffort` (run settings or
 * agent config). A configured effort wins over a reasoning flag in
 * `extraArgs`, which is dropped so Hermes does not receive two.
 */
export function hermesReasoningArgs(
  config: Record<string, unknown>,
  extraArgs: string[] | undefined,
): { args: string[]; extraArgs: string[] | undefined } {
  const effort = config.reasoningEffort;
  if (!isReasoningLevel(effort)) return { args: [], extraArgs };
  const kept: string[] = [];
  for (let index = 0; index < (extraArgs?.length ?? 0); index += 1) {
    const arg = extraArgs![index]!;
    if (REASONING_FLAGS.has(arg)) {
      index += 1;
      continue;
    }
    if ([...REASONING_FLAGS].some((flag) => arg.startsWith(`${flag}=`))) continue;
    kept.push(arg);
  }
  return { args: ["--reasoning", effort], extraArgs: extraArgs && kept };
}
