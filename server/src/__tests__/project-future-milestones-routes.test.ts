import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { notFound as notFoundError } from "../errors.js";

const mockMilestoneService = vi.hoisted(() => ({
  list: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  remove: vi.fn(),
  reorder: vi.fn(),
  getOwned: vi.fn(),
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
const MILESTONE_ID = "33333333-3333-4333-8333-333333333333";

vi.mock("../services/index.js", () => ({
  projectFutureMilestoneService: () => mockMilestoneService,
  projectService: () => mockProjectService,
  accessService: () => mockAccess,
  logActivity: mockLogActivity,
  requireProjectFutureMilestone: (row: unknown) => {
    if (!row) throw notFoundError("Project future milestone not found");
    return row;
  },
}));

async function createApp() {
  vi.resetModules();
  const [{ errorHandler }, { projectFutureMilestoneRoutes }] = await Promise.all([
    import("../middleware/index.js") as Promise<typeof import("../middleware/index.js")>,
    import("../routes/project-future-milestones.js") as Promise<
      typeof import("../routes/project-future-milestones.js")
    >,
  ]);
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as any).actor = {
      type: "board",
      userId: "user-1",
      companyIds: [COMPANY_ID],
      source: "session",
      isInstanceAdmin: false,
    };
    next();
  });
  app.use("/api", projectFutureMilestoneRoutes({} as any));
  app.use(errorHandler);
  return app;
}

const project = { id: PROJECT_ID, companyId: COMPANY_ID };
const milestone = {
  id: MILESTONE_ID,
  companyId: COMPANY_ID,
  projectId: PROJECT_ID,
  label: "Beta launch",
  dueApprox: "2027-Q1",
  position: 0,
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
};

describe("project future milestone routes", () => {
  beforeEach(() => {
    for (const mock of Object.values(mockMilestoneService)) mock.mockReset();
    for (const mock of Object.values(mockProjectService)) mock.mockReset();
    mockAccess.decide.mockReset();
    mockLogActivity.mockReset();
    mockProjectService.getById.mockResolvedValue(project);
    mockAccess.decide.mockResolvedValue({ allowed: true });
  });

  it("lists milestones for an authorized project", async () => {
    mockMilestoneService.list.mockResolvedValue([milestone]);
    const app = await createApp();

    const res = await request(app).get(`/api/projects/${PROJECT_ID}/future-milestones`);

    expect(res.status).toBe(200);
    expect(res.body).toEqual([milestone]);
    expect(mockMilestoneService.list).toHaveBeenCalledWith(COMPANY_ID, PROJECT_ID);
  });

  it("returns 404 when the project is not accessible", async () => {
    mockProjectService.getById.mockResolvedValue(null);
    const app = await createApp();

    const res = await request(app).get(`/api/projects/${PROJECT_ID}/future-milestones`);

    expect(res.status).toBe(404);
    expect(mockMilestoneService.list).not.toHaveBeenCalled();
  });

  it("returns 403 when write access is denied on create", async () => {
    mockAccess.decide.mockImplementation(async ({ action }: { action: string }) => ({
      allowed: action === "project:read",
      explanation: "no write access",
    }));
    const app = await createApp();

    const res = await request(app)
      .post(`/api/projects/${PROJECT_ID}/future-milestones`)
      .send({ label: "Beta launch" });

    expect(res.status).toBe(403);
    expect(mockMilestoneService.create).not.toHaveBeenCalled();
  });

  it("creates a milestone and logs the activity", async () => {
    mockMilestoneService.create.mockResolvedValue(milestone);
    const app = await createApp();

    const res = await request(app)
      .post(`/api/projects/${PROJECT_ID}/future-milestones`)
      .send({ label: "Beta launch", dueApprox: "2027-Q1" });

    expect(res.status).toBe(201);
    expect(res.body).toEqual(milestone);
    expect(mockMilestoneService.create).toHaveBeenCalledWith(COMPANY_ID, PROJECT_ID, {
      label: "Beta launch",
      dueApprox: "2027-Q1",
    });
    expect(mockLogActivity).toHaveBeenCalled();
  });

  it("rejects an invalid create payload", async () => {
    const app = await createApp();

    const res = await request(app).post(`/api/projects/${PROJECT_ID}/future-milestones`).send({ label: "" });

    expect(res.status).toBe(422);
    expect(mockMilestoneService.create).not.toHaveBeenCalled();
  });

  it("updates a milestone", async () => {
    mockMilestoneService.update.mockResolvedValue({ ...milestone, label: "Beta launch v2" });
    const app = await createApp();

    const res = await request(app)
      .patch(`/api/projects/${PROJECT_ID}/future-milestones/${MILESTONE_ID}`)
      .send({ label: "Beta launch v2" });

    expect(res.status).toBe(200);
    expect(res.body.label).toBe("Beta launch v2");
    expect(mockMilestoneService.update).toHaveBeenCalledWith(COMPANY_ID, PROJECT_ID, MILESTONE_ID, {
      label: "Beta launch v2",
    });
  });

  it("returns 404 updating a milestone that does not exist", async () => {
    mockMilestoneService.update.mockResolvedValue(null);
    const app = await createApp();

    const res = await request(app)
      .patch(`/api/projects/${PROJECT_ID}/future-milestones/${MILESTONE_ID}`)
      .send({ label: "Ghost" });

    expect(res.status).toBe(404);
  });

  it("deletes a milestone", async () => {
    mockMilestoneService.remove.mockResolvedValue(milestone);
    const app = await createApp();

    const res = await request(app).delete(`/api/projects/${PROJECT_ID}/future-milestones/${MILESTONE_ID}`);

    expect(res.status).toBe(204);
    expect(mockMilestoneService.remove).toHaveBeenCalledWith(COMPANY_ID, PROJECT_ID, MILESTONE_ID);
  });

  it("reorders milestones", async () => {
    const orderedIds = [MILESTONE_ID, "44444444-4444-4444-8444-444444444444"];
    mockMilestoneService.reorder.mockResolvedValue([milestone]);
    const app = await createApp();

    const res = await request(app)
      .put(`/api/projects/${PROJECT_ID}/future-milestones/reorder`)
      .send({ orderedIds });

    expect(res.status).toBe(200);
    expect(mockMilestoneService.reorder).toHaveBeenCalledWith(COMPANY_ID, PROJECT_ID, { orderedIds });
  });

  it("rejects a reorder payload that is not a list of ids", async () => {
    const app = await createApp();

    const res = await request(app)
      .put(`/api/projects/${PROJECT_ID}/future-milestones/reorder`)
      .send({ orderedIds: "not-an-array" });

    expect(res.status).toBe(422);
    expect(mockMilestoneService.reorder).not.toHaveBeenCalled();
  });
});
