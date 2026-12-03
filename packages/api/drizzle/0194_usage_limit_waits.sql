-- oxy:deploy-phase=pre
CREATE TABLE "usage_limit_waits" (
	"id" text PRIMARY KEY NOT NULL,
	"oxy_user_id" text NOT NULL,
	"conversation_id" text NOT NULL,
	"agent_id" text NOT NULL,
	"user_message_id" text,
	"assistant_message_id" text,
	"source" text NOT NULL,
	"reset_at" timestamp with time zone NOT NULL,
	"auto_resume" boolean NOT NULL,
	"state" text DEFAULT 'waiting' NOT NULL,
	"lease_owner" text,
	"lease_until" timestamp with time zone,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT date_trunc('milliseconds', now()) NOT NULL,
	"updated_at" timestamp with time zone DEFAULT date_trunc('milliseconds', now()) NOT NULL,
	CONSTRAINT "usage_limit_waits_source_check" CHECK ("usage_limit_waits"."source" in ('plan_window', 'provider')),
	CONSTRAINT "usage_limit_waits_state_check" CHECK ("usage_limit_waits"."state" in ('waiting', 'resuming', 'resumed', 'failed', 'superseded'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "usage_limit_waits_conversation_uidx" ON "usage_limit_waits" USING btree ("oxy_user_id","conversation_id");--> statement-breakpoint
CREATE INDEX "usage_limit_waits_claim_idx" ON "usage_limit_waits" USING btree ("state","auto_resume","reset_at");--> statement-breakpoint
CREATE INDEX "usage_limit_waits_expiry_idx" ON "usage_limit_waits" USING btree ("expires_at");