import { and, eq, inArray, sql } from "drizzle-orm";
import { issues, type Db } from "@paperclipai/db";
import { issueReadSqlCondition, type AuthorizationActor } from "../../services/authorization.js";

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
      // `union` drops a row it already has, so a cycle of parents ends.
      const rows = await db.execute<{ id: string }>(sql`
        with recursive line as (
          select id, parent_id from issues where id = ${taskId} and company_id = ${companyId}
          union
          select parent.id, parent.parent_id from issues parent join line on parent.id = line.parent_id
          where parent.company_id = ${companyId}
        )
        select id from line where parent_id is null`);
      return Array.from(rows)[0]?.id ?? null;
    },
  };
}

export type TaskReader = ReturnType<typeof taskReader>;
