CREATE TABLE "issue_pr_ci_watches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"issue_id" uuid NOT NULL,
	"owner" text NOT NULL,
	"repo" text NOT NULL,
	"pr_number" integer NOT NULL,
	"head_sha" text,
	"head_sha_seen_at" timestamp with time zone,
	"status" text DEFAULT 'watching' NOT NULL,
	"conclusion" text,
	"failure_count" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	"next_poll_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_polled_at" timestamp with time zone,
	"result_comment_id" uuid,
	"requested_by_agent_id" uuid,
	"requested_by_user_id" text,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "issue_pr_ci_watches" ADD CONSTRAINT "issue_pr_ci_watches_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "issue_pr_ci_watches" ADD CONSTRAINT "issue_pr_ci_watches_issue_id_issues_id_fk" FOREIGN KEY ("issue_id") REFERENCES "public"."issues"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "issue_pr_ci_watches_active_issue_uq" ON "issue_pr_ci_watches" USING btree ("company_id","issue_id") WHERE "issue_pr_ci_watches"."status" = 'watching';--> statement-breakpoint
CREATE INDEX "issue_pr_ci_watches_due_poll_idx" ON "issue_pr_ci_watches" USING btree ("next_poll_at","id") WHERE "issue_pr_ci_watches"."status" = 'watching';--> statement-breakpoint
CREATE INDEX "issue_pr_ci_watches_company_issue_idx" ON "issue_pr_ci_watches" USING btree ("company_id","issue_id");