import { describe, expect, it } from "vitest";
import { buildPublicationDueWakeIssue } from "../services/publications-due-wake.js";
import type { Publication } from "../services/publications.js";

function publication(overrides: Partial<Publication> = {}): Publication {
  return {
    id: "pub-1",
    companyId: "company-1",
    type: "linkedin_post",
    status: "scheduled",
    phaseApprovals: {},
    content: {},
    scheduledAt: new Date("2026-01-01T00:00:00.000Z"),
    outcomeLink: null,
    version: 1,
    createdByAgentId: "agent-1",
    createdByUserId: null,
    createdByRunId: "run-1",
    createdAt: new Date("2025-12-01T00:00:00.000Z"),
    updatedAt: new Date("2025-12-01T00:00:00.000Z"),
    ...overrides,
  };
}

describe("buildPublicationDueWakeIssue (MON-1788)", () => {
  it("builds a real wake issue assigned to the publication's author", () => {
    const issue = buildPublicationDueWakeIssue(publication());
    expect(issue).not.toBeNull();
    expect(issue?.companyId).toBe("company-1");
    expect(issue?.assigneeAgentId).toBe("agent-1");
    expect(issue?.originKind).toBe("publication_due");
    expect(issue?.originId).toBe("pub-1");
    expect(issue?.status).toBe("todo");
    expect(issue?.title).toContain("linkedin_post");
    expect(issue?.description).toContain("pub-1");
    expect(issue?.description).toContain("/publications/due");
  });

  it("returns null when the publication has no author agent to wake", () => {
    expect(buildPublicationDueWakeIssue(publication({ createdByAgentId: null }))).toBeNull();
  });

  it("returns null when the publication is no longer scheduled (outcome already recorded)", () => {
    expect(buildPublicationDueWakeIssue(publication({ status: "published" as Publication["status"] }))).toBeNull();
  });

  it("returns null when scheduledAt is missing", () => {
    expect(buildPublicationDueWakeIssue(publication({ scheduledAt: null }))).toBeNull();
  });

  it("is stable across a missed scan: a publication past its due date still builds the same wake issue", () => {
    const longOverdue = publication({ scheduledAt: new Date("2020-01-01T00:00:00.000Z") });
    const issue = buildPublicationDueWakeIssue(longOverdue);
    expect(issue).not.toBeNull();
    expect(issue?.originId).toBe(longOverdue.id);
  });
});
