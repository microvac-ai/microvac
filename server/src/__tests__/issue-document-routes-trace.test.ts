import express from "express";
import request from "supertest";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// Records, for each document route, the ordered effects and the response.
// The snapshot protects the order: access check, write, reference sync, activity log, recovery.
const issueId = "11111111-1111-4111-8111-111111111111";
const companyId = "22222222-2222-4222-8222-222222222222";
const threadId = "55555555-5555-4555-8555-555555555555";
const revisionId = "44444444-4444-4444-8444-444444444444";
const assigneeAgentId = "99999999-9999-4999-8999-999999999999";
const documents = `/api/issues/${issueId}/documents`;

const trace = vi.hoisted(() => [] as unknown[]);
const state = vi.hoisted(() => ({ found: true, changed: true, created: false }));
const recorded = vi.hoisted(() => (service: string, replies: Record<string, (...args: any[]) => unknown>) =>
  Object.fromEntries(Object.entries(replies).map(([name, reply]) => [name, async (...args: unknown[]) => {
    trace.push({ call: `${service}.${name}`, args });
    return reply(...args);
  }])));

const doc = {
  id: "document-1", companyId, issueId, key: "plan", title: "Plan", format: "markdown", body: "Body",
  latestRevisionId: revisionId, latestRevisionNumber: 2, lockedAt: "2026-05-14T12:00:00.000Z",
};
const comment = { id: "comment-1", threadId, body: "Please review PAP-1" };
const thread = {
  id: threadId, documentId: doc.id, documentKey: "plan", status: "open", currentRevisionNumber: 2,
  selectedText: "selected text", anchorState: "active", anchorConfidence: "exact", comments: [comment],
};
const related = { id: "issue-2", identifier: "PAP-1", title: "Related", status: "todo" };

const documentsSvc = recorded("documents", {
  listIssueDocuments: () => [doc],
  getIssueDocumentByKey: () => (state.found ? doc : null),
  getIssueDocumentRevision: () => (state.found ? { id: revisionId, body: "Old" } : null),
  listIssueDocumentRevisions: () => [{ id: revisionId }],
  upsertIssueDocument: () => ({ created: state.created, document: doc, redirectedFromLockedDocument: null }),
  lockIssueDocument: () => ({ changed: state.changed, document: doc }),
  unlockIssueDocument: () => ({ changed: state.changed, document: doc }),
  deleteIssueDocument: () => (state.found ? doc : null),
  restoreIssueDocumentRevision: () => ({ document: doc, restoredFromRevisionId: revisionId, restoredFromRevisionNumber: 1 }),
});
const annotationsSvc = recorded("annotations", {
  listThreadsForIssueDocument: () => [thread],
  getThreadForIssueDocument: () => (state.found ? thread : null),
  createThread: () => thread,
  addComment: () => comment,
  updateThread: (_issueId, _key, _threadId, body) => ({ ...thread, status: body.status }),
  remapOpenThreadsForDocument: () => [{ thread, snapshot: { id: "snapshot-1" } }],
  setCommentReaction: ({ present }) => ({
    thread, comment, changed: state.changed, firstAdd: present,
    questionWakeRequestId: "wake-1", questionWakeAgentId: assigneeAgentId,
  }),
});
const referencesSvc = {
  ...recorded("references", {
    listIssueReferenceSummary: () => ({ outbound: [], inbound: [] }),
    syncAnnotationComment: () => undefined,
    syncDocument: () => undefined,
    deleteDocumentSource: () => undefined,
  }),
  emptySummary: () => ({ outbound: [], inbound: [] }),
  diffIssueReferenceSummary: () => ({
    addedReferencedIssues: [related], removedReferencedIssues: [], currentReferencedIssues: [related],
  }),
};

const noService = () => ({});
vi.mock("../services/external-objects.js", async (original) => ({
  ...(await original<object>()),
  externalObjectService: () => recorded("externalObjects", { syncDocumentSafely: () => undefined }),
}));
vi.mock("../services/index.js", () => ({
  accessService: () => ({
    canUser: async () => true,
    hasPermission: async () => false,
    decide: async ({ action }: { action: string }) => {
      trace.push({ call: "access.decide", action });
      return { allowed: true, action, reason: "allow_test", explanation: "Allowed by the test." };
    },
  }),
  agentService: () => ({ getById: async () => null, list: async () => [] }),
  companyService: () => ({ getById: async () => ({ id: companyId }) }),
  companySkillService: noService,
  documentAnnotationService: () => annotationsSvc,
  documentService: () => documentsSvc,
  environmentService: noService,
  executionWorkspaceService: noService,
  externalObjectService: () => recorded("externalObjects", { syncDocumentSafely: () => undefined }),
  feedbackService: noService,
  goalService: noService,
  heartbeatService: () => recorded("heartbeat", { wakeup: () => ({ id: "run-1" }), reportRunActivity: () => undefined }),
  instanceSettingsService: () => ({
    get: async () => ({ id: "settings", general: {} }), getExperimental: async () => ({}),
    getGeneral: async () => ({}), listCompanyIds: async () => [companyId],
  }),
  issueApprovalService: noService,
  issueRecoveryActionService: () => recorded("recovery", { getActiveForIssue: () => null }),
  issueReferenceService: () => referencesSvc,
  issueService: () => ({
    getById: async () => ({
      id: issueId, companyId, identifier: "MON-1", title: "Documents", status: "in_review", assigneeAgentId,
    }),
    assertCheckoutOwner: async () => ({}),
    listReviewAttention: async () => new Map([[issueId, { state: "stalled", paths: [], reason: "No path" }]]),
  }),
  issueThreadInteractionService: () => recorded("interactions", {
    expireStaleRequestConfirmationsForIssueDocument: () => [
      { id: "interaction-1", kind: "request_confirmation", status: "expired" },
    ],
  }),
  logActivity: async (_db: unknown, activity: unknown) => { trace.push({ call: "logActivity", activity }); },
  projectService: noService,
  routineService: noService,
  workProductService: noService,
}));

