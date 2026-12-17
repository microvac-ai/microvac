import { afterEach, describe, expect, it, vi } from "vitest";

const generate = vi.fn();
const loadEnabledCompaniesMock = vi.fn();

vi.mock("../services/summary-slots.js", () => ({
  summarySlotService: () => ({ generate }),
}));
vi.mock("../services/heartbeat.js", () => ({ heartbeatService: () => ({}) }));
vi.mock("../services/issue-assignment-wakeup.js", () => ({ queueIssueAssignmentWakeup: vi.fn() }));
vi.mock("../services/instance-settings.js", () => ({
  instanceSettingsService: () => ({ getExperimental: async () => ({ enableSummaries: true }) }),
}));
vi.mock("../middleware/logger.js", () => ({ logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }));

const worker = await import("../services/dashboard-activity-summary-worker.js");

type Task = {
  run: (signal: AbortSignal) => Promise<unknown>;
  hasPending: () => Promise<boolean>;
  nextRunAt?: () => number | null;
};

function register(): Task {
  let task: Task | null = null;
  const coordinator = {
    register: (_queue: unknown, registered: Task) => {
      task = registered;
      return { wake() {}, async stop() {} };
    },
  };
  // The database is only reached through the injected company loader.
  worker.registerDashboardActivitySummaryWork({} as never, coordinator as never, {
    loadEnabledCompanies: loadEnabledCompaniesMock,
  });
  return task!;
}

describe("dashboard activity summary worker backoff", () => {
  afterEach(() => {
    generate.mockReset();
    loadEnabledCompaniesMock.mockReset();
  });

  it("does not retry a company in a tight loop after a generation error", async () => {
    const companyId = "11111111-1111-4111-8111-111111111111";
    loadEnabledCompaniesMock.mockResolvedValue([{ companyId, periodHours: 24, dueAt: Date.now() - 1 }]);
    generate.mockRejectedValue(new Error("Invalid summary slot selector"));
    const task = register();

    await task.run(new AbortController().signal);
    expect(generate).toHaveBeenCalledTimes(1);

    expect(await task.hasPending()).toBe(false);
    const next = task.nextRunAt?.() ?? 0;
    expect(next - Date.now()).toBeGreaterThan(worker.failedAttemptRetryMs(24) - 5_000);

    await task.run(new AbortController().signal);
    expect(generate).toHaveBeenCalledTimes(1);
  });
});
