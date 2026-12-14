ALTER TABLE "floorplan_reports" ADD COLUMN "project_id" uuid;--> statement-breakpoint
ALTER TABLE "floorplan_reports" ADD CONSTRAINT "floorplan_reports_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action NOT VALID;
