-- oxy:deploy-phase=pre
-- Customer support Step 3 (the staff inbox and the email lane). Additive: new columns with defaults the previous
-- image never writes or reads, one new table (`support_decisions`), and `effect_outbox_kind_check` widened by one kind
-- (`support.email.send`). Existing tickets keep `awaiting_staff = true` (every one of them was opened to ask for a
-- person) and take their creation time as their last message. Rollback: drop the new columns and table and restore
-- the two-kind CHECK once no `support.email.send` row remains.
CREATE TABLE "support_decisions" (
	"id" text PRIMARY KEY NOT NULL,
	"ticket_id" text NOT NULL,
	"tenant_id" text NOT NULL,
	"kind" text NOT NULL,
	"outcome" text NOT NULL,
	"note" text NOT NULL,
	"amount_minor" bigint,
	"currency" text,
	"reviewer_id" text NOT NULL,
	"reviewer_name" text,
	"decided_at" timestamp with time zone DEFAULT date_trunc('milliseconds', now()) NOT NULL,
	CONSTRAINT "support_decisions_kind_check" CHECK ("support_decisions"."kind" in ('refund', 'account_deletion')),
	CONSTRAINT "support_decisions_outcome_check" CHECK ("support_decisions"."outcome" in ('approved', 'denied'))
);
--> statement-breakpoint
ALTER TABLE "effect_outbox" DROP CONSTRAINT "effect_outbox_kind_check";--> statement-breakpoint
ALTER TABLE "support_messages" ADD COLUMN "via" text DEFAULT 'widget' NOT NULL;--> statement-breakpoint
ALTER TABLE "support_messages" ADD COLUMN "email_message_id" text;--> statement-breakpoint
ALTER TABLE "support_messages" ADD COLUMN "email_delivery" text DEFAULT 'none' NOT NULL;--> statement-breakpoint
ALTER TABLE "support_messages" ADD COLUMN "client_request_id" text;--> statement-breakpoint
ALTER TABLE "support_tickets" ADD COLUMN "assignee_name" text;--> statement-breakpoint
ALTER TABLE "support_tickets" ADD COLUMN "customer_token_hash" text;--> statement-breakpoint
ALTER TABLE "support_tickets" ADD COLUMN "last_message_at" timestamp with time zone DEFAULT date_trunc('milliseconds', now()) NOT NULL;--> statement-breakpoint
ALTER TABLE "support_tickets" ADD COLUMN "awaiting_staff" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "support_decisions" ADD CONSTRAINT "support_decisions_ticket_id_support_tickets_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "public"."support_tickets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "support_decisions_ticket_idx" ON "support_decisions" USING btree ("ticket_id","decided_at");--> statement-breakpoint
CREATE UNIQUE INDEX "support_messages_email_message_uidx" ON "support_messages" USING btree ("tenant_id","email_message_id") WHERE "support_messages"."email_message_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "support_messages_client_request_uidx" ON "support_messages" USING btree ("ticket_id","client_request_id") WHERE "support_messages"."client_request_id" is not null;--> statement-breakpoint
CREATE INDEX "support_tickets_activity_idx" ON "support_tickets" USING btree ("tenant_id","status","last_message_at");--> statement-breakpoint
ALTER TABLE "effect_outbox" ADD CONSTRAINT "effect_outbox_kind_check" CHECK ("effect_outbox"."kind" in ('credit.settle', 'notification.send', 'support.email.send'));--> statement-breakpoint
ALTER TABLE "support_messages" ADD CONSTRAINT "support_messages_via_check" CHECK ("support_messages"."via" in ('widget', 'email', 'staff'));--> statement-breakpoint
ALTER TABLE "support_messages" ADD CONSTRAINT "support_messages_email_delivery_check" CHECK ("support_messages"."email_delivery" in ('none', 'pending', 'sent', 'failed'));--> statement-breakpoint
UPDATE "support_tickets" SET "last_message_at" = "created_at";
