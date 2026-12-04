-- oxy:deploy-phase=pre
CREATE TABLE "call_transcript_entries" (
	"call_id" text NOT NULL,
	"id" text NOT NULL,
	"seq" integer NOT NULL,
	"speaker" text NOT NULL,
	"text" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT date_trunc('milliseconds', now()) NOT NULL,
	CONSTRAINT "call_transcript_entries_call_id_id_pk" PRIMARY KEY("call_id","id"),
	CONSTRAINT "call_transcript_entries_speaker_check" CHECK ("call_transcript_entries"."speaker" in ('gemie', 'user', 'third_party'))
);
--> statement-breakpoint
CREATE TABLE "calls" (
	"id" text PRIMARY KEY NOT NULL,
	"agent_id" text NOT NULL,
	"agent_name" text,
	"oxy_user_id" text NOT NULL,
	"channel" text NOT NULL,
	"direction" text NOT NULL,
	"status" text NOT NULL,
	"end_reason" text,
	"to_number" text,
	"from_number" text,
	"purpose" text,
	"conversation_id" text,
	"voice_call_id" text,
	"ring_expires_at" timestamp with time zone,
	"answered_at" timestamp with time zone,
	"ended_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT date_trunc('milliseconds', now()) NOT NULL,
	"updated_at" timestamp with time zone DEFAULT date_trunc('milliseconds', now()) NOT NULL,
	CONSTRAINT "calls_channel_check" CHECK ("calls"."channel" in ('app', 'phone', 'own_number')),
	CONSTRAINT "calls_direction_check" CHECK ("calls"."direction" in ('outbound', 'inbound')),
	CONSTRAINT "calls_status_check" CHECK ("calls"."status" in ('ringing', 'active', 'ended', 'failed', 'declined', 'missed')),
	CONSTRAINT "calls_end_reason_check" CHECK ("calls"."end_reason" in ('gemie_hangup', 'conversation_ended', 'user_hangup', 'declined', 'missed', 'cancelled', 'max_duration', 'idle_timeout', 'credits_exhausted', 'moved_elsewhere', 'server_shutdown', 'error'))
);
--> statement-breakpoint
ALTER TABLE "notifications" DROP CONSTRAINT "notifications_type_check";--> statement-breakpoint
ALTER TABLE "account_events" DROP CONSTRAINT "account_events_type_check";--> statement-breakpoint
ALTER TABLE "call_transcript_entries" ADD CONSTRAINT "call_transcript_entries_call_id_calls_id_fk" FOREIGN KEY ("call_id") REFERENCES "public"."calls"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "calls_one_live_per_user" ON "calls" USING btree ("oxy_user_id") WHERE "calls"."status" in ('ringing', 'active');--> statement-breakpoint
CREATE INDEX "calls_oxy_user_created_at_idx" ON "calls" USING btree ("oxy_user_id","created_at");--> statement-breakpoint
CREATE INDEX "calls_live_idx" ON "calls" USING btree ("status","ring_expires_at") WHERE "calls"."status" in ('ringing', 'active');--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_type_check" CHECK ("notifications"."type" in ('trigger_result', 'proactive_insight', 'daily_briefing', 'price_alert', 'integration_event', 'reminder', 'agent_task_complete', 'chat_response_ready', 'oxy_service', 'gemie_call'));--> statement-breakpoint
ALTER TABLE "account_events" ADD CONSTRAINT "account_events_type_check" CHECK ("account_events"."type" in ('conversation', 'conversation.deleted', 'message.reaction', 'gemies', 'credits', 'notification', 'connections', 'collections', 'call'));