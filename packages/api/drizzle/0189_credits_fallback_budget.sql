-- oxy:deploy-phase=pre
-- The expanded checks accept every value the former checks did, plus 'platform_fallback'.
CREATE TABLE "credit_fallback_usage" (
	"scope" text NOT NULL,
	"subject" text NOT NULL,
	"day" date NOT NULL,
	"credits_used" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "credit_fallback_usage_scope_subject_day_pk" PRIMARY KEY("scope","subject","day"),
	CONSTRAINT "credit_fallback_usage_scope_check" CHECK ("credit_fallback_usage"."scope" in ('account', 'device')),
	CONSTRAINT "credit_fallback_usage_used_check" CHECK ("credit_fallback_usage"."credits_used" >= 0)
);
--> statement-breakpoint
ALTER TABLE "credit_operations" DROP CONSTRAINT "credit_operations_funding_check";--> statement-breakpoint
ALTER TABLE "credit_operations" DROP CONSTRAINT "credit_operations_grant_kind_check";--> statement-breakpoint
ALTER TABLE "credit_operations" ADD CONSTRAINT "credit_operations_funding_check" CHECK ("credit_operations"."grant_kind" IN ('free_allowance', 'paid_balance', 'product_allowance', 'shared_product_allowance', 'platform_fallback') AND "credit_operations"."initial_free_credits" >= 0 AND "credit_operations"."initial_paid_credits" >= 0) NOT VALID;--> statement-breakpoint
ALTER TABLE "credit_operations" ADD CONSTRAINT "credit_operations_grant_kind_check" CHECK ("credit_operations"."grant_kind" in ('free_allowance', 'paid_balance', 'product_allowance', 'shared_product_allowance', 'platform_fallback')) NOT VALID;