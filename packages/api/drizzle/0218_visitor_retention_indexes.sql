-- oxy:deploy-phase=pre
--
-- The sweep's two indexes, and the validation of the checks 0217 added NOT VALID.
--
-- ## LOCKS
--
-- The indexes are partial on `purge_at is not null`, which no row is yet: each build is one scan of its
-- table under SHARE. IF NOT EXISTS, so either can be built CONCURRENTLY out of band first. VALIDATE
-- takes SHARE UPDATE EXCLUSIVE and blocks neither reads nor writes.
CREATE INDEX IF NOT EXISTS "conversations_purge_idx" ON "conversations" USING btree ("purge_at") WHERE "conversations"."purge_at" is not null;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "messages_purge_idx" ON "messages" USING btree ("purge_at") WHERE "messages"."purge_at" is not null;--> statement-breakpoint
ALTER TABLE "conversations" VALIDATE CONSTRAINT "conversations_purge_check";--> statement-breakpoint
ALTER TABLE "messages" VALIDATE CONSTRAINT "messages_purge_check";
