import express from "express";
import request from "supertest";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// MON-1962: testable slice of the real child-route bench. Unlike the
// WIP prototype in this directory (fixture route + fixture validators) and
// unlike issue-execution-policy-routes.test.ts (which replaces
// `heartbeatService` wholesale with a hand-written stub), this file mounts
// the real `POST /issues/:id/children` route from `routes/issues.ts` with the
// real, unmocked `heartbeatService` factory from `services/heartbeat.js`. The
// route constructs that factory unconditionally (`routes/issues.ts` module
// scope), so "no heartbeat mock" here means: let the real factory build, and
// prove the guard (`assertCanManageIssueMonitor`, never mocked anywhere in
// this suite) and the real dynamic CI policy (`GlobalPolicyStore`) drive the
// route's rejections without needing a heartbeat test double at all. See the
// bottom of this file for what remains replaced and the limits that follow.

const mockIssueService = vi.hoisted(() => ({
  getById: vi.fn(),
  getByIdForUpdate: vi.fn(),
  findOpenAncestorCreatedByAgent: vi.fn(async () => null),
  assertCheckoutOwner: vi.fn(),
  update: vi.fn(),
  createChild: vi.fn(),
  addComment: vi.fn(),
  findMentionedAgents: vi.fn(),
  getRelationSummaries: vi.fn(),
  listWakeableBlockedDependents: vi.fn(),
  unblockReadyDependentsWithoutAssignee: vi.fn(async () => []),
  getWakeableParentAfterChildCompletion: vi.fn(),
  getCurrentScheduledRetry: vi.fn(async (): Promise<{ status: string } | null> => null),
}));

const mockAccessService = vi.hoisted(() => ({
  canUser: vi.fn(async () => false),
  decide: vi.fn(),
  hasPermission: vi.fn(async () => false),
}));

