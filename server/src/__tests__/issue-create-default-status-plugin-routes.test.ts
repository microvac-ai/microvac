import express from "express";
import request from "supertest";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// Regression test for MON-1276: `applyCreateIssueStatusDefault` (the Express
// middleware that fills `status` before any route handler or service code
// runs) used to hardcode "backlog" for unassigned creates, completely
// bypassing the `issue-defaults` plugin's configured default — the plugin
// setting only ever reached `services/issues.ts`'s own fallback, which is
// dead code on every request that goes through these two routes. This test
// exercises the real Express route (not just the service layer) so a
// regression here is caught where it actually ships: at the HTTP boundary.
const mockDefaultIssueCreateStatus = vi.hoisted(() => vi.fn<() => "todo" | "backlog">(() => "todo"));
vi.mock("../microvac/issue-default-status.js", () => ({
  defaultIssueCreateStatus: mockDefaultIssueCreateStatus,
}));

const mockWakeup = vi.hoisted(() => vi.fn(async () => undefined));
const mockLogActivity = vi.hoisted(() => vi.fn(async () => undefined));
const mockIssueService = vi.hoisted(() => ({
  create: vi.fn(),
  createChild: vi.fn(),
  getById: vi.fn(),
  getByIdentifier: vi.fn(async () => null),
  getComment: vi.fn(),
  getCommentCursor: vi.fn(),
  getRelationSummaries: vi.fn(),
  listWakeableBlockedDependents: vi.fn(),
  unblockReadyDependentsWithoutAssignee: vi.fn(async () => []),
  getWakeableParentAfterChildCompletion: vi.fn(),
  findMentionedAgents: vi.fn(async () => []),
}));

vi.mock("../services/human-directed-work.js", () => ({
  retainBacklogHumanAssignment: vi.fn(async () => undefined),
}));

vi.mock("../services/index.js", () => ({
  accessService: () => ({
    canUser: vi.fn(async () => true),
    decide: vi.fn(async (input: { action?: string }) => ({
      allowed: true,
      action: input.action,
      reason: "allow_explicit_grant",
      explanation: "Allowed by test grant.",
    })),
    hasPermission: vi.fn(async () => true),
  }),
  agentService: () => ({
    getById: vi.fn(async () => null),
    resolveByReference: vi.fn(async (_companyId: string, reference: string) => ({
      ambiguous: false,
      agent: {
        id: reference,
        companyId: "company-1",
        status: "active",
        orgChainHealth: { status: "healthy" },
      },
    })),
  }),
  companySkillService: () => ({
    completeTestRunForIssue: vi.fn(async () => null),
  }),
  companyService: () => ({
    getById: vi.fn(async () => ({ id: "company-1" })),
  }),
  documentAnnotationService: () => ({ remapOpenThreadsForDocument: async () => [] }),
  documentService: () => ({
    getIssueDocumentPayload: vi.fn(async () => ({})),
  }),
  executionWorkspaceService: () => ({
    getById: vi.fn(async () => null),
  }),
  feedbackService: () => ({
    listIssueVotesForUser: vi.fn(async () => []),
  }),
  goalService: () => ({
    getById: vi.fn(async () => null),
    getDefaultCompanyGoal: vi.fn(async () => null),
  }),
  heartbeatService: () => ({
    wakeup: mockWakeup,
    reportRunActivity: vi.fn(async () => undefined),
  }),
  getIssueContinuationSummaryDocument: vi.fn(async () => null),
  instanceSettingsService: () => ({
    get: vi.fn(async () => ({
      id: "instance-settings-1",
      general: {
        censorUsernameInLogs: false,
        feedbackDataSharingPreference: "prompt",
      },
    })),
    listCompanyIds: vi.fn(async () => ["company-1"]),
  }),
  issueApprovalService: () => ({}),
  issueRecoveryActionService: () => ({
    getActiveForIssue: vi.fn(async () => null),
    listActiveForIssues: vi.fn(async () => new Map()),
  }),
  issueReferenceService: () => ({
    deleteDocumentSource: async () => undefined,
    diffIssueReferenceSummary: () => ({
      addedReferencedIssues: [],
      removedReferencedIssues: [],
      currentReferencedIssues: [],
    }),
    emptySummary: () => ({ outbound: [], inbound: [] }),
    listIssueReferenceSummary: async () => ({ outbound: [], inbound: [] }),
    syncComment: async () => undefined,
    syncDocument: async () => undefined,
    syncIssue: async () => undefined,
  }),
  issueThreadInteractionService: () => ({
    listForIssue: vi.fn(async () => []),
    expireRequestConfirmationsSupersededByComment: vi.fn(async () => []),
    expireStaleRequestConfirmationsForIssueDocument: vi.fn(async () => []),
  }),
  issueService: () => mockIssueService,
  logActivity: mockLogActivity,
  projectService: () => ({
    getById: vi.fn(async () => null),
    listByIds: vi.fn(async () => []),
  }),
  routineService: () => ({
    syncRunStatusForIssue: vi.fn(async () => undefined),
  }),
  workProductService: () => ({
    listForIssue: vi.fn(async () => []),
  }),
}));

