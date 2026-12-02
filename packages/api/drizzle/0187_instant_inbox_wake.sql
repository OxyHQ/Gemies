-- oxy:deploy-phase=pre
ALTER TABLE "email_outreach_decisions" ADD COLUMN "wake_subscriber" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "email_outreach_decisions" ADD COLUMN "attempts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "email_outreach_decisions" ADD COLUMN "available_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "agent_work_wake_budget_idx" ON "agent_work_items" USING btree ("agent_id","created_at") WHERE "agent_work_items"."kind" = 'heartbeat';
