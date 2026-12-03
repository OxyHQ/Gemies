-- oxy:deploy-phase=pre
CREATE TABLE "agent_memories" (
	"id" text PRIMARY KEY NOT NULL,
	"agent_id" text NOT NULL,
	"oxy_user_id" text NOT NULL,
	"actor_oxy_account_id" text NOT NULL,
	"type" text NOT NULL,
	"content" text NOT NULL,
	"importance" integer DEFAULT 2 NOT NULL,
	"source" text NOT NULL,
	"confidence" real DEFAULT 1 NOT NULL,
	"sensitivity" text,
	"valid_until" timestamp with time zone,
	"follow_up_at" timestamp with time zone,
	"followed_up_at" timestamp with time zone,
	"follow_up_attempted_at" timestamp with time zone,
	"supersedes_id" text,
	"superseded_at" timestamp with time zone,
	"person_edited_at" timestamp with time zone,
	"last_used_at" timestamp with time zone,
	"source_document_id" text,
	"purge_at" timestamp with time zone GENERATED ALWAYS AS (case when "type" = 'short_term' then "valid_until" end) STORED,
	"created_at" timestamp with time zone DEFAULT date_trunc('milliseconds', now()) NOT NULL,
	"updated_at" timestamp with time zone DEFAULT date_trunc('milliseconds', now()) NOT NULL,
	CONSTRAINT "agent_memories_type_check" CHECK ("agent_memories"."type" in ('short_term', 'long_term', 'preference', 'fact', 'situation')),
	CONSTRAINT "agent_memories_source_check" CHECK ("agent_memories"."source" in ('user_stated', 'inferred')),
	CONSTRAINT "agent_memories_sensitivity_check" CHECK ("agent_memories"."sensitivity" in ('health', 'religion', 'politics', 'sexuality', 'ethnicity', 'trade_union', 'genetic', 'biometric', 'criminal')),
	CONSTRAINT "agent_memories_importance_check" CHECK ("agent_memories"."importance" between 1 and 3),
	CONSTRAINT "agent_memories_confidence_check" CHECK ("agent_memories"."confidence" between 0 and 1),
	CONSTRAINT "agent_memories_content_check" CHECK (length("agent_memories"."content") > 0),
	CONSTRAINT "agent_memories_short_term_expires_check" CHECK ("agent_memories"."type" <> 'short_term' or "agent_memories"."valid_until" is not null)
);
--> statement-breakpoint
CREATE INDEX "agent_memories_scope_current_idx" ON "agent_memories" USING btree ("agent_id","oxy_user_id") WHERE "agent_memories"."superseded_at" is null;--> statement-breakpoint
CREATE INDEX "agent_memories_follow_up_due_idx" ON "agent_memories" USING btree ("follow_up_at") WHERE "agent_memories"."follow_up_at" is not null and "agent_memories"."followed_up_at" is null and "agent_memories"."superseded_at" is null;--> statement-breakpoint
CREATE INDEX "agent_memories_purge_idx" ON "agent_memories" USING btree ("purge_at") WHERE "agent_memories"."purge_at" is not null;
