-- paperclip:migration-compat online_compatible: a partial unique index keyed on
-- origin_kind = 'publication_due', which no running or previous release ever
-- writes (its producer ships in a later change, MON-1788 tranche 2); no
-- existing row can violate it, so it takes its ACCESS EXCLUSIVE catalog lock
-- only briefly with nothing to block. Accepted by Takumi — Lead Dev général.
CREATE UNIQUE INDEX "issues_active_publication_due_wake_uq" ON "issues" USING btree ("company_id","origin_kind","origin_id") WHERE "issues"."origin_kind" = 'publication_due'
          and "issues"."origin_id" is not null
          and "issues"."hidden_at" is null
          and "issues"."status" not in ('done', 'cancelled');