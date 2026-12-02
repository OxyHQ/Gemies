-- oxy:deploy-phase=pre
-- The lease token is nullable for existing rows; the two binding tables start empty.
CREATE TABLE "channel_binding_codes" (
	"code_hash" text PRIMARY KEY NOT NULL,
	"agent_id" text NOT NULL,
	"owner_oxy_user_id" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "channel_bindings" (
	"id" text PRIMARY KEY NOT NULL,
	"platform" text NOT NULL,
	"scope" text NOT NULL,
	"target_id" text NOT NULL,
	"agent_id" text NOT NULL,
	"owner_oxy_user_id" text NOT NULL,
	CONSTRAINT "channel_bindings_platform_check" CHECK ("channel_bindings"."platform" in ('discord', 'slack', 'whatsapp')),
	CONSTRAINT "channel_bindings_scope_check" CHECK ("channel_bindings"."scope" in ('channel', 'server', 'dm'))
);
--> statement-breakpoint
ALTER TABLE "channel_inbound" ADD COLUMN "lease_token" text;--> statement-breakpoint
ALTER TABLE "channel_binding_codes" ADD CONSTRAINT "channel_binding_codes_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_bindings" ADD CONSTRAINT "channel_bindings_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "channel_binding_codes_expiry_idx" ON "channel_binding_codes" USING btree ("expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "channel_bindings_target_key" ON "channel_bindings" USING btree ("platform","scope","target_id");--> statement-breakpoint
CREATE INDEX "channel_bindings_agent_idx" ON "channel_bindings" USING btree ("agent_id");
