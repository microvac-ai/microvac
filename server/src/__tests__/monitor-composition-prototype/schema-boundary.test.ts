import { describe, expect, it } from "vitest";
import { setTaskMonitorSchema } from "../../services/issue-monitors.js";

const future = "2026-01-01T02:00:00.000Z";

describe("set_task_monitor schema boundary", () => {
  it("captures a proxy's date getter as data before the service receives it", () => {
    let reads = 0;
    const source = { notes: "check", get nextCheckAt() { reads++; return future; } };
    const parsed = setTaskMonitorSchema.parse({ idempotencyKey: "test", monitor: new Proxy(source, {}) });
    expect(reads).toBe(1);
    expect(Object.is(parsed.monitor, source)).toBe(false);
    expect(Object.getOwnPropertyDescriptor(parsed.monitor, "nextCheckAt")?.get).toBeUndefined();
    expect(parsed.monitor?.nextCheckAt).toBe(future);
    expect(reads).toBe(1);
  });

  it("rejects an unknown function property without invoking its getter", () => {
    let reads = 0;
    const source = { nextCheckAt: future, notes: "check", get extra() { reads++; return () => {}; } };
    expect(setTaskMonitorSchema.safeParse({ idempotencyKey: "test", monitor: source }).success).toBe(false);
    expect(reads).toBe(0);
  });

  it("characterizes an inherited date at the schema boundary", () => {
    let reads = 0;
    const source = Object.assign(Object.create({ get nextCheckAt() { reads++; return future; } }), { notes: "check" });
    const result = setTaskMonitorSchema.safeParse({ idempotencyKey: "test", monitor: source });
    expect(result.success).toBe(true);
    if (!result.success) throw new Error("expected inherited date to parse");
    expect(result.data.monitor?.nextCheckAt).toBe(future);
    expect(Object.getOwnPropertyDescriptor(result.data.monitor, "nextCheckAt")?.get).toBeUndefined();
    expect(reads).toBe(1);
  });
});
