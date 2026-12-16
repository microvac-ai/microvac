CREATE TABLE "microvac_watch_plan_templates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"name" text NOT NULL,
	"checks" jsonb NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "microvac_watch_plan_templates" ADD CONSTRAINT "microvac_watch_plan_templates_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "microvac_watch_plan_templates" ADD CONSTRAINT "microvac_watch_plan_templates_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "microvac_watch_plan_templates_project_name_uq" ON "microvac_watch_plan_templates" USING btree ("project_id","name");--> statement-breakpoint
CREATE UNIQUE INDEX "microvac_watch_plan_templates_project_default_uq" ON "microvac_watch_plan_templates" USING btree ("project_id") WHERE "microvac_watch_plan_templates"."is_default" = true;