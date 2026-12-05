-- oxy:deploy-phase=pre
ALTER TABLE "calls" ADD COLUMN "provider" text;--> statement-breakpoint
ALTER TABLE "calls" ADD COLUMN "billable_seconds" integer;--> statement-breakpoint
ALTER TABLE "calls" ADD COLUMN "provider_cost_usd" double precision;--> statement-breakpoint
ALTER TABLE "calls" ADD CONSTRAINT "calls_provider_check" CHECK ("calls"."provider" in ('livekit', 'twilio'));--> statement-breakpoint
-- Every phone call so far ran on Twilio.
UPDATE "calls" SET "provider" = 'twilio' WHERE "channel" = 'phone' AND "provider" IS NULL;
