-- oxy:deploy-phase=pre
CREATE TABLE "gemie_call_numbers" (
	"agent_id" text PRIMARY KEY NOT NULL,
	"phone_number" text NOT NULL,
	"provider_sid" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT date_trunc('milliseconds', now()) NOT NULL,
	"updated_at" timestamp with time zone DEFAULT date_trunc('milliseconds', now()) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "gemie_call_numbers_phone_number_key" ON "gemie_call_numbers" USING btree ("phone_number");