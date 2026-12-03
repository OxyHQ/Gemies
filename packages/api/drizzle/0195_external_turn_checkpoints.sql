-- oxy:deploy-phase=pre
CREATE TABLE "external_turn_checkpoints" (
	"agent_id" text NOT NULL,
	"id" text NOT NULL,
	"owner_oxy_user_id" text NOT NULL,
	"conversation_id" text NOT NULL,
	"changes" jsonb NOT NULL,
	"files" integer NOT NULL,
	"shared" boolean NOT NULL,
	"rewindable" boolean NOT NULL,
	"created_at" timestamp with time zone DEFAULT date_trunc('milliseconds', now()) NOT NULL,
	"reverted_at" timestamp with time zone,
	CONSTRAINT "external_turn_checkpoints_agent_id_id_pk" PRIMARY KEY("agent_id","id")
);
--> statement-breakpoint
CREATE INDEX "external_turn_checkpoints_conversation_idx" ON "external_turn_checkpoints" USING btree ("conversation_id","agent_id","created_at");--> statement-breakpoint
CREATE INDEX "external_turn_checkpoints_created_idx" ON "external_turn_checkpoints" USING btree ("created_at");