-- paperclip:migration-compat online_compatible: a partial unique index keyed on
-- origin_kind = 'publication_author_task', which no running or previous
-- release ever writes (its producer ships in this same change); no existing
-- row can violate it, so it takes its ACCESS EXCLUSIVE catalog lock only
-- briefly with nothing to block. Accepted by Takumi — Lead Dev général.
CREATE UNIQUE INDEX "issues_active_publication_author_task_uq" ON "issues" USING btree ("company_id","origin_kind","origin_id") WHERE "issues"."origin_kind" = 'publication_author_task'
          and "issues"."origin_id" is not null
          and "issues"."hidden_at" is null
          and "issues"."status" not in ('done', 'cancelled');
