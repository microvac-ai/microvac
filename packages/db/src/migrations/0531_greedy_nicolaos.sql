CREATE TABLE "floorplan_reports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"repository" text NOT NULL,
	"commit_sha" text,
	"floorplan_version" text NOT NULL,
	"generated_at" timestamp with time zone NOT NULL,
	"ok" boolean NOT NULL,
	"refusal_reason" text,
	"map_html" text,
	"health_check" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "floorplan_reports" ADD CONSTRAINT "floorplan_reports_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;