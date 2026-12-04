-- oxy:deploy-phase=pre
--
-- ADR 0053: routing a person's gemies' browser through one of their own computers. Two new tables
-- (the per-computer opt-in, and its audit of on, off and byte counts) and `network`, a new kind of
-- external connection that is not a gemie. Off for everybody: a computer has no row until its owner
-- accepts the consent. The image being replaced reads neither table and never writes the new value.
--
-- ## LOCKS
--
-- The tables are new. The CHECK on `external_agent_links` is dropped and re-added in the same
-- transaction: ADD CONSTRAINT validates the table under ACCESS EXCLUSIVE, a scan of the few
-- thousand rows of a table only pairing and a daemon connecting write.
CREATE TABLE "external_computer_egress" (
	"computer_id" text PRIMARY KEY NOT NULL,
	"owner_oxy_user_id" text NOT NULL,
	"consent_version" text NOT NULL,
	"consent_at" timestamp with time zone NOT NULL,
	"disabled_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "external_egress_events" (
	"id" text PRIMARY KEY NOT NULL,
	"owner_oxy_user_id" text NOT NULL,
	"computer_id" text NOT NULL,
	"kind" text NOT NULL,
	"reason" text,
	"bytes_up" bigint DEFAULT 0 NOT NULL,
	"bytes_down" bigint DEFAULT 0 NOT NULL,
	"connections" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT date_trunc('milliseconds', now()) NOT NULL,
	CONSTRAINT "external_egress_events_kind_check" CHECK ("external_egress_events"."kind" in ('enabled', 'disabled', 'session'))
);
--> statement-breakpoint
ALTER TABLE "external_agent_links" DROP CONSTRAINT "external_agent_links_cli_check";--> statement-breakpoint
CREATE UNIQUE INDEX "external_computer_egress_one_active_key" ON "external_computer_egress" USING btree ("owner_oxy_user_id") WHERE "external_computer_egress"."disabled_at" is null;--> statement-breakpoint
CREATE INDEX "external_egress_events_computer_idx" ON "external_egress_events" USING btree ("computer_id","created_at");--> statement-breakpoint
CREATE INDEX "external_egress_events_created_idx" ON "external_egress_events" USING btree ("created_at");--> statement-breakpoint
ALTER TABLE "external_agent_links" ADD CONSTRAINT "external_agent_links_cli_check" CHECK ("external_agent_links"."cli" in ('claude', 'codex', 'opencode', 'chatgpt', 'network'));