import { eq, sql } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import { publications } from "@paperclipai/db";
import { migrateV1PublicationToContentStage } from "@paperclipai/shared";

export interface ContentStageMigrationBackfillResult {
  scanned: number;
  migrated: number;
}

/**
 * One-time, idempotent backfill of existing Publications V1 rows (MON-1648)
 * to their ADR 0042 content-stage equivalent (MON-2103). The pure mapping
 * lives in packages/shared/src/microvac/publication-content-stages.ts
 * (`migrateV1PublicationToContentStage`); this selects the rows that still
 * carry the old shape and rewrites each one, following the same
 * `backfillLegacyToolOAuthTokens`/`backfillPrincipalAccessCompatibility`
 * pattern (a startup pass, not a SQL migration).
 *
 * Called at startup from `server/src/index.ts` (MON-2104): the service and
 * routes now speak the content-stage model exclusively, so every row must be
 * converted before anything reads or mutates it.
 *
 * Candidate selection must not re-touch an already-migrated row. The new
 * model's stage keys ("text"/"media"/"storyboard") never collide with V1's
 * phase keys ("media_review"/"editorial_review"), but its *status* string
 * can coincidentally equal a V1 phase name ("media_review" is also the
 * review status of the new "media" stage: a `linkedin_text_media` row whose
 * text stage is approved and media stage is under review). So a row is only
 * a candidate when:
 *  - its `phase_approvals` already carries an old-shaped key (covers every
 *    row at or past `send_authorization`, where V1 guarantees every
 *    validation phase was approved to get there), or
 *  - its status is a legacy phase name AND it carries none of the new-shaped
 *    keys yet (nothing approved under either model — the only shape-neutral
 *    state, so the status string is the sole signal available).
 * An already-migrated row at status "media_review" always has
 * `stageApprovals.text === true` (new model invariant: "media" is only the
 * next unapproved stage once "text" is approved), so it is excluded by the
 * second clause's "no new-shaped key yet" condition.
 */
export async function backfillPublicationsToContentStages(db: Db): Promise<ContentStageMigrationBackfillResult> {
  const candidates = await db
    .select()
    .from(publications)
    .where(sql`
      (${publications.stageApprovals} ?| array['editorial_review', 'media_review'])
      OR (
        ${publications.status} IN ('media_review', 'editorial_review')
        AND NOT (${publications.stageApprovals} ?| array['text', 'media', 'storyboard'])
      )
    `);

  for (const row of candidates) {
    const next = migrateV1PublicationToContentStage({
      type: row.type,
      status: row.status,
      // The physical JSONB still holds the pre-migration (V1) shape for an
      // unconverted row even though the column's forward-looking TS type is
      // the new one: this cast documents that gap, it does not create it.
      phaseApprovals: (row.stageApprovals ?? {}) as unknown as Partial<Record<"editorial_review" | "media_review", boolean>>,
    });
    await db
      .update(publications)
      .set({
        status: next.status,
        stageApprovals: next.stageApprovals,
        updatedAt: new Date(),
      })
      .where(eq(publications.id, row.id));
  }

  return { scanned: candidates.length, migrated: candidates.length };
}
