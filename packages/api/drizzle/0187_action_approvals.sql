-- oxy:deploy-phase=pre
CREATE TABLE "action_approvals" (
	"id" text PRIMARY KEY NOT NULL,
	"oxy_user_id" text NOT NULL,
	"conversation_id" text NOT NULL,
	"request_key" text,
	"ancestor_origin_keys" text[],
	"intent_fingerprint" text,
	"reply_channel" jsonb,
	"attachments" jsonb,
	"channel_reply_claimed_at" timestamp with time zone,
	"agent_id" text NOT NULL,
	"origin" text NOT NULL,
	"origin_id" text NOT NULL,
	"session_id" text,
	"assistant_message_id" text,
	"tool_name" text NOT NULL,
	"args" jsonb NOT NULL,
	"preview" jsonb NOT NULL,
	"target" text NOT NULL,
	"idempotency_key" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"decided_at" timestamp with time zone,
	"decided_by" text,
	"executing_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"result" jsonb,
	"error" text,
	"parked_at" timestamp with time zone,
	"parked_prompt_tokens" integer,
	"parked_completion_tokens" integer,
	"parked_total_tokens" integer,
	"resumed_at" timestamp with time zone,
	"resume_until" timestamp with time zone,
	"surface_application_id" text,
	"mcp_server_id" text,
	"request_text" text,
	"created_at" timestamp with time zone DEFAULT date_trunc('milliseconds', now()) NOT NULL,
	CONSTRAINT "action_approvals_origin_check" CHECK ("action_approvals"."origin" in ('chat', 'work', 'routine')),
	CONSTRAINT "action_approvals_status_check" CHECK ("action_approvals"."status" in ('pending', 'approved', 'executing', 'executed', 'failed', 'rejected', 'expired')),
	CONSTRAINT "action_approvals_decision_check" CHECK (
      ("action_approvals"."status" = 'pending') = ("action_approvals"."decided_at" is null)
      and ("action_approvals"."status" in ('pending', 'expired')) = ("action_approvals"."decided_by" is null)
    ),
	CONSTRAINT "action_approvals_finished_check" CHECK (
      ("action_approvals"."status" in ('executed', 'failed', 'rejected', 'expired')) = ("action_approvals"."finished_at" is not null)
    )
);
--> statement-breakpoint
ALTER TABLE "agents" ADD COLUMN "action_approvals_enabled" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_sessions" ADD COLUMN "approval_scope" jsonb;--> statement-breakpoint
ALTER TABLE "agent_work_items" ADD COLUMN "approval_scope" jsonb;--> statement-breakpoint
CREATE UNIQUE INDEX "action_approvals_origin_uidx" ON "action_approvals" USING btree ("oxy_user_id","origin","origin_id");--> statement-breakpoint
CREATE UNIQUE INDEX "action_approvals_idempotency_uidx" ON "action_approvals" USING btree ("idempotency_key");--> statement-breakpoint
CREATE INDEX "action_approvals_session_idx" ON "action_approvals" USING btree ("session_id");--> statement-breakpoint
CREATE INDEX "action_approvals_routine_idx" ON "action_approvals" USING btree ("origin","origin_id");--> statement-breakpoint
CREATE INDEX "action_approvals_request_veto_idx" ON "action_approvals" USING btree ("oxy_user_id","request_key","intent_fingerprint") WHERE "action_approvals"."status" = 'rejected';--> statement-breakpoint
CREATE INDEX "action_approvals_conversation_idx" ON "action_approvals" USING btree ("oxy_user_id","conversation_id","created_at");--> statement-breakpoint
CREATE INDEX "action_approvals_sweep_idx" ON "action_approvals" USING btree ("status","expires_at","resumed_at");
