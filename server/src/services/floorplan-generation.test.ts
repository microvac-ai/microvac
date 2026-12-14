import { describe, expect, it, vi } from "vitest";

const storeReport = vi.fn();
vi.mock("./floorplan-report.js", () => ({
  floorplanReportService: () => ({ storeReport }),
}));

describe("runFloorplanGeneration (MON-1753)", () => {
  it("always refuses with not_implemented until MON-1754 wires the real isolated run", async () => {
    const { runFloorplanGeneration } = await import("./floorplan-generation.js");
    storeReport.mockResolvedValueOnce({ id: "r1", ok: false, refusalReason: "not_implemented" });

    const result = await runFloorplanGeneration({} as never, { companyId: "company-1" });

    expect(result).toEqual({
      ok: false,
      reason: "not_implemented",
      detail: expect.stringContaining("MON-1754"),
    });
    expect(storeReport).toHaveBeenCalledWith(
      expect.objectContaining({ companyId: "company-1", ok: false, refusalReason: "not_implemented" }),
    );
  });

  it("never fabricates an ok report", async () => {
    const { runFloorplanGeneration } = await import("./floorplan-generation.js");
    storeReport.mockResolvedValueOnce({ id: "r2", ok: false, refusalReason: "not_implemented" });

    const result = await runFloorplanGeneration({} as never, { companyId: "company-2" });

    expect(result.ok).toBe(false);
  });
});
