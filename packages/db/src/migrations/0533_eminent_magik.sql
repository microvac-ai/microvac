-- paperclip:migration-compat online_compatible: adds project_workspace_id and html as nullable columns, and the FK as NOT VALID (not scanned/validated while writes are blocked); the previous release never reads or writes either new column, so it keeps working unchanged on either side of the deploy.
ALTER TABLE "archify_reports" ADD COLUMN "project_workspace_id" uuid;--> statement-breakpoint
ALTER TABLE "archify_reports" ADD COLUMN "html" text;--> statement-breakpoint
ALTER TABLE "archify_reports" ADD CONSTRAINT "archify_reports_project_workspace_id_project_workspaces_id_fk" FOREIGN KEY ("project_workspace_id") REFERENCES "public"."project_workspaces"("id") ON DELETE cascade ON UPDATE no action NOT VALID;