const board = { type: "board", userId: "board-user", companyIds: [companyId], source: "local_implicit", isInstanceAdmin: false };
const agent = { type: "agent", agentId: "77777777-7777-4777-8777-777777777777", companyId };

async function call(method: "get" | "post" | "put" | "patch" | "delete", path: string, body?: object, actor: object = board) {
  const [{ issueRoutes }, { errorHandler }] = await Promise.all([
    import("../routes/issues.js"), import("../middleware/index.js"),
  ]);
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { (req as any).actor = actor; next(); });
  app.use("/api", issueRoutes({} as any, {} as any));
  app.use(errorHandler);
  trace.length = 0;
  const res = await request(app)[method](`${documents}${path}`).send(body);
  return { status: res.status, body: res.body, trace: [...trace] };
}

const annotation = {
  baseRevisionId: revisionId,
  baseRevisionNumber: 2,
  selector: {
    quote: { exact: "selected text", prefix: "", suffix: "" },
    position: { normalizedStart: 0, normalizedEnd: 13, markdownStart: 0, markdownEnd: 13 },
  },
  body: "Please review PAP-1",
};
const upsert = { title: "Plan", format: "markdown", body: "Body", baseRevisionId: revisionId };
const reactions = `/plan/annotations/${threadId}/comments/comment-1/reactions`;
const everyRoute = [
  ["get", "", undefined],
  ["get", "/plan", undefined],
  ["get", "/plan/annotations", undefined],
  ["post", "/plan/annotations", annotation],
  ["get", `/plan/annotations/${threadId}`, undefined],
  ["post", `/plan/annotations/${threadId}/comments`, { body: "Reply" }],
  ["patch", `/plan/annotations/${threadId}`, { status: "resolved" }],
  ["put", `${reactions}/question`, undefined],
  ["delete", `${reactions}/question`, undefined],
  ["put", "/plan", upsert],
  ["post", "/plan/lock", undefined],
  ["post", "/plan/unlock", undefined],
  ["get", `/plan/revisions/${revisionId}`, undefined],
  ["get", "/plan/revisions", undefined],
  ["post", `/plan/revisions/${revisionId}/restore`, {}],
  ["delete", "/plan", undefined],
] as const;

describe("issue document routes", () => {
  // The first import of the route module is slow and is not part of a request.
  beforeAll(async () => { await import("../routes/issues.js"); }, 180_000);
  beforeEach(() => { Object.assign(state, { found: true, changed: true, created: false }); });

  it.each(everyRoute)("%s %s keeps its effects and response", async (method, path, body) => {
    expect(await call(method, path, body)).toMatchSnapshot();
  });

  it.each(everyRoute.filter(([, path]) => path !== ""))("%s %s rejects an invalid key", async (method, path, body) => {
    const result = await call(method, path.replace("/plan", "/INVALID KEY"), body);
    expect(result.status).toBe(400);
    expect({ body: result.body, trace: result.trace }).toMatchSnapshot();
  });

  it.each([
    ["get", "/plan"], ["get", `/plan/annotations/${threadId}`], ["get", `/plan/revisions/${revisionId}`], ["delete", "/plan"],
  ] as const)("%s %s answers 404 when the target does not exist", async (method, path) => {
    state.found = false;
    const result = await call(method, path);
    expect(result.status).toBe(404);
    expect({ body: result.body, trace: result.trace }).toMatchSnapshot();
  });

  it.each([["post", "/plan/lock"], ["post", "/plan/unlock"], ["delete", "/plan"]] as const)(
    "%s %s is for the board only", async (method, path) => {
      expect(await call(method, path, undefined, agent)).toEqual({
        status: 403, body: { error: "Board authentication required" }, trace: [],
      });
    });

  it.each([["post", "/plan/lock"], ["post", "/plan/unlock"], ["put", `${reactions}/done`]] as const)(
    "%s %s logs nothing when nothing changed", async (method, path) => {
      state.changed = false;
      const result = await call(method, path);
      expect(result.status).toBe(200);
      expect(JSON.stringify(result.trace)).not.toContain("logActivity");
    });

  it("creates a document without a remap or an expiry", async () => {
    state.created = true;
    expect(await call("put", "/plan", upsert)).toMatchSnapshot();
  });

  it("rejects an unknown reaction", async () => {
    expect(await call("put", `${reactions}/unknown`)).toMatchSnapshot();
  });
});
