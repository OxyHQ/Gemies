-- oxy:deploy-phase=pre
--
-- ADR 0047: `chatgpt`, a new kind of external connection (the person's own ChatGPT plan answering
-- their own turns, behind GEMIES_CHATGPT_RELAY_ENABLED), and the consent to background use recorded on
-- its link. Three nullable columns and a wider CHECK on `external_agent_links`, a small table no
-- request path holds. The image being replaced neither reads nor writes the columns and never
-- writes the new value.
--
-- ## LOCKS
--
-- ADD COLUMN without a default is a catalogue change. The CHECK is dropped and re-added in the
-- same transaction: ADD CONSTRAINT validates the table under ACCESS EXCLUSIVE, a scan of the few
-- thousand rows of a table only pairing and a daemon connecting write.
ALTER TABLE "external_agent_links" DROP CONSTRAINT "external_agent_links_cli_check";--> statement-breakpoint
ALTER TABLE "external_agent_links" ADD COLUMN "consent_version" text;--> statement-breakpoint
ALTER TABLE "external_agent_links" ADD COLUMN "consent_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "external_agent_links" ADD COLUMN "consent_revoked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "external_agent_links" ADD CONSTRAINT "external_agent_links_cli_check" CHECK ("external_agent_links"."cli" in ('claude', 'codex', 'opencode', 'chatgpt'));
