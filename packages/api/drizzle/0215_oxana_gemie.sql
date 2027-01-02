-- oxy:deploy-phase=pre
--
-- Oxana, Oxy's support gemie. An ordinary `agents` row, seeded the way Alia's was (0135) and for the same
-- reason: a gemie's identity is an Oxy `bot` account, and Oxy mints an official bot with its own registry
-- (`officialBots`, `seed-official-bots.yml`), which this migration cannot do. Until that account exists the
-- row holds a value Oxy resolves to nobody (`pending-oxy-account:oxana`); the seed that runs after every
-- rollout (`lib/support/seed.ts`) writes her account id and publishes her once Oxy answers her handle. Nothing
-- sends the placeholder to Oxy as authority: `owner_oxy_account_id` stays null until then.
--
-- Matched by her fixed id (`OXANA_GEMIE_ID` in `lib/support/tenants.ts`), never by name or handle, and inserted
-- only if absent, so running this twice changes nothing. One capability grant, `support:oxy`, which only a
-- migration can give (`domain/capability-grants.ts`): it is what gives her the tenant's support tools (the
-- knowledge search and the human handoff), and what puts every turn with her through the guarded entry
-- (ADR 0054). She has no `computer`, no connectors, no mailbox and takes no tasks. Public (anybody may talk to
-- her) but not listed until her account exists.
--
-- PRE: the image being replaced never reads this row; the image being rolled out does not need it to start.
-- Rollback: `delete from "agents" where "id" = '01a2d51f-01f7-759f-9ca5-06c6d1582b0d';`
INSERT INTO "agents" (
  "id",
  "oxy_account_id",
  "owner_oxy_account_id",
  "character",
  "tagline",
  "description",
  "author_oxy_user_id",
  "category",
  "capability_grants",
  "is_published",
  "access",
  "status",
  "memory_store",
  "reach",
  "mailbox",
  "task_authority"
) VALUES (
  '01a2d51f-01f7-759f-9ca5-06c6d1582b0d',
  'pending-oxy-account:oxana',
  NULL,
  -- What `avatarCharacterFor` gives her id (`@oxy.so/contracts`), the way every new gemie's look is picked;
  -- her colour is her Oxy account's, which Oxy sets when it mints it.
  '{"shape":"capsule","eyes":"oval","eyewear":"none","accessory":"none"}'::jsonb,
  'Oxy''s support assistant.',
  'Oxana answers questions about Oxy and its products from what Oxy publishes, and brings in a person from the team when she cannot help.',
  'pending-oxy-account:oxana',
  'support',
  ARRAY['support:oxy']::text[],
  false,
  'public',
  'active',
  'gemie',
  'grants',
  false,
  'session'
) ON CONFLICT ("id") DO NOTHING;
