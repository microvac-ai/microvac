CREATE TABLE "project_hermes_summaries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"content" text,
	"status" text DEFAULT 'idle' NOT NULL,
	"failure_reason" text,
	"generating_issue_id" uuid,
	"last_generated_at" timestamp with time zone,
	"last_generated_by_agent_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "project_hermes_summaries" ADD CONSTRAINT "project_hermes_summaries_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_hermes_summaries" ADD CONSTRAINT "project_hermes_summaries_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_hermes_summaries" ADD CONSTRAINT "project_hermes_summaries_generating_issue_id_issues_id_fk" FOREIGN KEY ("generating_issue_id") REFERENCES "public"."issues"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_hermes_summaries" ADD CONSTRAINT "project_hermes_summaries_last_generated_by_agent_id_agents_id_fk" FOREIGN KEY ("last_generated_by_agent_id") REFERENCES "public"."agents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "project_hermes_summaries_project_uq" ON "project_hermes_summaries" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX "project_hermes_summaries_company_idx" ON "project_hermes_summaries" USING btree ("company_id");