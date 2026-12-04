CREATE TABLE "microvac_secret_scopes" (
	"secret_id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"scope" text NOT NULL,
	"env_key" text NOT NULL,
	"requester_agent_id" uuid,
	"agent_ids" uuid[] DEFAULT '{}' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "microvac_secret_scopes" ADD CONSTRAINT "microvac_secret_scopes_secret_id_company_secrets_id_fk" FOREIGN KEY ("secret_id") REFERENCES "public"."company_secrets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "microvac_secret_scopes" ADD CONSTRAINT "microvac_secret_scopes_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "microvac_secret_scopes_company_scope_idx" ON "microvac_secret_scopes" USING btree ("company_id","scope");