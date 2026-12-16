// Watch plan templates (ADR 0037 "Templates", MON-1769): CRUD for the named,
// per-project check lists a `monitor-plan --template` arms, and for the
// at-most-one default template a project's plain `monitor-pr` is upgraded
// to (server-side substitution lives in ./default-template.ts). Only the
// board writes a template directly (`server/src/routes/microvac-watch-plan-templates.ts`
// enforces that); an agent may only read.
import { and, eq } from "drizzle-orm";
import { microvacWatchPlanTemplates, type Db, type NewWatchPlanTemplateRow, type WatchPlanTemplateRow } from "@paperclipai/db";
import type { WatchPlanTemplate, WatchPlanTemplateCheckSpec } from "@paperclipai/shared";
import { notFound, conflict } from "../../errors.js";

function toApi(row: WatchPlanTemplateRow): WatchPlanTemplate {
  return {
    id: row.id,
    companyId: row.companyId,
    projectId: row.projectId,
    name: row.name,
    checks: row.checks,
    isDefault: row.isDefault,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export interface WatchPlanTemplateScope {
  companyId: string;
  projectId: string;
}

export async function listWatchPlanTemplates(db: Db, scope: WatchPlanTemplateScope): Promise<WatchPlanTemplate[]> {
  const rows = await db
    .select()
    .from(microvacWatchPlanTemplates)
    .where(and(eq(microvacWatchPlanTemplates.companyId, scope.companyId), eq(microvacWatchPlanTemplates.projectId, scope.projectId)))
    .orderBy(microvacWatchPlanTemplates.name);
  return rows.map(toApi);
}

export async function getWatchPlanTemplate(
  db: Db,
  scope: WatchPlanTemplateScope & { templateId: string },
): Promise<WatchPlanTemplate> {
  const [row] = await db
    .select()
    .from(microvacWatchPlanTemplates)
    .where(and(
      eq(microvacWatchPlanTemplates.id, scope.templateId),
      eq(microvacWatchPlanTemplates.companyId, scope.companyId),
      eq(microvacWatchPlanTemplates.projectId, scope.projectId),
    ))
    .limit(1);
  if (!row) throw notFound("Watch plan template not found");
  return toApi(row);
}

/** The project's default template, armed in place of a plain `monitor-pr` (ADR 0037). `null` when none is set. */
export async function getDefaultWatchPlanTemplate(db: Db, scope: WatchPlanTemplateScope): Promise<WatchPlanTemplate | null> {
  const [row] = await db
    .select()
    .from(microvacWatchPlanTemplates)
    .where(and(
      eq(microvacWatchPlanTemplates.companyId, scope.companyId),
      eq(microvacWatchPlanTemplates.projectId, scope.projectId),
      eq(microvacWatchPlanTemplates.isDefault, true),
    ))
    .limit(1);
  return row ? toApi(row) : null;
}

export async function getWatchPlanTemplateByName(
  db: Db,
  scope: WatchPlanTemplateScope & { name: string },
): Promise<WatchPlanTemplate | null> {
  const [row] = await db
    .select()
    .from(microvacWatchPlanTemplates)
    .where(and(
      eq(microvacWatchPlanTemplates.companyId, scope.companyId),
      eq(microvacWatchPlanTemplates.projectId, scope.projectId),
      eq(microvacWatchPlanTemplates.name, scope.name),
    ))
    .limit(1);
  return row ? toApi(row) : null;
}

/** Clears any existing default template of the project inside the given transaction. */
async function clearExistingDefault(tx: Db, scope: WatchPlanTemplateScope, keepId?: string): Promise<void> {
  const existing = await tx
    .select({ id: microvacWatchPlanTemplates.id })
    .from(microvacWatchPlanTemplates)
    .where(and(
      eq(microvacWatchPlanTemplates.companyId, scope.companyId),
      eq(microvacWatchPlanTemplates.projectId, scope.projectId),
      eq(microvacWatchPlanTemplates.isDefault, true),
    ));
  for (const row of existing) {
    if (row.id === keepId) continue;
    await tx.update(microvacWatchPlanTemplates).set({ isDefault: false }).where(eq(microvacWatchPlanTemplates.id, row.id));
  }
}

export interface CreateWatchPlanTemplateInput extends WatchPlanTemplateScope {
  name: string;
  checks: WatchPlanTemplateCheckSpec[];
  isDefault?: boolean;
}

export async function createWatchPlanTemplate(db: Db, input: CreateWatchPlanTemplateInput): Promise<WatchPlanTemplate> {
  const existing = await getWatchPlanTemplateByName(db, { companyId: input.companyId, projectId: input.projectId, name: input.name });
  if (existing) throw conflict(`A template named "${input.name}" already exists for this project`, { code: "duplicate_template_name" });

  return db.transaction(async (tx) => {
    if (input.isDefault) await clearExistingDefault(tx as unknown as Db, input);
    const row: NewWatchPlanTemplateRow = {
      companyId: input.companyId,
      projectId: input.projectId,
      name: input.name,
      checks: input.checks,
      isDefault: input.isDefault ?? false,
    };
    const [inserted] = await tx.insert(microvacWatchPlanTemplates).values(row).returning();
    if (!inserted) throw new Error("Could not create the watch plan template");
    return toApi(inserted);
  });
}

export interface UpdateWatchPlanTemplateInput extends WatchPlanTemplateScope {
  templateId: string;
  name?: string;
  checks?: WatchPlanTemplateCheckSpec[];
  isDefault?: boolean;
}

export async function updateWatchPlanTemplate(db: Db, input: UpdateWatchPlanTemplateInput): Promise<WatchPlanTemplate> {
  await getWatchPlanTemplate(db, input); // 404s if missing or out of scope
  if (input.name !== undefined) {
    const sameName = await getWatchPlanTemplateByName(db, { companyId: input.companyId, projectId: input.projectId, name: input.name });
    if (sameName && sameName.id !== input.templateId) {
      throw conflict(`A template named "${input.name}" already exists for this project`, { code: "duplicate_template_name" });
    }
  }

  return db.transaction(async (tx) => {
    if (input.isDefault === true) await clearExistingDefault(tx as unknown as Db, input, input.templateId);
    const patch: Partial<NewWatchPlanTemplateRow> = { updatedAt: new Date() };
    if (input.name !== undefined) patch.name = input.name;
    if (input.checks !== undefined) patch.checks = input.checks;
    if (input.isDefault !== undefined) patch.isDefault = input.isDefault;
    const [updated] = await tx
      .update(microvacWatchPlanTemplates)
      .set(patch)
      .where(and(eq(microvacWatchPlanTemplates.id, input.templateId), eq(microvacWatchPlanTemplates.companyId, input.companyId)))
      .returning();
    if (!updated) throw notFound("Watch plan template not found");
    return toApi(updated);
  });
}

export async function deleteWatchPlanTemplate(db: Db, scope: WatchPlanTemplateScope & { templateId: string }): Promise<void> {
  const deleted = await db
    .delete(microvacWatchPlanTemplates)
    .where(and(
      eq(microvacWatchPlanTemplates.id, scope.templateId),
      eq(microvacWatchPlanTemplates.companyId, scope.companyId),
      eq(microvacWatchPlanTemplates.projectId, scope.projectId),
    ))
    .returning({ id: microvacWatchPlanTemplates.id });
  if (deleted.length === 0) throw notFound("Watch plan template not found");
}