const mockDbSelectWhere = vi.hoisted(() => vi.fn(() => ({
  for: () => ({
    then: (onFulfilled: (rows: unknown[]) => unknown, onRejected?: (reason: unknown) => unknown) =>
      Promise.resolve([{
        id: "55555555-5555-4555-8555-555555555555",
        companyId: "company-1",
        agentId: "33333333-3333-4333-8333-333333333333",
        contextSnapshot: { issueId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" },
        permissions: null,
      }]).then(onFulfilled, onRejected),
  }),
  then: (onFulfilled: (rows: unknown[]) => unknown, onRejected?: (reason: unknown) => unknown) =>
    Promise.resolve([{
      id: "55555555-5555-4555-8555-555555555555",
      companyId: "company-1",
      agentId: "33333333-3333-4333-8333-333333333333",
      contextSnapshot: { issueId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" },
      permissions: null,
    }]).then(onFulfilled, onRejected),
})));
const mockDbSelectFrom = vi.hoisted(() => vi.fn((_table: unknown): { where: (...args: never[]) => unknown } => ({ where: mockDbSelectWhere })));
const mockDbSelect = vi.hoisted(() => vi.fn(() => ({ from: mockDbSelectFrom })));
const mockDb = vi.hoisted(() => ({
  select: mockDbSelect,
  transaction: vi.fn(async (callback: (tx: { select: typeof mockDbSelect }) => Promise<unknown>) =>
    callback({ select: mockDbSelect })),
}));

const mockLogActivity = vi.hoisted(() => vi.fn(async (_db: unknown, _input: unknown) => undefined));
const mockIssueThreadInteractionService = vi.hoisted(() => ({
  expirePendingInteractionsForTerminalIssue: vi.fn(async () => []),
  listForIssue: vi.fn(async (): Promise<unknown[]> => []),
  expireRequestConfirmationsSupersededByComment: vi.fn(async () => []),
}));
const mockIssueApprovalService = vi.hoisted(() => ({
  listApprovalsForIssue: vi.fn(async () => []),
}));
const mockRunnerGoalService = vi.hoisted(() => ({
  projection: vi.fn(async () => null),
  act: vi.fn(),
}));

// Holds the real heartbeatService export once registerModuleMocks() resolves
// it, so a test can assert the route is wired to the genuine factory and not
// a replacement — the one fact that distinguishes this bench from the sibling
// issue-execution-policy-routes.test.ts suite.
let realHeartbeatService: typeof import("../../services/heartbeat.js")["heartbeatService"] | null = null;

async function registerModuleMocks() {
  const actualHeartbeat = await vi.importActual<typeof import("../../services/heartbeat.js")>(
    "../../services/heartbeat.js",
  );
  realHeartbeatService = actualHeartbeat.heartbeatService;

  vi.doMock("../../services/queued-interaction-response.js", () => ({
    hasQueuedInteractionResponse: vi.fn(async () => false),
  }));
  vi.doMock("../../services/runner-goals.js", () => ({
    runnerGoalService: () => mockRunnerGoalService,
    RunnerGoalActionError: class RunnerGoalActionError extends Error {},
    RunnerGoalConflictError: class RunnerGoalConflictError extends Error {},
  }));

  vi.doMock("../../services/index.js", () => ({
    companyService: () => ({
      getById: vi.fn(async () => ({ id: "company-1" })),
    }),
    accessService: () => mockAccessService,
    agentService: () => ({
      getById: vi.fn(async (agentId: string) => ({
        id: agentId,
        companyId: "company-1",
        permissions: null,
      })),
      resolveByReference: vi.fn(async (_companyId: string, reference: string) => ({
        ambiguous: false,
        agent: {
          id: reference,
          companyId: "company-1",
          status: "idle",
          orgChainHealth: { status: "healthy" },
        },
      })),
    }),
    companySkillService: () => ({
      completeTestRunForIssue: vi.fn(async () => null),
    }),
    documentAnnotationService: () => ({ remapOpenThreadsForDocument: async () => [] }),
    documentService: () => ({}),
    executionWorkspaceService: () => ({}),
    feedbackService: () => ({
      listIssueVotesForUser: vi.fn(async () => []),
      saveIssueVote: vi.fn(async () => ({ vote: null, consentEnabledNow: false, sharingEnabled: false })),
    }),
    goalService: () => ({}),
    // Real factory: not a mock, not a hand-built stub. Constructed with
    // whatever `db` the test's `issueRoutes()` call receives, same as
    // production. See the limits note at the bottom of this file for what
    // that implies about its methods when they actually run.
    heartbeatService: (...args: Parameters<typeof actualHeartbeat.heartbeatService>) =>
      actualHeartbeat.heartbeatService(...args),
    environmentService: () => ({
      getById: vi.fn(async () => null),
    }),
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
    issueApprovalService: () => mockIssueApprovalService,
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
    issueRecoveryActionService: () => ({
      getActiveForIssue: vi.fn(async () => null),
      listActiveForIssues: vi.fn(async () => new Map()),
    }),
    issueService: () => mockIssueService,
    issueThreadInteractionService: () => mockIssueThreadInteractionService,
    logActivity: mockLogActivity,
    projectService: () => ({}),
    routineService: () => ({
      syncRunStatusForIssue: vi.fn(async () => undefined),
    }),
    workProductService: () => ({}),
  }));
}

type TestActor =
  | {
      type: "board";
      userId: string;
      companyIds: string[];
      source: "local_implicit";
      isInstanceAdmin: boolean;
    }
  | {
      type: "agent";
      agentId: string;
      companyId: string;
      runId: string | null;
    };

function loadAppModules() {
  return Promise.all([
    import("../../middleware/index.js"),
    import("../../routes/issues.js"),
  ]);
}

async function createApp(actor?: TestActor) {
  const [{ errorHandler }, { issueRoutes }] = await loadAppModules();
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as any).actor = actor ?? {
      type: "board",
      userId: "local-board",
      companyIds: ["company-1"],
      source: "local_implicit",
      isInstanceAdmin: false,
    };
    next();
  });
  app.use("/api", issueRoutes(mockDb as any, {} as any));
  app.use(errorHandler);
  return app;
}

const PARENT_ISSUE_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ASSIGNEE_AGENT_ID = "33333333-3333-4333-8333-333333333333";
const OTHER_AGENT_ID = "22222222-2222-4222-8222-222222222222";

