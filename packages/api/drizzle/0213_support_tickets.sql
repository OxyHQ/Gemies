-- oxy:deploy-phase=pre
-- Customer support (`routes/support.ts`, Step 2 of Gemies-based support): tenant-scoped tickets, their messages and an audit
-- trail. Three new tables and nothing else; the previous image never reads them. Rollback: drop the three tables.
CREATE TABLE "support_audit_logs" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"ticket_id" text,
	"conversation_id" text,
	"user_id" text,
	"action" text NOT NULL,
	"tool_name" text,
	"ai_notice_version" text,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT date_trunc('milliseconds', now()) NOT NULL
);
--> statement-breakpoint
CREATE TABLE "support_messages" (
	"id" text PRIMARY KEY NOT NULL,
	"ticket_id" text NOT NULL,
	"tenant_id" text NOT NULL,
	"sender_type" text NOT NULL,
	"sender_id" text,
	"sender_name" text,
	"body" text NOT NULL,
	"is_internal_note" boolean DEFAULT false NOT NULL,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT date_trunc('milliseconds', now()) NOT NULL,
	CONSTRAINT "support_messages_sender_type_check" CHECK ("support_messages"."sender_type" in ('customer', 'ai', 'staff', 'system'))
);
--> statement-breakpoint
CREATE TABLE "support_tickets" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"conversation_id" text,
	"session_id" text,
	"user_id" text,
	"requester_email" text,
	"requester_name" text,
	"channel" text DEFAULT 'widget' NOT NULL,
	"category" text DEFAULT 'general' NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"subject" text NOT NULL,
	"reason" text,
	"ai_notice_version" text,
	"locale" text,
	"client_context" text,
	"assignee_id" text,
	"external_email_message_id" text,
	"created_at" timestamp with time zone DEFAULT date_trunc('milliseconds', now()) NOT NULL,
	"updated_at" timestamp with time zone DEFAULT date_trunc('milliseconds', now()) NOT NULL,
	"resolved_at" timestamp with time zone,
	CONSTRAINT "support_tickets_channel_check" CHECK ("support_tickets"."channel" in ('widget', 'email')),
	CONSTRAINT "support_tickets_category_check" CHECK ("support_tickets"."category" in ('general', 'billing', 'refund', 'account_deletion', 'security', 'other')),
	CONSTRAINT "support_tickets_status_check" CHECK ("support_tickets"."status" in ('open', 'pending', 'resolved', 'closed'))
);
--> statement-breakpoint
ALTER TABLE "support_audit_logs" ADD CONSTRAINT "support_audit_logs_ticket_id_support_tickets_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "public"."support_tickets"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "support_messages" ADD CONSTRAINT "support_messages_ticket_id_support_tickets_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "public"."support_tickets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "support_audit_logs_tenant_idx" ON "support_audit_logs" USING btree ("tenant_id","created_at");--> statement-breakpoint
CREATE INDEX "support_audit_logs_ticket_idx" ON "support_audit_logs" USING btree ("ticket_id");--> statement-breakpoint
CREATE INDEX "support_audit_logs_conversation_idx" ON "support_audit_logs" USING btree ("tenant_id","conversation_id");--> statement-breakpoint
CREATE INDEX "support_messages_ticket_idx" ON "support_messages" USING btree ("ticket_id","created_at");--> statement-breakpoint
CREATE INDEX "support_tickets_inbox_idx" ON "support_tickets" USING btree ("tenant_id","status","created_at");--> statement-breakpoint
CREATE INDEX "support_tickets_user_idx" ON "support_tickets" USING btree ("tenant_id","user_id");--> statement-breakpoint
CREATE INDEX "support_tickets_conversation_idx" ON "support_tickets" USING btree ("tenant_id","conversation_id");--> statement-breakpoint
CREATE UNIQUE INDEX "support_tickets_email_message_uidx" ON "support_tickets" USING btree ("tenant_id","external_email_message_id") WHERE "support_tickets"."external_email_message_id" is not null;