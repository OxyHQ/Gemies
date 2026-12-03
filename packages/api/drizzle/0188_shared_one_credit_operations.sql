-- oxy:deploy-phase=pre
-- Expanded checks accept every value allowed by the former checks.
ALTER TABLE "credit_operations" DROP CONSTRAINT "credit_operations_funding_check";--> statement-breakpoint
ALTER TABLE "credit_operations" DROP CONSTRAINT "credit_operations_grant_kind_check";--> statement-breakpoint
ALTER TABLE "agent_sessions" ADD COLUMN "credit_reservation_shared_product" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "credit_operations" ADD CONSTRAINT "credit_operations_funding_check" CHECK ("credit_operations"."grant_kind" IN ('free_allowance', 'paid_balance', 'product_allowance', 'shared_product_allowance') AND "credit_operations"."initial_free_credits" >= 0 AND "credit_operations"."initial_paid_credits" >= 0) NOT VALID;--> statement-breakpoint
ALTER TABLE "credit_operations" ADD CONSTRAINT "credit_operations_grant_kind_check" CHECK ("credit_operations"."grant_kind" in ('free_allowance', 'paid_balance', 'product_allowance', 'shared_product_allowance')) NOT VALID;