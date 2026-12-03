-- oxy:deploy-phase=pre
ALTER TABLE "messages" ADD COLUMN "reply_to" jsonb;
