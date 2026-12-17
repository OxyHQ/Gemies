-- oxy:deploy-phase=pre
--
-- ADR 0034 §2, phase 2: Alia's gemie has its Oxy account. Oxy minted `@alia` (a `bot` under Gemies' owner
-- account, `alia-production-chat`) from its registry's `officialBots` with `seed-official-bots.yml` (oxy#2738,
-- run 50006305223). Her row named `pending-oxy-account:alia`, a value Oxy resolves to nobody; it now names that
-- account, so her name, handle (`@alia`), colour and look come from Oxy like every gemie's, `/@alia` resolves
-- through `oxyAccountOfHandle`, and nothing in Gemies knows her handle. `author_oxy_user_id` held the same
-- placeholder and takes the same account (she is nobody's creation but her own row's).
--
-- As 0135 promised, the same migration lists her: `is_published`, a catalogue card and search hit with her
-- name, handle and colour, which the pending account could not give.
--
-- Her Oxy actor does not change: `reach = 'person'` still speaks the coordinator lane (`lib/gemie-oxy-actor.ts`).
-- What the account adds is identity, and `account:act_as` over it for the owning organization's owners and
-- admins (Oxy ADR 0056), who may now edit her row through the API; nobody else.
--
-- Matched by id AND by the placeholder: replayed, or run after someone repointed her by hand, it changes
-- nothing. PRE: the previous image reads the account like any gemie's.
--
-- Rollback: `update "agents" set "oxy_account_id" = 'pending-oxy-account:alia', "author_oxy_user_id" =
-- 'pending-oxy-account:alia', "is_published" = false where "id" = '01a1cf00-cecf-7a24-868b-42b452105a6f';`
-- then archive or rename `@alia` in Oxy (its seed never deletes).
UPDATE "agents"
SET
  "oxy_account_id" = '01a2830b-160e-7d1c-9de6-c174b8667183',
  "author_oxy_user_id" = '01a2830b-160e-7d1c-9de6-c174b8667183',
  "is_published" = true,
  "updated_at" = now()
WHERE "id" = '01a1cf00-cecf-7a24-868b-42b452105a6f'
  AND "oxy_account_id" = 'pending-oxy-account:alia';
