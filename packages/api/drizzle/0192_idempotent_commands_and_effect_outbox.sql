-- oxy:deploy-phase=pre
CREATE TABLE "command_receipts" (
	"scope" text NOT NULL,
	"command_id" text NOT NULL,
	"kind" text NOT NULL,
	"fingerprint" text NOT NULL,
	"status" text NOT NULL,
	"result" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT date_trunc('milliseconds', now()) NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "command_receipts_scope_command_id_pk" PRIMARY KEY("scope","command_id"),
	CONSTRAINT "command_receipts_kind_check" CHECK ("command_receipts"."kind" in ('chat.turn', 'agent.create')),
	CONSTRAINT "command_receipts_status_check" CHECK ("command_receipts"."status" in ('accepted', 'rejected'))
);
--> statement-breakpoint
CREATE TABLE "effect_outbox" (
	"id" text PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"dedupe_key" text NOT NULL,
	"payload" jsonb NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"max_attempts" integer NOT NULL,
	"available_at" timestamp with time zone NOT NULL,
	"lease_owner" text,
	"lease_until" timestamp with time zone,
	"last_error" text,
	"processed_at" timestamp with time zone,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT date_trunc('milliseconds', now()) NOT NULL,
	"updated_at" timestamp with time zone DEFAULT date_trunc('milliseconds', now()) NOT NULL,
	CONSTRAINT "effect_outbox_kind_check" CHECK ("effect_outbox"."kind" in ('credit.settle', 'notification.send')),
	CONSTRAINT "effect_outbox_status_check" CHECK ("effect_outbox"."status" in ('pending', 'processing', 'done', 'dead_letter'))
);
--> statement-breakpoint
CREATE INDEX "command_receipts_expiry_idx" ON "command_receipts" USING btree ("expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "effect_outbox_dedupe_uidx" ON "effect_outbox" USING btree ("dedupe_key");--> statement-breakpoint
CREATE INDEX "effect_outbox_claim_idx" ON "effect_outbox" USING btree ("status","available_at","created_at");--> statement-breakpoint
CREATE INDEX "effect_outbox_lease_idx" ON "effect_outbox" USING btree ("status","lease_until");--> statement-breakpoint
CREATE INDEX "effect_outbox_expiry_idx" ON "effect_outbox" USING btree ("expires_at");