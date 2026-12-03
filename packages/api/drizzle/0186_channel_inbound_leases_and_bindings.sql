-- oxy:deploy-phase=pre
-- The lease token is nullable for existing rows; the two binding tables start empty.
CREATE TABLE IF NOT EXISTS "channel_binding_codes" (
	"code_hash" text PRIMARY KEY NOT NULL,
	"agent_id" text NOT NULL,
	"owner_oxy_user_id" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "channel_binding_codes_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "channel_bindings" (
	"id" text PRIMARY KEY NOT NULL,
	"platform" text NOT NULL,
	"scope" text NOT NULL,
	"target_id" text NOT NULL,
	"agent_id" text NOT NULL,
	"owner_oxy_user_id" text NOT NULL,
	CONSTRAINT "channel_bindings_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE cascade,
	CONSTRAINT "channel_bindings_platform_check" CHECK ("channel_bindings"."platform" in ('discord', 'slack', 'whatsapp')),
	CONSTRAINT "channel_bindings_scope_check" CHECK ("channel_bindings"."scope" in ('channel', 'server', 'dm'))
);
--> statement-breakpoint
ALTER TABLE "channel_inbound" ADD COLUMN IF NOT EXISTS "lease_token" text;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "channel_binding_codes_expiry_idx" ON "channel_binding_codes" USING btree ("expires_at");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "channel_bindings_target_key" ON "channel_bindings" USING btree ("platform","scope","target_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "channel_bindings_agent_idx" ON "channel_bindings" USING btree ("agent_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "channel_replies" (
	"id" text PRIMARY KEY NOT NULL,
	"inbound_id" text NOT NULL,
	"chunk_index" integer NOT NULL,
	"platform" text NOT NULL,
	"destination" text NOT NULL,
	"thread_id" text,
	"reply_to_id" text,
	"body" text,
	"owner_oxy_user_id" text,
	"status" text DEFAULT 'reserved' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
	"lease_token" text,
	"lease_until" timestamp with time zone,
	"uncertain_since" timestamp with time zone,
	"provider_message_id" text,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT date_trunc('milliseconds', now()) NOT NULL,
	"updated_at" timestamp with time zone DEFAULT date_trunc('milliseconds', now()) NOT NULL,
	"delivered_at" timestamp with time zone,
	CONSTRAINT "channel_replies_inbound_id_channel_inbound_id_fk" FOREIGN KEY ("inbound_id") REFERENCES "public"."channel_inbound"("id") ON DELETE cascade,
	CONSTRAINT "channel_replies_status_check" CHECK ("channel_replies"."status" in ('reserved', 'sending', 'delivered', 'failed')),
	CONSTRAINT "channel_replies_platform_check" CHECK ("channel_replies"."platform" in ('discord', 'slack', 'whatsapp'))
);
--> statement-breakpoint
ALTER TABLE "bot_users" ADD COLUMN IF NOT EXISTS "answering_agent_id" text;
--> statement-breakpoint
ALTER TABLE "bot_users" ADD COLUMN IF NOT EXISTS "inbound_next_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "channel_inbound" ADD COLUMN IF NOT EXISTS "available_at" timestamp with time zone DEFAULT now() NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "channel_replies_chunk_key" ON "channel_replies" USING btree ("inbound_id","chunk_index");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "channel_replies_due_idx" ON "channel_replies" USING btree ("next_attempt_at") WHERE "channel_replies"."status" in ('reserved', 'sending');
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "channel_replies_provider_message_idx" ON "channel_replies" USING btree ("platform","provider_message_id") WHERE "channel_replies"."provider_message_id" is not null;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "channel_inbound_ready_idx" ON "channel_inbound" USING btree ("available_at") WHERE "channel_inbound"."status" = 'received';
--> statement-breakpoint
ALTER TABLE "channel_inbound"
	DROP CONSTRAINT IF EXISTS "channel_inbound_status_check",
	ADD CONSTRAINT "channel_inbound_status_check" CHECK ("channel_inbound"."status" in ('received', 'processing', 'reply_pending', 'done', 'failed'));
--> statement-breakpoint
ALTER TABLE "channel_inbound" ADD COLUMN IF NOT EXISTS "turn_checkpoint" jsonb;
--> statement-breakpoint
ALTER TABLE "channel_inbound" ADD COLUMN IF NOT EXISTS "action_receipt" text;