vi.mock("../services/fast-responses.js", () => ({
  enqueueFastResponse: vi.fn(async () => undefined),
}));

async function createApp() {
  const [{ issueRoutes }, { errorHandler }] = await Promise.all([
    vi.importActual<typeof import("../routes/issues.js")>("../routes/issues.js"),
    vi.importActual<typeof import("../middleware/index.js")>("../middleware/index.js"),
  ]);
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as any).actor = {
      type: "board",
      userId: "local-board",
      companyIds: ["company-1"],
      source: "local_implicit",
      isInstanceAdmin: false,
    };
    next();
  });
  app.use("/api", issueRoutes({ transaction: async (effect: (tx: unknown) => unknown) => effect({}) } as any, {} as any));
  app.use(errorHandler);
  return app;
}

function makeIssue(input: { id: string; title: string; status: string; assigneeAgentId?: string | null }) {
  return {
    id: input.id,
    companyId: "company-1",
    identifier: "PAP-3700",
    title: input.title,
    description: null,
    status: input.status,
    priority: "medium",
    parentId: null,
    assigneeAgentId: input.assigneeAgentId ?? null,
    assigneeUserId: null,
    createdByAgentId: null,
    createdByUserId: "local-board",
    executionWorkspaceId: null,
    labels: [],
    labelIds: [],
  };
}

describe("issue-defaults plugin status applied at the HTTP create route (MON-1276)", () => {
  // Same cold-import cost note as issue-assigned-backlog-contract-routes.test.ts:
  // warm the module graph once so later tests stay under the per-test timeout.
  beforeAll(async () => {
    await createApp();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    mockDefaultIssueCreateStatus.mockReturnValue("todo");
    mockIssueService.create.mockImplementation(async (_companyId: string, data: Record<string, unknown>) =>
      makeIssue({
        id: String(data.id ?? "issue-1"),
        title: String(data.title),
        status: String(data.status),
        assigneeAgentId: data.assigneeAgentId as string | null | undefined,
      }));
    mockIssueService.getRelationSummaries.mockResolvedValue({ blockedBy: [], blocks: [] });
    mockIssueService.listWakeableBlockedDependents.mockResolvedValue([]);
    mockIssueService.getWakeableParentAfterChildCompletion.mockResolvedValue(null);
  });

  it("applies the plugin's configured status to an unassigned create with no explicit status", async () => {
    mockDefaultIssueCreateStatus.mockReturnValue("todo");

    const res = await request(await createApp())
      .post("/api/companies/company-1/issues")
      .send({ title: "Unassigned work, no status given" });

    expect(res.status).toBe(201);
    expect(mockDefaultIssueCreateStatus).toHaveBeenCalled();
    expect(mockIssueService.create).toHaveBeenCalledWith(
      "company-1",
      expect.objectContaining({ title: "Unassigned work, no status given", status: "todo" }),
    );
    expect(res.body).toEqual(expect.objectContaining({ status: "todo" }));
  });

  it("still parks an unassigned create as backlog when the plugin is configured for backlog", async () => {
    mockDefaultIssueCreateStatus.mockReturnValue("backlog");

    const res = await request(await createApp())
      .post("/api/companies/company-1/issues")
      .send({ title: "Unassigned work, plugin set to backlog" });

    expect(res.status).toBe(201);
    expect(mockIssueService.create).toHaveBeenCalledWith(
      "company-1",
      expect.objectContaining({ title: "Unassigned work, plugin set to backlog", status: "backlog" }),
    );
    expect(res.body).toEqual(expect.objectContaining({ status: "backlog" }));
  });

  it("still respects an explicit status regardless of the plugin's configured default", async () => {
    mockDefaultIssueCreateStatus.mockReturnValue("todo");

    const res = await request(await createApp())
      .post("/api/companies/company-1/issues")
      .send({ title: "Explicitly parked work", status: "backlog" });

    expect(res.status).toBe(201);
    expect(mockIssueService.create).toHaveBeenCalledWith(
      "company-1",
      expect.objectContaining({ title: "Explicitly parked work", status: "backlog" }),
    );
    expect(res.body).toEqual(expect.objectContaining({ status: "backlog" }));
  });
});
