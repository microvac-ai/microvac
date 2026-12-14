import { describe, expect, it, vi } from "vitest";

const storeReport = vi.fn();
const runArchifyOnWorkspace = vi.fn();

vi.mock("./archify-report.js", () => ({
  archifyReportService: () => ({ storeReport }),
}));
vi.mock("./archify-run.js", () => ({
  ARCHIFY_VERSION: "3.3.5",
  ArchifyRunRefusalError: class ArchifyRunRefusalError extends Error {
    constructor(public reason: string, public detail: string) {
      super(detail);
    }
  },
  runArchifyOnWorkspace: (...args: unknown[]) => runArchifyOnWorkspace(...args),
}));

const companyId = "11111111-1111-4111-8111-111111111111";
const projectWorkspaceId = "22222222-2222-4222-8222-222222222222";

function fakeDb(workspace: Record<string, unknown> | null) {
  return {
    select: () => ({
      from: () => ({
        where: () => ({
          limit: async () => (workspace ? [workspace] : []),
        }),
      }),
    }),
  } as never;
}

describe("runArchifyAnalysis (MON-1762: thin plugin orchestration)", () => {
  it("refuses with no_local_checkout and stores it, never calling Archify, when the workspace has no cwd", async () => {
    const { runArchifyAnalysis } = await import("./archify-analysis.js");
    const db = fakeDb({ id: projectWorkspaceId, companyId, cwd: null, repoUrl: null, name: "primary" });

    const result = await runArchifyAnalysis(db, { companyId, projectWorkspaceId });

    expect(result).toMatchObject({ ok: false, reason: "no_local_checkout" });
    expect(runArchifyOnWorkspace).not.toHaveBeenCalled();
    expect(storeReport).toHaveBeenCalledWith(expect.objectContaining({ ok: false, refusalReason: "no_local_checkout" }));
  });

  it("refuses with workspace_not_found for a workspace belonging to a different company", async () => {
    const { runArchifyAnalysis } = await import("./archify-analysis.js");
    const db = fakeDb({ id: projectWorkspaceId, companyId: "other-company", cwd: "/repos/x", name: "primary" });

    const result = await runArchifyAnalysis(db, { companyId, projectWorkspaceId });

    expect(result).toMatchObject({ ok: false, reason: "workspace_not_found" });
  });

  it("runs Archify and stores a successful report with its provenance", async () => {
    const { runArchifyAnalysis } = await import("./archify-analysis.js");
    runArchifyOnWorkspace.mockResolvedValueOnce({ commitSha: "a".repeat(40), html: "<html></html>" });
    storeReport.mockResolvedValueOnce({ id: "r1", ok: true });
    const db = fakeDb({ id: projectWorkspaceId, companyId, cwd: "/repos/fixture", repoUrl: null, name: "primary" });

    const result = await runArchifyAnalysis(db, { companyId, projectWorkspaceId });

    expect(result).toEqual({ ok: true, report: { id: "r1", ok: true } });
    expect(storeReport).toHaveBeenCalledWith(
      expect.objectContaining({ ok: true, html: "<html></html>", commitSha: "a".repeat(40) }),
    );
  });

  it("stores a refusal with Archify's machine reason, never fabricating success", async () => {
    const { runArchifyAnalysis, } = await import("./archify-analysis.js");
    const { ArchifyRunRefusalError } = (await import("./archify-run.js")) as unknown as {
      ArchifyRunRefusalError: new (reason: string, detail: string) => Error;
    };
    runArchifyOnWorkspace.mockRejectedValueOnce(new ArchifyRunRefusalError("run_failed", "archify exited 1"));
    const db = fakeDb({ id: projectWorkspaceId, companyId, cwd: "/repos/fixture", repoUrl: null, name: "primary" });

    const result = await runArchifyAnalysis(db, { companyId, projectWorkspaceId });

    expect(result).toMatchObject({ ok: false, reason: "run_failed" });
    expect(storeReport).toHaveBeenCalledWith(expect.objectContaining({ ok: false, refusalReason: "run_failed" }));
  });
});
