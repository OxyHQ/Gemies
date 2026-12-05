-- oxy:deploy-phase=pre
CREATE TABLE "phone_caller_records" (
	"id" text PRIMARY KEY NOT NULL,
	"agent_id" text NOT NULL,
	"data_controller_owner_id" text NOT NULL,
	"group_id" text,
	"caller_number" text NOT NULL,
	"kind" text NOT NULL,
	"content" text NOT NULL,
	"call_id" text,
	"created_at" timestamp with time zone DEFAULT date_trunc('milliseconds', now()) NOT NULL,
	CONSTRAINT "phone_caller_records_kind_check" CHECK ("phone_caller_records"."kind" in ('topic', 'preference', 'name', 'order', 'address', 'appointment', 'contact'))
);
--> statement-breakpoint
CREATE TABLE "phone_challenges" (
	"id" text PRIMARY KEY NOT NULL,
	"purpose" text NOT NULL,
	"owner_oxy_user_id" text NOT NULL,
	"agent_id" text,
	"call_id" text,
	"phone_number" text NOT NULL,
	"code_hash" text NOT NULL,
	"salt" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"consumed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT date_trunc('milliseconds', now()) NOT NULL,
	CONSTRAINT "phone_challenges_purpose_check" CHECK ("phone_challenges"."purpose" in ('trusted_number', 'caller_check'))
);
--> statement-breakpoint
CREATE TABLE "phone_messages" (
	"id" text PRIMARY KEY NOT NULL,
	"agent_id" text NOT NULL,
	"data_controller_owner_id" text NOT NULL,
	"group_id" text,
	"caller_number" text,
	"caller_name" text,
	"text" text NOT NULL,
	"call_id" text,
	"read_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT date_trunc('milliseconds', now()) NOT NULL
);
--> statement-breakpoint
CREATE TABLE "phone_policies" (
	"scope_kind" text NOT NULL,
	"scope_id" text NOT NULL,
	"owner_oxy_user_id" text NOT NULL,
	"access_mode" text,
	"trusted_numbers_enabled" boolean,
	"trusted_acknowledged_at" timestamp with time zone,
	"trusted_notice_version" text,
	"per_caller_memory" boolean,
	"recording" text,
	"created_at" timestamp with time zone DEFAULT date_trunc('milliseconds', now()) NOT NULL,
	"updated_at" timestamp with time zone DEFAULT date_trunc('milliseconds', now()) NOT NULL,
	CONSTRAINT "phone_policies_scope_kind_scope_id_pk" PRIMARY KEY("scope_kind","scope_id"),
	CONSTRAINT "phone_policies_scope_check" CHECK ("phone_policies"."scope_kind" in ('gemie', 'group', 'owner')),
	CONSTRAINT "phone_policies_mode_check" CHECK ("phone_policies"."access_mode" is null or "phone_policies"."access_mode" in ('owner_only', 'public', 'mixed')),
	CONSTRAINT "phone_policies_recording_check" CHECK ("phone_policies"."recording" is null or "phone_policies"."recording" in ('off', 'on'))
);
--> statement-breakpoint
CREATE TABLE "phone_trusted_numbers" (
	"id" text PRIMARY KEY NOT NULL,
	"owner_oxy_user_id" text NOT NULL,
	"agent_id" text,
	"phone_number" text NOT NULL,
	"verified_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"revoked_reason" text,
	"created_at" timestamp with time zone DEFAULT date_trunc('milliseconds', now()) NOT NULL
);
--> statement-breakpoint
CREATE TABLE "phone_unlocks" (
	"id" text PRIMARY KEY NOT NULL,
	"call_id" text NOT NULL,
	"agent_id" text NOT NULL,
	"data_controller_owner_id" text NOT NULL,
	"caller_number" text,
	"attestation" text NOT NULL,
	"outcome" text NOT NULL,
	"reason" text NOT NULL,
	"flagged_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT date_trunc('milliseconds', now()) NOT NULL,
	CONSTRAINT "phone_unlocks_outcome_check" CHECK ("phone_unlocks"."outcome" in ('full', 'public'))
);
--> statement-breakpoint
ALTER TABLE "agent_memories" ADD COLUMN "phone_visibility" text DEFAULT 'private' NOT NULL;--> statement-breakpoint
ALTER TABLE "calls" ADD COLUMN "caller_attestation" text;--> statement-breakpoint
CREATE INDEX "phone_caller_records_caller_idx" ON "phone_caller_records" USING btree ("agent_id","caller_number","created_at");--> statement-breakpoint
CREATE INDEX "phone_caller_records_owner_idx" ON "phone_caller_records" USING btree ("data_controller_owner_id");--> statement-breakpoint
CREATE INDEX "phone_challenges_number_idx" ON "phone_challenges" USING btree ("phone_number","created_at");--> statement-breakpoint
CREATE INDEX "phone_challenges_owner_idx" ON "phone_challenges" USING btree ("owner_oxy_user_id","created_at");--> statement-breakpoint
CREATE INDEX "phone_challenges_call_idx" ON "phone_challenges" USING btree ("call_id") WHERE "phone_challenges"."call_id" is not null;--> statement-breakpoint
CREATE INDEX "phone_messages_owner_idx" ON "phone_messages" USING btree ("data_controller_owner_id","created_at");--> statement-breakpoint
CREATE INDEX "phone_messages_agent_idx" ON "phone_messages" USING btree ("agent_id","created_at");--> statement-breakpoint
CREATE INDEX "phone_policies_owner_idx" ON "phone_policies" USING btree ("owner_oxy_user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "phone_trusted_numbers_active_key" ON "phone_trusted_numbers" USING btree ("owner_oxy_user_id",coalesce("agent_id", ''),"phone_number") WHERE "phone_trusted_numbers"."revoked_at" is null;--> statement-breakpoint
CREATE INDEX "phone_trusted_numbers_number_idx" ON "phone_trusted_numbers" USING btree ("phone_number") WHERE "phone_trusted_numbers"."revoked_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "phone_unlocks_call_key" ON "phone_unlocks" USING btree ("call_id");--> statement-breakpoint
CREATE INDEX "phone_unlocks_owner_idx" ON "phone_unlocks" USING btree ("data_controller_owner_id","created_at");--> statement-breakpoint
ALTER TABLE "agent_memories" ADD CONSTRAINT "agent_memories_phone_visibility_check" CHECK ("agent_memories"."phone_visibility" in ('shareable', 'private', 'never_by_phone'));