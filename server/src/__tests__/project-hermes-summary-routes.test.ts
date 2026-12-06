import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { errorHandler } from "../middleware/index.js";
import { projectHermesSummaryRoutes } from "../routes/project-hermes-summary.js";

const mockSummaryService = vi.hoisted(() => ({
  get: vi.fn(),
  generate: vi.fn(),
  write: vi.fn(),
}));

const mockProjectService = vi.hoisted(() => ({
  getById: vi.fn(),
}));

const mockAccess = vi.hoisted(() => ({
  decide: vi.fn(),
}));

const mockLogActivity = vi.hoisted(() => vi.fn());

const PROJECT_ID = "11111111-1111-4111-8111-111111111111";
const COMPANY_ID = "22222222-2222-4222-8222-222222222222";
const AGENT_ID = "33333333-3333-4333-8333-333333333333";
const ISSUE_ID = "44444444-4444-4444-8444-444444444444";

vi.mock("../services/index.js", () => ({
  projectHermesSummaryService: () => mockSummaryService,
  projectService: () => mockProjectService,
  accessService: () => mockAccess,
  logActivity: mockLogActivity,
}));

function createApp(actor: Record<string, unknown>) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as any).actor = actor;
    next();
  });
  app.use("/api", projectHermesSummaryRoutes({} as any));
  app.use(errorHandler);
  return app;
}

const boardActor = {
  type: "board",
  userId: "user-1",
  companyIds: [COMPANY_ID],
  source: "session",
  isInstanceAdmin: false,
};

function agentActor(agentId: string, runId = "run-1") {
  return { type: "agent", agentId, companyId: COMPANY_ID, runId, keyId: "key-1", source: "agent_key" };
}

const project = { id: PROJECT_ID, companyId: COMPANY_ID, leadAgentId: AGENT_ID };

const summary = {
  id: "55555555-5555-4555-8555-555555555555",
  companyId: COMPANY_ID,
  projectId: PROJECT_ID,
  content: "Latest summary",
  status: "ready",
  failureReason: null,
  generatingIssueId: null,
  lastGeneratedAt: new Date().toISOString(),
  lastGeneratedByAgentId: AGENT_ID,
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
};

describe("project hermes summary routes", () => {
  beforeEach(() => {
    for (const mock of Object.values(mockSummaryService)) mock.mockReset();
    mockProjectService.getById.mockReset();
    mockAccess.decide.mockReset();
    mockLogActivity.mockReset();
    mockProjectService.getById.mockResolvedValue(project);
    mockAccess.decide.mockResolvedValue({ allowed: true });
  });

  it("gets the stored summary for an authorized project", async () => {
    mockSummaryService.get.mockResolvedValue({ summary, generatingIssue: null });
    const app = createApp(boardActor);

    const res = await request(app).get(`/api/projects/${PROJECT_ID}/hermes-summary`);

    expect(res.status).toBe(200);
    expect(res.body.summary).toEqual(summary);
    expect(mockSummaryService.get).toHaveBeenCalledWith(COMPANY_ID, PROJECT_ID);
  });

  it("returns 404 when the project is not accessible", async () => {
    mockProjectService.getById.mockResolvedValue(null);
    const app = createApp(boardActor);

    const res = await request(app).get(`/api/projects/${PROJECT_ID}/hermes-summary`);

    expect(res.status).toBe(404);
    expect(mockSummaryService.get).not.toHaveBeenCalled();
  });

  it("returns 403 when write access is denied on generate", async () => {
    mockAccess.decide.mockImplementation(async ({ action }: { action: string }) => ({
      allowed: action === "project:read",
      explanation: "no write access",
    }));
    const app = createApp(boardActor);

    const res = await request(app).post(`/api/projects/${PROJECT_ID}/hermes-summary/generate`);

    expect(res.status).toBe(403);
    expect(mockSummaryService.generate).not.toHaveBeenCalled();
  });

  it("triggers generation and logs the activity", async () => {
    mockSummaryService.generate.mockResolvedValue({
      summary: { ...summary, status: "generating" },
      generatingIssue: { id: ISSUE_ID, identifier: "MVC-1", title: "Generate...", status: "todo", assigneeAgentId: AGENT_ID },
      alreadyGenerating: false,
    });
    const app = createApp(boardActor);

    const res = await request(app).post(`/api/projects/${PROJECT_ID}/hermes-summary/generate`);

    expect(res.status).toBe(202);
    expect(mockSummaryService.generate).toHaveBeenCalledWith(
      { id: PROJECT_ID, companyId: COMPANY_ID, leadAgentId: AGENT_ID },
      expect.objectContaining({ agentId: null, userId: "user-1" }),
    );
    expect(mockLogActivity).toHaveBeenCalled();
  });

  it("writes a summary submitted by the project's lead agent", async () => {
    mockSummaryService.write.mockResolvedValue({ ...summary, content: "New content" });
    const app = createApp(agentActor(AGENT_ID));

    const res = await request(app)
      .put(`/api/projects/${PROJECT_ID}/hermes-summary`)
      .send({ content: "New content", generatingIssueId: ISSUE_ID });

    expect(res.status).toBe(200);
    expect(res.body.content).toBe("New content");
    expect(mockSummaryService.write).toHaveBeenCalledWith(
      { id: PROJECT_ID, companyId: COMPANY_ID, leadAgentId: AGENT_ID },
      { content: "New content", generatingIssueId: ISSUE_ID },
      expect.objectContaining({ agentId: AGENT_ID, runId: "run-1" }),
    );
  });

  it("rejects an invalid write payload", async () => {
    const app = createApp(agentActor(AGENT_ID));

    const res = await request(app).put(`/api/projects/${PROJECT_ID}/hermes-summary`).send({ content: "" });

    expect(res.status).toBe(400);
    expect(mockSummaryService.write).not.toHaveBeenCalled();
  });
});
