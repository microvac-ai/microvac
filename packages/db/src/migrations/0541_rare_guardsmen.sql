CREATE TABLE "publication_verdicts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"publication_id" uuid NOT NULL,
	"stage" text NOT NULL,
	"publication_version" integer NOT NULL,
	"decision" text NOT NULL,
	"comment" text,
	"content_snapshot" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"actor_type" text NOT NULL,
	"actor_user_id" text,
	"actor_agent_id" uuid,
	"run_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "publication_verdicts_stage_check" CHECK ("publication_verdicts"."stage" in ('text', 'media', 'storyboard')),
	CONSTRAINT "publication_verdicts_decision_check" CHECK ("publication_verdicts"."decision" in ('approve', 'rework', 'reject', 'reopen')),
	CONSTRAINT "publication_verdicts_actor_type_check" CHECK ("publication_verdicts"."actor_type" in ('user', 'agent')),
	CONSTRAINT "publication_verdicts_actor_presence_check" CHECK ("publication_verdicts"."actor_user_id" is not null or "publication_verdicts"."actor_agent_id" is not null),
	CONSTRAINT "publication_verdicts_agent_run_check" CHECK ("publication_verdicts"."actor_type" <> 'agent' or "publication_verdicts"."run_id" is not null)
);
--> statement-breakpoint
ALTER TABLE "publication_verdicts" ADD CONSTRAINT "publication_verdicts_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "publication_verdicts" ADD CONSTRAINT "publication_verdicts_publication_id_publications_id_fk" FOREIGN KEY ("publication_id") REFERENCES "public"."publications"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "publication_verdicts" ADD CONSTRAINT "publication_verdicts_actor_agent_id_agents_id_fk" FOREIGN KEY ("actor_agent_id") REFERENCES "public"."agents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "publication_verdicts_publication_created_idx" ON "publication_verdicts" USING btree ("publication_id","created_at");--> statement-breakpoint
CREATE INDEX "publication_verdicts_company_idx" ON "publication_verdicts" USING btree ("company_id");