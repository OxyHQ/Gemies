-- oxy:deploy-phase=pre
CREATE TABLE "call_consents" (
	"id" text PRIMARY KEY NOT NULL,
	"destination_number" text NOT NULL,
	"agent_id" text NOT NULL,
	"owner_oxy_user_id" text NOT NULL,
	"source" text NOT NULL,
	"granted_at" timestamp with time zone NOT NULL,
	"evidence" jsonb NOT NULL,
	"revoked_at" timestamp with time zone,
	"revoked_reason" text,
	"created_at" timestamp with time zone DEFAULT date_trunc('milliseconds', now()) NOT NULL,
	CONSTRAINT "call_consents_source_check" CHECK ("call_consents"."source" in ('inbound_call', 'app_confirm'))
);
--> statement-breakpoint
ALTER TABLE "phone_challenges" DROP CONSTRAINT "phone_challenges_purpose_check";--> statement-breakpoint
ALTER TABLE "call_countries" ADD COLUMN "requires_outbound_consent" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "call_consents_active_key" ON "call_consents" USING btree ("destination_number","agent_id") WHERE "call_consents"."revoked_at" is null;--> statement-breakpoint
CREATE INDEX "call_consents_number_idx" ON "call_consents" USING btree ("destination_number");--> statement-breakpoint
CREATE INDEX "call_consents_owner_idx" ON "call_consents" USING btree ("owner_oxy_user_id","created_at");--> statement-breakpoint
ALTER TABLE "phone_challenges" ADD CONSTRAINT "phone_challenges_purpose_check" CHECK ("phone_challenges"."purpose" in ('trusted_number', 'caller_check', 'consent'));
--> statement-breakpoint
-- The United States treats an AI voice as an artificial voice (TCPA, FCC 2024): a call needs the
-- number's own opt-in. Spain and Mexico do not require it here. Nothing is switched on: pstn_enabled
-- is not touched.
UPDATE "call_countries" SET "requires_outbound_consent" = true, "notes" = "notes" || ' Outbound calls need the number''s own opt-in (TCPA).' WHERE "country" = 'US';
