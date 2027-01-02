import { and, eq, inArray, sql } from "drizzle-orm";
import { issues, type Db } from "@paperclipai/db";
import { issueReadSqlCondition, type AuthorizationActor } from "../../services/authorization.js";

export interface RootTask {
  id: string;
  originKind: string;
}

/** The root of a task, without a check of rights: only for the core itself. */
export async function findRoot(db: Db, companyId: string, taskId: string): Promise<RootTask | null> {
  // `union` drops a row it already has, so a cycle of parents ends.
  const rows = await db.execute<{ id: string; origin_kind: string }>(sql`
    with recursive line as (
      select id, parent_id, origin_kind from issues where id = ${taskId} and company_id = ${companyId}
      union
      select parent.id, parent.parent_id, parent.origin_kind from issues parent join line on parent.id = line.parent_id
      where parent.company_id = ${companyId}
    )
    select id, origin_kind from line where parent_id is null`);
  const root = Array.from(rows)[0];
  return root ? { id: root.id, originKind: root.origin_kind } : null;
}

/** The tasks of one company, limited to what the caller of a plugin route can read (ADR 0048). */
export function taskReader(db: Db, companyId: string, actor: AuthorizationActor) {
  /** Keeps the tasks the caller can read. */
  async function readable(taskIds: string[]): Promise<string[]> {
    if (taskIds.length === 0) return [];
    const rows = await db
      .select({ id: issues.id })
      .from(issues)
      .where(and(eq(issues.companyId, companyId), inArray(issues.id, taskIds), await issueReadSqlCondition(db, actor)));
    return rows.map(({ id }) => id);
  }

  return {
    readable,
    /** The root of a task: the task itself when it has no parent. Null when the caller cannot read the task. */
    async rootOf(taskId: string): Promise<string | null> {
      if ((await readable([taskId])).length === 0) return null;
      return (await findRoot(db, companyId, taskId))?.id ?? null;
    },
  };
}

export type TaskReader = ReturnType<typeof taskReader>;
