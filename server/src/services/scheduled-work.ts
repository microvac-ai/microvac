import { readTaskDrain } from "./task-admission.js";
import { registerDeadlineWork } from "./deadline-work.js";
import type { createDeliveryWorkCoordinator } from "./delivery-work-coordinator.js";
import { DELIVERY_QUEUES } from "./delivery-work-notifications.js";

export function registerScheduledWork(
  coordinator: Pick<ReturnType<typeof createDeliveryWorkCoordinator>, "register">,
  options: {
    retryMs: number;
    tickAgentTimers: (signal: AbortSignal) => Promise<unknown>;
    nextAgentTimerAt: () => Promise<number | null>;
    tickIssueMonitors: (signal: AbortSignal) => Promise<unknown>;
    nextIssueMonitorAt: () => Promise<number | null>;
    tickRoutines: (signal: AbortSignal) => Promise<unknown>;
    nextRoutineRunAt: () => Promise<number | null>;
    tickExpiredSecondaryRunCessions: (signal: AbortSignal) => Promise<unknown>;
    nextExpiredSecondaryRunCessionAt: () => Promise<number | null>;
    canRun: () => boolean;
  },
) {
  const routines = registerDeadlineWork(coordinator, DELIVERY_QUEUES.routineSchedules, {
    run: options.tickRoutines,
    next: options.nextRoutineRunAt,
    canRun: options.canRun,
    retryMs: options.retryMs,
  });
  const monitors = registerDeadlineWork(coordinator, DELIVERY_QUEUES.issueMonitors, {
    run: options.tickIssueMonitors,
    next: options.nextIssueMonitorAt,
    canRun: () => options.canRun() && readTaskDrain(new Date()) === null,
    retryMs: options.retryMs,
    notificationCoalesceMs: options.retryMs,
  });
  const timers = registerDeadlineWork(coordinator, DELIVERY_QUEUES.agentTimers, {
    run: options.tickAgentTimers,
    next: options.nextAgentTimerAt,
    canRun: () => options.canRun() && readTaskDrain(new Date()) === null,
    retryMs: options.retryMs,
    notificationCoalesceMs: options.retryMs,
    minimumSpacingMs: options.retryMs,
  });
  // MON-1579: periodic sweep that stops a secondary run past its yield
  // deadline and queues its durable continuation (MON-1562/1573/1583). It
  // shares this same deadline-work registry instead of running its own
  // permanent polling loop.
  const expiredSecondaryRunCessions = registerDeadlineWork(coordinator, DELIVERY_QUEUES.expiredSecondaryRunCessions, {
    run: options.tickExpiredSecondaryRunCessions,
    next: options.nextExpiredSecondaryRunCessionAt,
    canRun: () => options.canRun() && readTaskDrain(new Date()) === null,
    retryMs: options.retryMs,
    notificationCoalesceMs: options.retryMs,
  });
  return { routines, monitors, timers, expiredSecondaryRunCessions };
}
