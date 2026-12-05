-- oxy:deploy-phase=pre
CREATE TABLE "call_countries" (
	"country" text PRIMARY KEY NOT NULL,
	"pstn_enabled" boolean DEFAULT false NOT NULL,
	"provider" text,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT date_trunc('milliseconds', now()) NOT NULL,
	"updated_at" timestamp with time zone DEFAULT date_trunc('milliseconds', now()) NOT NULL,
	CONSTRAINT "call_countries_provider_check" CHECK ("call_countries"."provider" in ('livekit', 'twilio'))
);
--> statement-breakpoint
CREATE TABLE "sip_dispatch_rules" (
	"livekit_dispatch_rule_id" text PRIMARY KEY NOT NULL,
	"room_prefix" text NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT date_trunc('milliseconds', now()) NOT NULL,
	"updated_at" timestamp with time zone DEFAULT date_trunc('milliseconds', now()) NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sip_trunks" (
	"id" text PRIMARY KEY NOT NULL,
	"provider" text DEFAULT 'livekit' NOT NULL,
	"carrier" text NOT NULL,
	"direction" text NOT NULL,
	"livekit_trunk_id" text NOT NULL,
	"countries" text[] DEFAULT '{}'::text[] NOT NULL,
	"destination_types" text[] DEFAULT '{}'::text[] NOT NULL,
	"numbers" text[] DEFAULT '{}'::text[] NOT NULL,
	"priority" integer DEFAULT 100 NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"carrier_usd_per_minute" double precision,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT date_trunc('milliseconds', now()) NOT NULL,
	"updated_at" timestamp with time zone DEFAULT date_trunc('milliseconds', now()) NOT NULL,
	CONSTRAINT "sip_trunks_carrier_check" CHECK ("sip_trunks"."carrier" in ('telnyx', 'plivo', 'vonage', 'twilio', 'other')),
	CONSTRAINT "sip_trunks_direction_check" CHECK ("sip_trunks"."direction" in ('inbound', 'outbound', 'both'))
);
--> statement-breakpoint
DROP INDEX "calls_one_live_per_user";--> statement-breakpoint
ALTER TABLE "gemie_call_numbers" ADD COLUMN "provider" text;--> statement-breakpoint
CREATE UNIQUE INDEX "sip_dispatch_rules_room_prefix_key" ON "sip_dispatch_rules" USING btree ("room_prefix");--> statement-breakpoint
CREATE UNIQUE INDEX "sip_trunks_livekit_trunk_id_key" ON "sip_trunks" USING btree ("livekit_trunk_id");--> statement-breakpoint
CREATE INDEX "sip_trunks_route_idx" ON "sip_trunks" USING btree ("direction","priority") WHERE "sip_trunks"."enabled";--> statement-breakpoint
CREATE INDEX "calls_inbound_live_idx" ON "calls" USING btree ("agent_id","created_at") WHERE "calls"."direction" = 'inbound';--> statement-breakpoint
CREATE UNIQUE INDEX "calls_provider_call_sid_key" ON "calls" USING btree ("provider","provider_call_sid") WHERE "calls"."provider_call_sid" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "calls_one_live_per_user" ON "calls" USING btree ("oxy_user_id") WHERE "calls"."status" in ('ringing', 'active') and "calls"."direction" = 'outbound';--> statement-breakpoint
ALTER TABLE "gemie_call_numbers" ADD CONSTRAINT "gemie_call_numbers_provider_check" CHECK ("gemie_call_numbers"."provider" in ('livekit', 'twilio'));