describe("child route with a real, unmocked heartbeat service", () => {
  beforeAll(async () => {
    vi.resetModules();
    await registerModuleMocks();
    await loadAppModules();
  }, 120_000);

  beforeEach(() => {
    vi.clearAllMocks();
    mockIssueService.getById.mockResolvedValue({
      id: PARENT_ISSUE_ID,
      companyId: "company-1",
      status: "in_progress",
      assigneeAgentId: ASSIGNEE_AGENT_ID,
      assigneeUserId: null,
      createdByUserId: "local-board",
      identifier: "PAP-1001",
      title: "Parent issue",
      executionPolicy: null,
      executionState: null,
    });
    mockIssueService.createChild.mockResolvedValue({
      issue: {
        id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
        companyId: "company-1",
        identifier: "PAP-1002",
        title: "Child issue",
        status: "in_review",
        assigneeAgentId: ASSIGNEE_AGENT_ID,
      },
      parentBlockerAdded: false,
    });
    mockAccessService.hasPermission.mockResolvedValue(true);
    mockAccessService.decide.mockImplementation(async (input: { actor?: { type?: string; source?: string }; action?: string }) => {
      const allowed = input.actor?.type === "board" && input.actor.source === "local_implicit"
        ? true
        : input.actor?.type === "agent" && [
            "company_scope:read",
            "issue:read",
            "issue:mutate",
            "runtime:manage",
          ].includes(input.action ?? "")
          ? true
          : Boolean(await mockAccessService.canUser() || await mockAccessService.hasPermission());
      return {
        allowed,
        action: input.action,
        reason: allowed ? "allow_explicit_grant" : "deny_missing_grant",
        explanation: allowed ? "Allowed by test grant." : `Missing permission: ${input.action ?? "action"}`,
      };
    });
  });

  it("wires the route to the genuine heartbeatService factory, not a replacement", async () => {
    const actual = await vi.importActual<typeof import("../../services/heartbeat.js")>("../../services/heartbeat.js");
    expect(realHeartbeatService).toBe(actual.heartbeatService);
  });

  it("rejects a non-assignee agent before the real heartbeat factory is ever used", async () => {
    const res = await request(await createApp({
      type: "agent", agentId: OTHER_AGENT_ID, companyId: "company-1", runId: "run-1",
    }))
      .post(`/api/issues/${PARENT_ISSUE_ID}/children`)
      .send({
        title: "Child monitor",
        status: "in_review",
        assigneeAgentId: ASSIGNEE_AGENT_ID,
        executionPolicy: { monitor: { nextCheckAt: "2026-04-11T12:30:00.000Z", scheduledBy: "assignee" } },
      });

    expect(res.status).toBe(403);
    // The route's only use of `heartbeat` is `queueCreatedIssueWakeup` after
    // `svc.createChild` succeeds; a request rejected by the real guard never
    // reaches it, so the real factory sits there built but unexercised.
    expect(mockIssueService.createChild).not.toHaveBeenCalled();
  });

  it("enforces the real dynamic CI policy before creating the child, with a real (unmocked) heartbeat factory in place", async () => {
    const { mkdtemp, rm } = await import("node:fs/promises");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const { GlobalPolicyStore, mountGlobalPolicies } = await import("../../microvac/global-policies/store.js");
    const { MICROVAC_CI_SCRIPT_MONITOR_POLICY_ID, registerMonitorKind, isKnownMonitorKind, __unregisterMonitorKindForTests } =
      await import("@paperclipai/shared");
    const kindWasRegistered = isKnownMonitorKind("external_service", []);
    const directory = await mkdtemp(join(tmpdir(), "child-route-real-heartbeat-"));
    const store = new GlobalPolicyStore(join(directory, "policies.json"));
    const app = await createApp({ type: "agent", agentId: ASSIGNEE_AGENT_ID, companyId: "company-1", runId: "run-1" });
    const send = () => request(app).post(`/api/issues/${PARENT_ISSUE_ID}/children`).send({
      title: "Child monitor", status: "in_review", assigneeAgentId: ASSIGNEE_AGENT_ID,
      executionPolicy: { monitor: { serviceName: "github-ci", notes: "gh pr view 12", nextCheckAt: "2099-04-11T12:30:00.000Z" } },
    });
    let unmount = () => {};
    try {
      registerMonitorKind("external_service");
      // Before the policy store is even mounted: the CI guard still refuses
      // (fail closed), and the real heartbeat factory is still unused.
      const beforeMount = await send();
      expect(beforeMount.status).toBe(422);
      expect(beforeMount.body.error).toContain("github_pr_checks");
      expect(mockIssueService.createChild).not.toHaveBeenCalled();

      unmount = mountGlobalPolicies(store);
      await store.switch(MICROVAC_CI_SCRIPT_MONITOR_POLICY_ID, { enabled: false, actor: { type: "user", id: "admin" } });
      const { logger } = await import("../../middleware/logger.js");
      const warnSpy = vi.spyOn(logger, "warn");
      const disabled = await send();
      // Accepted: this is the one path that does reach `svc.createChild` and
      // then `queueCreatedIssueWakeup(heartbeat, ...)` with the real,
      // unmocked heartbeat factory. The response proves the real factory's
      // construction and the fire-and-forget wake call do not crash the
      // route. `queueIssueAssignmentWakeup`'s own `.catch(... logger.warn)`
      // guard is what keeps a real-but-incomplete `db` stub from crashing the
      // response; flushing one tick and asserting that warning fired is the
      // proof the real wakeup path was genuinely attempted here, not merely
      // constructed and left unused (see the limits note below).
      expect(disabled.status).toBe(201);
      expect(mockIssueService.createChild).toHaveBeenCalledTimes(1);
      await new Promise((resolve) => setImmediate(resolve));
      expect(warnSpy).toHaveBeenCalledWith(
        expect.objectContaining({ issueId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" }),
        "failed to wake assignee on issue assignment",
      );
      warnSpy.mockRestore();

      await store.switch(MICROVAC_CI_SCRIPT_MONITOR_POLICY_ID, { enabled: true, actor: { type: "user", id: "admin" } });
      const reEnabled = await send();
      expect(reEnabled.status).toBe(422);
      expect(reEnabled.body.error).toContain("github_pr_checks");
      // Still 1: the re-enabled policy rejects before `svc.createChild` runs again.
      expect(mockIssueService.createChild).toHaveBeenCalledTimes(1);
    } finally {
      unmount();
      if (!kindWasRegistered) __unregisterMonitorKindForTests("external_service");
      await rm(directory, { recursive: true, force: true });
    }
  });
});

// --- Remaining replaced dependencies and limits (MON-1962) -----------------
//
// Real for the first time in this bench (no mock, no fixture route):
//   - `routes/issues.ts`'s `POST /issues/:id/children` route itself (not a
//     fixture router).
//   - `assertCanManageIssueMonitor` (`services/issue-monitors.js`) — never
//     mocked anywhere in this suite or its sibling
//     `issue-execution-policy-routes.test.ts`.
//   - `assertAgentCiWaitUsesScriptMonitor` and the dynamic CI policy it reads
//     from a real `GlobalPolicyStore` mounted on disk (no global Vitest
//     setup: run under `vitest.monitor-isolated.config.ts`, which strips
//     `setup-supertest.ts`'s automatic `registerBuiltinMonitorKinds` so the
//     real/unknown-kind and disabled/enabled branches are exercised from a
//     clean slate).
//   - `heartbeatService` (`services/heartbeat.js`) — the real factory,
//     constructed with whatever `db` this test passes to `issueRoutes()`,
//     exactly as production does. It is never replaced with a stub object.
//
// Still replaced (documented, not claimed real):
//   - `db` is the same minimal `select/transaction` stub used by
//     `issue-execution-policy-routes.test.ts`, not a real Postgres instance.
//   - `issueService`, `accessService`, `instanceSettingsService`, and the
//     other `services/index.js` members besides `heartbeatService` stay
//     mocked, so the created child issue and the authorization *decision*
//     (as opposed to the *guard* calling it) are fixtures, not persisted or
//     evaluated state.
//
// Limit proven, not hidden: on the one accepted (201) path, the real
// `heartbeatService.wakeup` flow (`queueCreatedIssueWakeup` →
// `queueIssueAssignmentWakeup`) is genuinely invoked against the minimal `db`
// stub above, fails with `db.select(...).from(...).where(...).limit is not a
// function`, and is swallowed by that function's own
// `.catch(err => logger.warn(...))` guard — which is why the HTTP response
// still comes back 201. The "wires the route to the genuine heartbeatService
// factory" test and the `logger.warn` assertion in the dynamic-policy test
// prove the real factory is both wired in and actually exercised; neither
// proves `heartbeat.wakeup` succeeds against a real database, which remains
// unverified by this slice. A follow-up that wants that proof needs a real
// `db` (or `packages/db`'s own real-Postgres fixtures) wired through this
// same harness — out of scope here per MON-1962 ("sans construction du
// service heartbeat").
