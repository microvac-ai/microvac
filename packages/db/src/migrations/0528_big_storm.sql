-- paperclip:migration-compat online_compatible: these three CHECK constraints
-- only constrain rows where metric = 'quota_percent'. The previous release's
-- Zod validator only accepts metric = 'billed_cents' (BUDGET_METRICS did not
-- include quota_percent before this change), so it can never write a row the
-- new constraints reject; every row it writes satisfies the "metric <>
-- 'quota_percent' or ..." branch trivially. No existing row is touched.
ALTER TABLE "budget_policies" ADD CONSTRAINT "budget_policies_metric_window_kind_valid" CHECK (("budget_policies"."metric" = 'billed_cents' and "budget_policies"."window_kind" in ('calendar_month_utc', 'lifetime'))
        or ("budget_policies"."metric" = 'quota_percent' and "budget_policies"."window_kind" in ('quota_5h', 'quota_weekly')));--> statement-breakpoint
ALTER TABLE "budget_policies" ADD CONSTRAINT "budget_policies_quota_percent_scope_valid" CHECK ("budget_policies"."metric" <> 'quota_percent' or "budget_policies"."scope_type" in ('company', 'agent'));--> statement-breakpoint
ALTER TABLE "budget_policies" ADD CONSTRAINT "budget_policies_quota_percent_amount_bounds" CHECK ("budget_policies"."metric" <> 'quota_percent' or ("budget_policies"."amount" >= 1 and "budget_policies"."amount" <= 100));