CREATE TABLE "archify_reports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"repository" text NOT NULL,
	"commit_sha" text,
	"archify_version" text NOT NULL,
	"analyzed_at" timestamp with time zone NOT NULL,
	"ok" boolean NOT NULL,
	"refusal_reason" text,
	"findings" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "archify_reports" ADD CONSTRAINT "archify_reports_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;