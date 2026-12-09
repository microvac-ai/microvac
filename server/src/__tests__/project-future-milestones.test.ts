import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { companies, createDb, projects as projectsTable, projectFutureMilestones } from "@paperclipai/db";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "./helpers/embedded-postgres.js";
import { projectFutureMilestoneService } from "../services/project-future-milestones.js";

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;

if (!embeddedPostgresSupport.supported) {
  console.warn(
    `Skipping embedded Postgres project future milestones tests on this host: ${embeddedPostgresSupport.reason ?? "unsupported environment"}`,
  );
}

// D022: future milestones are a lightweight, free-text horizon per project —
// distinct from the current milestone (projects.target_date / issue
// next_action/outcome). This exercises the service directly against a real
// Postgres instance: CRUD, reorder, and the FK rejection on an unknown
// project id.
describeEmbeddedPostgres("project future milestones service", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;
  let prefixCounter = 0;

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-project-future-milestones-");
    db = createDb(tempDb.connectionString);
  }, 20_000);

  afterEach(async () => {
    await db.delete(projectFutureMilestones);
    await db.delete(projectsTable);
    await db.delete(companies);
  });

  afterAll(async () => {
    await tempDb?.cleanup();
  });

  async function seedCompany(name: string): Promise<string> {
    prefixCounter += 1;
    const [company] = await db
      .insert(companies)
      .values({ name, issuePrefix: `FM${prefixCounter}` })
      .returning();
    return company.id;
  }

  async function seedProject(companyId: string, name: string): Promise<string> {
    const [project] = await db
      .insert(projectsTable)
      .values({ companyId, name })
      .returning();
    return project.id;
  }

  it("creates, lists in position order, updates, and deletes a milestone", async () => {
    const companyId = await seedCompany("Milestone Co");
    const projectId = await seedProject(companyId, "Rocket");
    const svc = projectFutureMilestoneService(db);

    const first = await svc.create(companyId, projectId, { label: "Beta launch", dueApprox: "2027-Q1" });
    const second = await svc.create(companyId, projectId, { label: "GA launch" });
    expect(first.position).toBe(0);
    expect(second.position).toBe(1);
    expect(second.dueApprox).toBeNull();

    const listed = await svc.list(companyId, projectId);
    expect(listed.map((m) => m.id)).toEqual([first.id, second.id]);

    const updated = await svc.update(companyId, projectId, first.id, { dueApprox: "2027-Q2" });
    expect(updated?.dueApprox).toBe("2027-Q2");
    expect(updated?.label).toBe("Beta launch");

    const removed = await svc.remove(companyId, projectId, second.id);
    expect(removed?.id).toBe(second.id);
    const afterRemoval = await svc.list(companyId, projectId);
    expect(afterRemoval.map((m) => m.id)).toEqual([first.id]);
  });

  it("reorders milestones by the given id order and rejects a mismatched set", async () => {
    const companyId = await seedCompany("Reorder Co");
    const projectId = await seedProject(companyId, "Rocket");
    const svc = projectFutureMilestoneService(db);

    const a = await svc.create(companyId, projectId, { label: "A" });
    const b = await svc.create(companyId, projectId, { label: "B" });
    const c = await svc.create(companyId, projectId, { label: "C" });

    const reordered = await svc.reorder(companyId, projectId, { orderedIds: [c.id, a.id, b.id] });
    expect(reordered.map((m) => m.id)).toEqual([c.id, a.id, b.id]);
    expect(reordered.map((m) => m.position)).toEqual([0, 1, 2]);

    await expect(
      svc.reorder(companyId, projectId, { orderedIds: [a.id, b.id] }),
    ).rejects.toThrow(/orderedIds must list exactly/);
  });

  it("scopes operations to the owning project and company", async () => {
    const companyId = await seedCompany("Scope Co");
    const otherCompanyId = await seedCompany("Other Scope Co");
    const projectId = await seedProject(companyId, "Rocket");
    const otherProjectId = await seedProject(otherCompanyId, "Other Rocket");
    const svc = projectFutureMilestoneService(db);

    const milestone = await svc.create(companyId, projectId, { label: "Only mine" });

    expect(await svc.getOwned(otherCompanyId, otherProjectId, milestone.id)).toBeNull();
    expect(await svc.update(otherCompanyId, projectId, milestone.id, { label: "Hijacked" })).toBeNull();
    expect(await svc.remove(companyId, otherProjectId, milestone.id)).toBeNull();
    expect(await svc.getOwned(companyId, projectId, milestone.id)).not.toBeNull();
  });

  it("rejects a milestone insert referencing a nonexistent project (foreign key)", async () => {
    const companyId = await seedCompany("FK Co");
    const ghostProjectId = "db7da378-99a6-43ea-964f-000000000000";
    const svc = projectFutureMilestoneService(db);

    await expect(
      svc.create(companyId, ghostProjectId, { label: "Should not persist" }),
    ).rejects.toThrow();

    const rows = await db.select({ id: projectFutureMilestones.id }).from(projectFutureMilestones);
    expect(rows).toHaveLength(0);
  });
});
