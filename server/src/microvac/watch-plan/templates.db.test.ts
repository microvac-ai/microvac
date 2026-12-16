// Watch plan templates (ADR 0037 "Templates", MON-1769): CRUD covering the
// per-project name uniqueness and the at-most-one-default invariant.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { companies, createDb, projects } from "@paperclipai/db";
import { getEmbeddedPostgresTestSupport, startEmbeddedPostgresTestDatabase } from "../../__tests__/helpers/embedded-postgres.js";
import {
  createWatchPlanTemplate,
  deleteWatchPlanTemplate,
  getDefaultWatchPlanTemplate,
  getWatchPlanTemplate,
  listWatchPlanTemplates,
  updateWatchPlanTemplate,
} from "./templates.js";

const support = await getEmbeddedPostgresTestSupport();
const describeDb = support.supported ? describe : describe.skip;

describeDb("watch plan templates", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-watch-plan-templates-");
    db = createDb(tempDb.connectionString);
  }, 30_000);

  afterAll(async () => {
    await tempDb?.cleanup();
  });

  const prCiCheck = { type: "pr_ci" as const, params: {} };

  async function seedProject() {
    const companyId = randomUUID();
    const prefix = `P${companyId.replace(/-/g, "").slice(0, 6).toUpperCase()}`;
    await db.insert(companies).values({
      id: companyId, name: "Microvac", issuePrefix: prefix, requireBoardApprovalForNewAgents: false, defaultResponsibleUserId: "responsible-user",
    });
    const [project] = await db.insert(projects).values({ companyId, name: "Microvac" }).returning();
    return { companyId, projectId: project!.id };
  }

  it("creates and lists a template", async () => {
    const { companyId, projectId } = await seedProject();
    const created = await createWatchPlanTemplate(db, { companyId, projectId, name: "PR microvac -> rc", checks: [prCiCheck] });
    expect(created).toMatchObject({ companyId, projectId, name: "PR microvac -> rc", isDefault: false });
    const list = await listWatchPlanTemplates(db, { companyId, projectId });
    expect(list.map((t) => t.id)).toEqual([created.id]);
  });

  it("refuses a duplicate name within the same project", async () => {
    const { companyId, projectId } = await seedProject();
    await createWatchPlanTemplate(db, { companyId, projectId, name: "Dup", checks: [prCiCheck] });
    await expect(
      createWatchPlanTemplate(db, { companyId, projectId, name: "Dup", checks: [prCiCheck] }),
    ).rejects.toThrow(/already exists/);
  });

  it("allows the same name in a different project", async () => {
    const { companyId, projectId } = await seedProject();
    const [project2] = await db.insert(projects).values({ companyId, name: "Other" }).returning();
    await createWatchPlanTemplate(db, { companyId, projectId, name: "Same name", checks: [prCiCheck] });
    const other = await createWatchPlanTemplate(db, { companyId, projectId: project2!.id, name: "Same name", checks: [prCiCheck] });
    expect(other.projectId).toBe(project2!.id);
  });

  it("keeps at most one default template per project: creating a second default clears the first", async () => {
    const { companyId, projectId } = await seedProject();
    const first = await createWatchPlanTemplate(db, { companyId, projectId, name: "First", checks: [prCiCheck], isDefault: true });
    const second = await createWatchPlanTemplate(db, { companyId, projectId, name: "Second", checks: [prCiCheck], isDefault: true });
    const firstAfter = await getWatchPlanTemplate(db, { companyId, projectId, templateId: first.id });
    expect(firstAfter.isDefault).toBe(false);
    expect(second.isDefault).toBe(true);
    const defaultTemplate = await getDefaultWatchPlanTemplate(db, { companyId, projectId });
    expect(defaultTemplate?.id).toBe(second.id);
  });

  it("promotes a template to default via update, clearing the previous default", async () => {
    const { companyId, projectId } = await seedProject();
    const first = await createWatchPlanTemplate(db, { companyId, projectId, name: "First", checks: [prCiCheck], isDefault: true });
    const second = await createWatchPlanTemplate(db, { companyId, projectId, name: "Second", checks: [prCiCheck] });
    const promoted = await updateWatchPlanTemplate(db, { companyId, projectId, templateId: second.id, isDefault: true });
    expect(promoted.isDefault).toBe(true);
    const firstAfter = await getWatchPlanTemplate(db, { companyId, projectId, templateId: first.id });
    expect(firstAfter.isDefault).toBe(false);
  });

  it("returns null default when no template is marked default", async () => {
    const { companyId, projectId } = await seedProject();
    await createWatchPlanTemplate(db, { companyId, projectId, name: "No default", checks: [prCiCheck] });
    expect(await getDefaultWatchPlanTemplate(db, { companyId, projectId })).toBeNull();
  });

  it("404s getting, updating or deleting a template outside its project scope", async () => {
    const { companyId, projectId } = await seedProject();
    const { projectId: otherProjectId } = await seedProject();
    const created = await createWatchPlanTemplate(db, { companyId, projectId, name: "Scoped", checks: [prCiCheck] });
    await expect(getWatchPlanTemplate(db, { companyId, projectId: otherProjectId, templateId: created.id })).rejects.toThrow(/not found/);
    await expect(deleteWatchPlanTemplate(db, { companyId, projectId: otherProjectId, templateId: created.id })).rejects.toThrow(/not found/);
  });

  it("deletes a template", async () => {
    const { companyId, projectId } = await seedProject();
    const created = await createWatchPlanTemplate(db, { companyId, projectId, name: "Gone", checks: [prCiCheck] });
    await deleteWatchPlanTemplate(db, { companyId, projectId, templateId: created.id });
    await expect(getWatchPlanTemplate(db, { companyId, projectId, templateId: created.id })).rejects.toThrow(/not found/);
  });
});
