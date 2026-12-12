-- paperclip:migration-compat online_compatible: adds two nullable columns and one NOT NULL column with a constant default; the previous release never reads or writes them and no long lock is taken.
ALTER TABLE "heartbeat_runs" ADD COLUMN "slot_class" text DEFAULT 'primary' NOT NULL;--> statement-breakpoint
ALTER TABLE "heartbeat_runs" ADD COLUMN "yield_requested_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "heartbeat_runs" ADD COLUMN "yield_deadline_at" timestamp with time zone;