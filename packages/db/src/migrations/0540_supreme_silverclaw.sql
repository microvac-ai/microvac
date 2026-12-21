CREATE TABLE "hermes_quota_readings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"hermes_home" text NOT NULL,
	"provider" text NOT NULL,
	"identity" text,
	"window_key" text NOT NULL,
	"window_sec" integer,
	"used_percent" double precision NOT NULL,
	"resets_at" timestamp with time zone,
	"fetched_at" timestamp with time zone NOT NULL,
	"source" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "hermes_quota_readings_account_window_uq" UNIQUE NULLS NOT DISTINCT("company_id","hermes_home","provider","identity","window_key"),
	CONSTRAINT "hermes_quota_readings_source_check" CHECK ("hermes_quota_readings"."source" in ('poll', 'run')),
	CONSTRAINT "hermes_quota_readings_used_percent_bounds" CHECK ("hermes_quota_readings"."used_percent" >= 0 and "hermes_quota_readings"."used_percent" <= 100)
);
--> statement-breakpoint
CREATE TABLE "run_quota_shares" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"run_id" uuid NOT NULL,
	"agent_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"identity" text,
	"window_key" text NOT NULL,
	"start_percent" double precision,
	"end_percent" double precision,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "run_quota_shares_run_window_uq" UNIQUE NULLS NOT DISTINCT("run_id","provider","identity","window_key")
);
--> statement-breakpoint
ALTER TABLE "hermes_quota_readings" ADD CONSTRAINT "hermes_quota_readings_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "run_quota_shares" ADD CONSTRAINT "run_quota_shares_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "run_quota_shares" ADD CONSTRAINT "run_quota_shares_run_id_heartbeat_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."heartbeat_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "run_quota_shares" ADD CONSTRAINT "run_quota_shares_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "hermes_quota_readings_company_home_idx" ON "hermes_quota_readings" USING btree ("company_id","hermes_home");--> statement-breakpoint
CREATE INDEX "run_quota_shares_company_agent_idx" ON "run_quota_shares" USING btree ("company_id","agent_id","recorded_at");