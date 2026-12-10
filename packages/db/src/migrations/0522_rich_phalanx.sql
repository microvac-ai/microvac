ALTER TABLE "companies" ADD COLUMN "project_pause_prefs" jsonb DEFAULT '{"resumeBehaviour":"resume_notify","reactivateOnTaskDefault":false}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "resume_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "paused_by_actor_type" text;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "paused_by_actor_id" text;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "pause_note" text;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "resume_behaviour" text;