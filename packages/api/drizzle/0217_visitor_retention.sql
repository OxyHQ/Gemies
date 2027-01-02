-- oxy:deploy-phase=pre
--
-- A support visitor's conversation is deleted 24 hours after its last message (ADR 0054). `purge_at` is
-- that date, and the expiry sweep reads it (`db/expiryTargets.ts`). `messages` has its own because no
-- foreign key deletes a message with its conversation (`db/schema/chat.ts`).
--
-- The CHECK lets a visitor's row, and only a visitor's, have a date: the sweep can never reach an
-- account's conversation.
--
-- PRE: the new image writes the column. The image being replaced has no visitors and never names it.
-- Rollback: drop the two constraints and the two columns.
--
-- ## LOCKS
--
-- Both tables are hot. A nullable column with no default and a NOT VALID check change only the
-- catalogue: neither scans. 0218 builds the indexes and validates.
ALTER TABLE "conversations" ADD COLUMN "purge_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "purge_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_purge_check" CHECK (("conversations"."purge_at" is not null) = ("conversations"."oxy_user_id" like 'support-visitor:%')) NOT VALID;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_purge_check" CHECK (("messages"."purge_at" is not null) = ("messages"."oxy_user_id" like 'support-visitor:%')) NOT VALID;
