-- oxy:deploy-phase=pre
-- Who delivers a push token: `expo` (every row so far) or `fcm` (the Bloom app on Android). Additive:
-- the previous image never reads the column and its inserts take the default.
ALTER TABLE "push_tokens" ADD COLUMN "service" text DEFAULT 'expo' NOT NULL;--> statement-breakpoint
ALTER TABLE "push_tokens" ADD CONSTRAINT "push_tokens_service_check" CHECK ("push_tokens"."service" in ('expo', 'fcm'));
