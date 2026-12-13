export function scheduledMonitorCheckAt<T extends Date | string>(facts: {
  nextCheckAt: T | null | undefined;
  monitorStatus: unknown;
  executionRunId: string | null | undefined;
}): T | null {
  const { nextCheckAt, monitorStatus, executionRunId } = facts;
  if (executionRunId || !nextCheckAt || (monitorStatus && monitorStatus !== "scheduled")) return null;
  return Number.isNaN(new Date(nextCheckAt).getTime()) ? null : nextCheckAt;
}
