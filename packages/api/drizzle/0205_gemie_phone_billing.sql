-- oxy:deploy-phase=pre
CREATE TABLE "call_fx_rates" (
	"base" text NOT NULL,
	"quote" text NOT NULL,
	"rate" double precision NOT NULL,
	"notes" text,
	"updated_at" timestamp with time zone DEFAULT date_trunc('milliseconds', now()) NOT NULL,
	CONSTRAINT "call_fx_rates_base_quote_pk" PRIMARY KEY("base","quote")
);
--> statement-breakpoint
CREATE TABLE "call_rates" (
	"id" text PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"provider" text NOT NULL,
	"carrier" text,
	"country" text NOT NULL,
	"destination_type" text,
	"retail_eur_micros" bigint NOT NULL,
	"cost_platform_usd_micros" integer DEFAULT 0 NOT NULL,
	"cost_voice_model_usd_micros" integer DEFAULT 0 NOT NULL,
	"cost_carrier_usd_micros" integer DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'proposal' NOT NULL,
	"effective_from" timestamp with time zone NOT NULL,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT date_trunc('milliseconds', now()) NOT NULL,
	CONSTRAINT "call_rates_kind_check" CHECK ("call_rates"."kind" in ('usage', 'line_fee')),
	CONSTRAINT "call_rates_status_check" CHECK ("call_rates"."status" in ('proposal', 'active')),
	CONSTRAINT "call_rates_destination_check" CHECK (("call_rates"."kind" = 'line_fee' and "call_rates"."destination_type" is null) or ("call_rates"."kind" = 'usage' and "call_rates"."destination_type" in ('landline', 'mobile', 'inbound'))),
	CONSTRAINT "call_rates_positive_check" CHECK ("call_rates"."retail_eur_micros" > 0)
);
--> statement-breakpoint
CREATE TABLE "call_settings" (
	"key" text PRIMARY KEY NOT NULL,
	"value" jsonb NOT NULL,
	"notes" text,
	"updated_at" timestamp with time zone DEFAULT date_trunc('milliseconds', now()) NOT NULL
);
--> statement-breakpoint
CREATE TABLE "call_vat_rates" (
	"country" text PRIMARY KEY NOT NULL,
	"rate" double precision NOT NULL,
	"notes" text,
	"updated_at" timestamp with time zone DEFAULT date_trunc('milliseconds', now()) NOT NULL
);
--> statement-breakpoint
CREATE TABLE "emergency_numbers" (
	"country" text NOT NULL,
	"digits" text NOT NULL,
	"notes" text,
	CONSTRAINT "emergency_numbers_country_digits_pk" PRIMARY KEY("country","digits")
);
--> statement-breakpoint
CREATE TABLE "gemie_phone_accounts" (
	"agent_id" text PRIMARY KEY NOT NULL,
	"owner_oxy_user_id" text NOT NULL,
	"spend_cap_credits" integer,
	"created_at" timestamp with time zone DEFAULT date_trunc('milliseconds', now()) NOT NULL,
	"updated_at" timestamp with time zone DEFAULT date_trunc('milliseconds', now()) NOT NULL
);
--> statement-breakpoint
CREATE TABLE "gemie_phone_hold_lots" (
	"hold_id" text NOT NULL,
	"lot_id" text NOT NULL,
	"credits" integer NOT NULL,
	CONSTRAINT "gemie_phone_hold_lots_hold_id_lot_id_pk" PRIMARY KEY("hold_id","lot_id"),
	CONSTRAINT "gemie_phone_hold_lots_credits_check" CHECK ("gemie_phone_hold_lots"."credits" >= 0)
);
--> statement-breakpoint
CREATE TABLE "gemie_phone_holds" (
	"id" text PRIMARY KEY NOT NULL,
	"agent_id" text NOT NULL,
	"call_id" text NOT NULL,
	"status" text NOT NULL,
	"allowance_seconds" integer DEFAULT 0 NOT NULL,
	"period_start" timestamp with time zone NOT NULL,
	"credits_held" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT date_trunc('milliseconds', now()) NOT NULL,
	"settled_at" timestamp with time zone,
	CONSTRAINT "gemie_phone_holds_status_check" CHECK ("gemie_phone_holds"."status" in ('held', 'settled', 'released'))
);
--> statement-breakpoint
CREATE TABLE "gemie_phone_ledger" (
	"id" text PRIMARY KEY NOT NULL,
	"agent_id" text NOT NULL,
	"owner_oxy_user_id" text NOT NULL,
	"kind" text NOT NULL,
	"credits" integer NOT NULL,
	"lot_id" text,
	"call_id" text,
	"seconds" integer,
	"eur_micros" bigint,
	"description" text NOT NULL,
	"dedup_key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT date_trunc('milliseconds', now()) NOT NULL,
	CONSTRAINT "gemie_phone_ledger_kind_check" CHECK ("gemie_phone_ledger"."kind" in ('top_up', 'usage', 'line_fee', 'allowance'))
);
--> statement-breakpoint
CREATE TABLE "gemie_phone_lots" (
	"id" text PRIMARY KEY NOT NULL,
	"agent_id" text NOT NULL,
	"owner_oxy_user_id" text NOT NULL,
	"order_id" text NOT NULL,
	"credits" integer NOT NULL,
	"remaining" integer NOT NULL,
	"micros_per_credit" integer NOT NULL,
	"amount_minor_units" bigint NOT NULL,
	"currency" text DEFAULT 'eur' NOT NULL,
	"rates_snapshot" jsonb NOT NULL,
	"purchased_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT date_trunc('milliseconds', now()) NOT NULL,
	CONSTRAINT "gemie_phone_lots_remaining_check" CHECK ("gemie_phone_lots"."remaining" >= 0 and "gemie_phone_lots"."remaining" <= "gemie_phone_lots"."credits")
);
--> statement-breakpoint
CREATE TABLE "gemie_phone_periods" (
	"agent_id" text NOT NULL,
	"period_start" timestamp with time zone NOT NULL,
	"allowance_seconds_used" integer DEFAULT 0 NOT NULL,
	"credits_spent" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "gemie_phone_periods_agent_id_period_start_pk" PRIMARY KEY("agent_id","period_start"),
	CONSTRAINT "gemie_phone_periods_check" CHECK ("gemie_phone_periods"."allowance_seconds_used" >= 0 and "gemie_phone_periods"."credits_spent" >= 0)
);
--> statement-breakpoint
ALTER TABLE "gemie_call_numbers" ADD COLUMN "line_status" text DEFAULT 'active' NOT NULL;--> statement-breakpoint
ALTER TABLE "gemie_call_numbers" ADD COLUMN "line_paid_through" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "credit_pack_orders" ADD COLUMN "target_agent_id" text;--> statement-breakpoint
CREATE UNIQUE INDEX "call_rates_version_key" ON "call_rates" USING btree ("kind","provider","country",coalesce("destination_type", ''),"effective_from");--> statement-breakpoint
CREATE INDEX "call_rates_lookup_idx" ON "call_rates" USING btree ("kind","provider","country","destination_type","effective_from");--> statement-breakpoint
CREATE UNIQUE INDEX "gemie_phone_holds_call_key" ON "gemie_phone_holds" USING btree ("call_id");--> statement-breakpoint
CREATE INDEX "gemie_phone_holds_open_idx" ON "gemie_phone_holds" USING btree ("created_at") WHERE "gemie_phone_holds"."status" = 'held';--> statement-breakpoint
CREATE UNIQUE INDEX "gemie_phone_ledger_dedup_key" ON "gemie_phone_ledger" USING btree ("dedup_key");--> statement-breakpoint
CREATE INDEX "gemie_phone_ledger_agent_idx" ON "gemie_phone_ledger" USING btree ("agent_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "gemie_phone_lots_order_key" ON "gemie_phone_lots" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "gemie_phone_lots_agent_idx" ON "gemie_phone_lots" USING btree ("agent_id","purchased_at");--> statement-breakpoint
ALTER TABLE "gemie_call_numbers" ADD CONSTRAINT "gemie_call_numbers_line_status_check" CHECK ("gemie_call_numbers"."line_status" in ('active', 'fee_failed', 'cancelled'));
--> statement-breakpoint
-- Seeds. Every value below is a PLACEHOLDER marked as such: Nate sets the real prices, the real
-- costs and the countries that are switched on. Nothing here switches anything on.
INSERT INTO "call_settings" ("key", "value", "notes") VALUES
	('min_margin', '1.0', 'Net retail (VAT removed) must be at least cost x (1 + min_margin). 1.0 = twice the cost. CEO 2026-12-05; Nate may raise it.')
ON CONFLICT ("key") DO NOTHING;--> statement-breakpoint
INSERT INTO "call_fx_rates" ("base", "quote", "rate", "notes") VALUES
	('USD', 'EUR', 0.95, 'PLACEHOLDER - update by hand from the bank rate; no live rate is read. Higher is the cautious side for the margin guard.')
ON CONFLICT ("base", "quote") DO NOTHING;--> statement-breakpoint
INSERT INTO "call_vat_rates" ("country", "rate", "notes") VALUES
	('ES', 0.21, 'Spanish standard VAT.'),
	('US', 0, 'No VAT. Sales tax, if any, is the checkout''s.'),
	('MX', 0, 'No VAT counted here: Oxy has no Mexican registration. Revisit if one is made.')
ON CONFLICT ("country") DO NOTHING;--> statement-breakpoint
INSERT INTO "call_countries" ("country", "pstn_enabled", "notes") VALUES
	('US', false, 'First rollout candidate. Switch on with: UPDATE call_countries SET pstn_enabled = true WHERE country = ''US''.'),
	('ES', false, 'Stays off until Oxy has a Spanish address and a CIF.'),
	('MX', false, 'Off until decided.')
ON CONFLICT ("country") DO NOTHING;--> statement-breakpoint
INSERT INTO "call_rates" ("id", "kind", "provider", "carrier", "country", "destination_type", "retail_eur_micros", "cost_platform_usd_micros", "cost_voice_model_usd_micros", "cost_carrier_usd_micros", "status", "effective_from", "notes") VALUES
	(gen_random_uuid()::text, 'usage', 'livekit', 'telnyx', 'US', 'landline', 250000, 4000, 80000, 12000, 'proposal', '2026-12-05T00:00:00Z', 'PROPOSAL pending Nate''s final price. EUR 0.25/min VAT-included. Costs are placeholders to confirm: voice model USD 0.08/min as given; LiveKit SIP and carrier (Telnyx) per the price lists.'),
	(gen_random_uuid()::text, 'usage', 'livekit', 'telnyx', 'US', 'mobile', 250000, 4000, 80000, 12000, 'proposal', '2026-12-05T00:00:00Z', 'PROPOSAL pending Nate''s final price. EUR 0.25/min VAT-included. Costs are placeholders to confirm: voice model USD 0.08/min as given; LiveKit SIP and carrier (Telnyx) per the price lists.'),
	(gen_random_uuid()::text, 'usage', 'livekit', 'telnyx', 'US', 'inbound', 250000, 4000, 80000, 5000, 'proposal', '2026-12-05T00:00:00Z', 'PROPOSAL pending Nate''s final price. EUR 0.25/min VAT-included. Costs are placeholders to confirm: voice model USD 0.08/min as given; LiveKit SIP and carrier (Telnyx) per the price lists.'),
	(gen_random_uuid()::text, 'usage', 'livekit', 'telnyx', 'ES', 'landline', 250000, 4000, 80000, 20000, 'proposal', '2026-12-05T00:00:00Z', 'PROPOSAL pending Nate''s final price. EUR 0.25/min VAT-included. Costs are placeholders to confirm: voice model USD 0.08/min as given; LiveKit SIP and carrier (Telnyx) per the price lists.'),
	(gen_random_uuid()::text, 'usage', 'livekit', 'telnyx', 'ES', 'mobile', 250000, 4000, 80000, 20000, 'proposal', '2026-12-05T00:00:00Z', 'PROPOSAL pending Nate''s final price. EUR 0.25/min VAT-included. Costs are placeholders to confirm: voice model USD 0.08/min as given; LiveKit SIP and carrier (Telnyx) per the price lists.'),
	(gen_random_uuid()::text, 'usage', 'livekit', 'telnyx', 'ES', 'inbound', 250000, 4000, 80000, 5000, 'proposal', '2026-12-05T00:00:00Z', 'PROPOSAL pending Nate''s final price. EUR 0.25/min VAT-included. Costs are placeholders to confirm: voice model USD 0.08/min as given; LiveKit SIP and carrier (Telnyx) per the price lists.'),
	(gen_random_uuid()::text, 'usage', 'livekit', 'telnyx', 'MX', 'landline', 250000, 4000, 80000, 20000, 'proposal', '2026-12-05T00:00:00Z', 'PROPOSAL pending Nate''s final price. EUR 0.25/min VAT-included. Costs are placeholders to confirm: voice model USD 0.08/min as given; LiveKit SIP and carrier (Telnyx) per the price lists.'),
	(gen_random_uuid()::text, 'usage', 'livekit', 'telnyx', 'MX', 'mobile', 250000, 4000, 80000, 20000, 'proposal', '2026-12-05T00:00:00Z', 'PROPOSAL pending Nate''s final price. EUR 0.25/min VAT-included. Costs are placeholders to confirm: voice model USD 0.08/min as given; LiveKit SIP and carrier (Telnyx) per the price lists.'),
	(gen_random_uuid()::text, 'usage', 'livekit', 'telnyx', 'MX', 'inbound', 250000, 4000, 80000, 5000, 'proposal', '2026-12-05T00:00:00Z', 'PROPOSAL pending Nate''s final price. EUR 0.25/min VAT-included. Costs are placeholders to confirm: voice model USD 0.08/min as given; LiveKit SIP and carrier (Telnyx) per the price lists.'),
	(gen_random_uuid()::text, 'line_fee', 'livekit', 'telnyx', 'US', NULL, 3000000, 0, 0, 1000000, 'proposal', '2026-12-05T00:00:00Z', 'PROPOSAL pending Nate''s final price. EUR 3.00/month VAT-included; carrier cost about USD 1/month per number.'),
	(gen_random_uuid()::text, 'line_fee', 'livekit', 'telnyx', 'ES', NULL, 3000000, 0, 0, 1000000, 'proposal', '2026-12-05T00:00:00Z', 'PROPOSAL pending Nate''s final price. EUR 3.00/month VAT-included; carrier cost about USD 1/month per number.'),
	(gen_random_uuid()::text, 'line_fee', 'livekit', 'telnyx', 'MX', NULL, 3000000, 0, 0, 1000000, 'proposal', '2026-12-05T00:00:00Z', 'PROPOSAL pending Nate''s final price. EUR 3.00/month VAT-included; carrier cost about USD 1/month per number.');--> statement-breakpoint
INSERT INTO "emergency_numbers" ("country", "digits", "notes") VALUES
	('*', '112', 'European and GSM emergency'),
	('*', '911', 'North American emergency'),
	('*', '999', 'Emergency'),
	('*', '000', 'Emergency'),
	('*', '110', 'Emergency'),
	('*', '119', 'Emergency'),
	('*', '118', 'Emergency'),
	('ES', '061', 'Health emergency'),
	('ES', '062', 'Guardia Civil'),
	('ES', '080', 'Fire brigade'),
	('ES', '085', 'Fire brigade'),
	('ES', '088', 'Police'),
	('ES', '091', 'Policía Nacional'),
	('ES', '092', 'Local police'),
	('ES', '060', 'Government service line'),
	('ES', '065', 'Armed forces'),
	('ES', '066', 'Short code'),
	('ES', '068', 'Short code'),
	('ES', '081', 'Short code'),
	('US', '933', 'Address verification for emergency services'),
	('US', '988', 'Suicide and crisis lifeline'),
	('MX', '066', 'Emergency (historic)'),
	('MX', '089', 'Anonymous reports'),
	('MX', '911', 'Emergency')
ON CONFLICT ("country", "digits") DO NOTHING;
