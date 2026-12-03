-- oxy:deploy-phase=pre
CREATE TABLE "credit_pack_orders" (
	"id" text PRIMARY KEY NOT NULL,
	"oxy_user_id" text NOT NULL,
	"request_id" text NOT NULL,
	"pack_id" text NOT NULL,
	"pack_version" integer NOT NULL,
	"credits" integer NOT NULL,
	"amount_minor_units" bigint NOT NULL,
	"currency" text DEFAULT 'eur' NOT NULL,
	"country" text NOT NULL,
	"consent_text_version" text NOT NULL,
	"consented_at" timestamp with time zone NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"closed_reason" text,
	"fulfilled_at" timestamp with time zone,
	"next_check_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT date_trunc('milliseconds', now()) NOT NULL,
	"updated_at" timestamp with time zone DEFAULT date_trunc('milliseconds', now()) NOT NULL,
	CONSTRAINT "credit_pack_orders_status_check" CHECK ("credit_pack_orders"."status" in ('pending', 'fulfilled', 'closed')),
	CONSTRAINT "credit_pack_orders_closed_reason_check" CHECK ("credit_pack_orders"."closed_reason" in ('unpaid', 'country_unavailable', 'country_manual_refund', 'abandoned')),
	CONSTRAINT "credit_pack_orders_amount_check" CHECK ("credit_pack_orders"."credits" > 0 and "credit_pack_orders"."amount_minor_units" > 0),
	CONSTRAINT "credit_pack_orders_state_check" CHECK (("credit_pack_orders"."status" = 'fulfilled') = ("credit_pack_orders"."fulfilled_at" is not null) and ("credit_pack_orders"."status" = 'closed') = ("credit_pack_orders"."closed_reason" is not null))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "credit_pack_orders_user_request_key" ON "credit_pack_orders" USING btree ("oxy_user_id","request_id");--> statement-breakpoint
CREATE INDEX "credit_pack_orders_user_created_idx" ON "credit_pack_orders" USING btree ("oxy_user_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "credit_pack_orders_pending_idx" ON "credit_pack_orders" USING btree ("next_check_at") WHERE "credit_pack_orders"."status" = 'pending';--> statement-breakpoint
-- The credit packs are sold in euros, tax included. The seed never overwrites an
-- existing row, so the rows it wrote in US dollars are converted here.
UPDATE "credit_packages"
SET "currency" = 'eur',
  "price" = CASE "package_id"
    WHEN 'credits_1000' THEN 499
    WHEN 'credits_5000' THEN 1999
    WHEN 'credits_10000' THEN 3499
    WHEN 'credits_50000' THEN 14999
  END
WHERE "package_id" IN ('credits_1000', 'credits_5000', 'credits_10000', 'credits_50000')
  AND "currency" = 'usd';
