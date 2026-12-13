CREATE TABLE "ai_account_quota_readings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"connection_id" uuid NOT NULL,
	"grant_id" uuid NOT NULL,
	"window_kind" text NOT NULL,
	"used_percent" double precision NOT NULL,
	"resets_at" timestamp with time zone,
	"observed_at" timestamp with time zone NOT NULL,
	"last_probed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_error_code" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ai_account_quota_readings_window_kind_check" CHECK ("ai_account_quota_readings"."window_kind" in ('quota_5h', 'quota_weekly')),
	CONSTRAINT "ai_account_quota_readings_used_percent_bounds" CHECK ("ai_account_quota_readings"."used_percent" >= 0 and "ai_account_quota_readings"."used_percent" <= 100)
);
--> statement-breakpoint
ALTER TABLE "ai_account_quota_readings" ADD CONSTRAINT "ai_account_quota_readings_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_account_quota_readings" ADD CONSTRAINT "ai_account_quota_readings_connection_id_tool_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."tool_connections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_account_quota_readings" ADD CONSTRAINT "ai_account_quota_readings_company_grant_fk" FOREIGN KEY ("company_id","grant_id") REFERENCES "public"."connection_grants"("company_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ai_account_quota_readings_company_idx" ON "ai_account_quota_readings" USING btree ("company_id");--> statement-breakpoint
CREATE INDEX "ai_account_quota_readings_observed_at_idx" ON "ai_account_quota_readings" USING btree ("observed_at");--> statement-breakpoint
CREATE UNIQUE INDEX "ai_account_quota_readings_grant_window_uq" ON "ai_account_quota_readings" USING btree ("connection_id","grant_id","window_kind");