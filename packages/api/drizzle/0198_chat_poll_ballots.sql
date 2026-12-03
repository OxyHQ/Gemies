-- oxy:deploy-phase=pre
ALTER TABLE "messages" ADD COLUMN "poll_ballots" jsonb;
