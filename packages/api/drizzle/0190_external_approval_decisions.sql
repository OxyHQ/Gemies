-- oxy:deploy-phase=pre
--
-- ADR 0043 §5: two new tables for a coding CLI's permission questions and the session allowances
-- a person gives; nothing running reads or writes them before this release.
CREATE TABLE "external_approval_grants" (
	"id" text PRIMARY KEY NOT NULL,
	"agent_id" text NOT NULL,
	"owner_oxy_user_id" text NOT NULL,
	"conversation_id" text NOT NULL,
	"tool" text NOT NULL,
	"target" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT date_trunc('milliseconds', now()) NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "external_approval_requests" (
	"agent_id" text NOT NULL,
	"request_id" text NOT NULL,
	"owner_oxy_user_id" text NOT NULL,
	"conversation_id" text,
	"turn_id" text NOT NULL,
	"tool" text NOT NULL,
	"summary" text,
	"options" jsonb,
	"status" text DEFAULT 'pending' NOT NULL,
	"decision" text,
	"option_id" text,
	"feedback" text,
	"created_at" timestamp with time zone DEFAULT date_trunc('milliseconds', now()) NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"decided_at" timestamp with time zone,
	CONSTRAINT "external_approval_requests_agent_id_request_id_pk" PRIMARY KEY("agent_id","request_id"),
	CONSTRAINT "external_approval_requests_status_check" CHECK ("external_approval_requests"."status" in ('pending', 'decided', 'expired', 'ended')),
	CONSTRAINT "external_approval_requests_decision_check" CHECK ("external_approval_requests"."decision" in ('allow', 'allow_session', 'deny', 'cancel')),
	CONSTRAINT "external_approval_requests_decided_check" CHECK (("external_approval_requests"."status" = 'decided') = ("external_approval_requests"."decision" IS NOT NULL AND "external_approval_requests"."decided_at" IS NOT NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "external_approval_grants_scope_key" ON "external_approval_grants" USING btree ("agent_id","conversation_id","tool","target");--> statement-breakpoint
CREATE INDEX "external_approval_grants_conversation_idx" ON "external_approval_grants" USING btree ("conversation_id","agent_id");--> statement-breakpoint
CREATE INDEX "external_approval_grants_expiry_idx" ON "external_approval_grants" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "external_approval_requests_turn_idx" ON "external_approval_requests" USING btree ("turn_id");--> statement-breakpoint
CREATE INDEX "external_approval_requests_created_idx" ON "external_approval_requests" USING btree ("created_at");