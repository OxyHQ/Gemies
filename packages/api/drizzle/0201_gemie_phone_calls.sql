-- oxy:deploy-phase=pre
CREATE TABLE "call_audit_events" (
	"id" text PRIMARY KEY NOT NULL,
	"oxy_user_id" text NOT NULL,
	"call_id" text,
	"agent_id" text,
	"actor" text NOT NULL,
	"event" text NOT NULL,
	"to_number" text,
	"from_number" text,
	"purpose" text,
	"duration_seconds" integer,
	"price_usd" double precision,
	"credits" integer,
	"detail" text,
	"created_at" timestamp with time zone DEFAULT date_trunc('milliseconds', now()) NOT NULL,
	CONSTRAINT "call_audit_events_actor_check" CHECK ("call_audit_events"."actor" in ('gemie', 'person', 'provider', 'system')),
	CONSTRAINT "call_audit_events_event_check" CHECK ("call_audit_events"."event" in ('caller_id.started', 'caller_id.verified', 'caller_id.failed', 'caller_id.removed', 'call.proposed', 'call.refused', 'call.approved', 'call.declined', 'call.cancelled', 'call.expired', 'call.placed', 'call.place_failed', 'call.provider_status', 'call.ended', 'call.billed'))
);
--> statement-breakpoint
CREATE TABLE "call_caller_ids" (
	"oxy_user_id" text PRIMARY KEY NOT NULL,
	"phone_number" text,
	"provider_sid" text,
	"verified_at" timestamp with time zone,
	"pending_number" text,
	"verification_id" text,
	"pending_expires_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT date_trunc('milliseconds', now()) NOT NULL,
	"updated_at" timestamp with time zone DEFAULT date_trunc('milliseconds', now()) NOT NULL
);
--> statement-breakpoint
ALTER TABLE "calls" DROP CONSTRAINT "calls_status_check";--> statement-breakpoint
ALTER TABLE "calls" DROP CONSTRAINT "calls_end_reason_check";--> statement-breakpoint
ALTER TABLE "calls" ADD COLUMN "language" text;--> statement-breakpoint
ALTER TABLE "calls" ADD COLUMN "voice" text;--> statement-breakpoint
ALTER TABLE "calls" ADD COLUMN "proposal_expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "calls" ADD COLUMN "approved_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "calls" ADD COLUMN "provider_call_sid" text;--> statement-breakpoint
ALTER TABLE "calls" ADD COLUMN "usd_per_minute" double precision;--> statement-breakpoint
ALTER TABLE "calls" ADD COLUMN "billing" jsonb;--> statement-breakpoint
ALTER TABLE "calls" ADD COLUMN "billed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "calls" ADD COLUMN "credits_charged" integer;--> statement-breakpoint
CREATE INDEX "call_audit_events_person_idx" ON "call_audit_events" USING btree ("oxy_user_id","created_at");--> statement-breakpoint
CREATE INDEX "call_audit_events_call_idx" ON "call_audit_events" USING btree ("call_id");--> statement-breakpoint
CREATE INDEX "call_audit_events_number_idx" ON "call_audit_events" USING btree ("event","to_number","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "call_caller_ids_phone_number_key" ON "call_caller_ids" USING btree ("phone_number");--> statement-breakpoint
CREATE UNIQUE INDEX "call_caller_ids_pending_number_key" ON "call_caller_ids" USING btree ("pending_number");--> statement-breakpoint
CREATE UNIQUE INDEX "call_caller_ids_verification_id_key" ON "call_caller_ids" USING btree ("verification_id");--> statement-breakpoint
CREATE INDEX "calls_proposed_idx" ON "calls" USING btree ("proposal_expires_at") WHERE "calls"."status" = 'proposed';--> statement-breakpoint
CREATE INDEX "calls_unbilled_idx" ON "calls" USING btree ("ended_at") WHERE "calls"."billing" is not null and "calls"."billed_at" is null;--> statement-breakpoint
ALTER TABLE "calls" ADD CONSTRAINT "calls_status_check" CHECK ("calls"."status" in ('proposed', 'ringing', 'active', 'ended', 'failed', 'declined', 'missed', 'expired'));--> statement-breakpoint
ALTER TABLE "calls" ADD CONSTRAINT "calls_end_reason_check" CHECK ("calls"."end_reason" in ('gemie_hangup', 'conversation_ended', 'user_hangup', 'remote_hangup', 'declined', 'busy', 'missed', 'cancelled', 'expired', 'max_duration', 'idle_timeout', 'credits_exhausted', 'moved_elsewhere', 'server_shutdown', 'error'));