/**
 * Read-only: which conversations lost their history to the Bloom client's one-message turns (2026-12-17).
 *
 * The Bloom app sent a turn with only the person's new message, so `storeConversation` missed its append fast
 * path and rewrote the stored thread with that one turn (and agent outreach) — every earlier message deleted
 * (Gemies #397 fixes the client, the append-only server change follows). This counts the damage and changes
 * nothing: one read-only transaction, aggregate counts and conversation ids only, never a message's content.
 *
 * Signals, per conversation:
 *  - `turns`: the turns `chat_analytics` recorded (one row per turn, never rewritten) against the person's
 *    messages stored now (`storedUser`). Fewer stored than recorded is lost history (regenerating can add
 *    rows too, so this is an upper bound).
 *  - `orphanReactions`: reaction states whose message no longer exists, which only a rewrite leaves.
 *  - `rewrittenAfterCreation`: the earliest stored message is newer than `--since` while the conversation is
 *    older, the shape a rewrite leaves (it keeps `created_at` only for messages the client echoed).
 * A conversation is listed when the first or second signal holds, or the third with a turn since `--since`.
 *
 *   bun packages/api/dist/scripts/history-wipe-report.js --since=2026-12-01
 *
 * Prints one line, `GEMIES_HISTORY_WIPE_REPORT {json}`. Needs `DATABASE_URL`.
 */

import { pathToFileURL } from 'node:url';
import { sql } from 'drizzle-orm';
import { closePostgres, connectPostgres, getDb, type ApiDatabase } from '../db/index.js';

const arg = (name: string): string | undefined =>
  process.argv.find((entry) => entry.startsWith(`--${name}=`))?.slice(name.length + 3);

interface Row extends Record<string, unknown> {
  oxy_user_id: string;
  conversation_id: string;
  turns: number;
  turns_since: number;
  stored_user: number;
  stored_total: number;
  orphan_reactions: number;
  conversation_created: string;
  first_stored: string | null;
}

/** At most this many conversations are named; the counts cover them all. */
const LISTED = 500;

/** The report, read in one read-only transaction. */
export async function historyWipeReport(db: ApiDatabase, since: Date) {
  const rows = await db.transaction(async (tx) => {
    await tx.execute(sql`set transaction read only`);
    const result = await tx.execute<Row>(sql`
        with turns as (
          select oxy_user_id, conversation_id,
                 count(*)::int as turns,
                 count(*) filter (where created_at >= ${since.toISOString()}::timestamptz)::int as turns_since
          from chat_analytics
          where conversation_id is not null
          group by 1, 2
        ),
        stored as (
          select oxy_user_id, conversation_id,
                 count(*) filter (where role = 'user')::int as stored_user,
                 count(*)::int as stored_total,
                 min(created_at) as first_stored
          from messages
          group by 1, 2
        ),
        orphans as (
          select r.oxy_user_id, r.conversation_id, count(*)::int as orphan_reactions
          from message_reaction_states r
          where not exists (
            select 1 from messages m
            where m.oxy_user_id = r.oxy_user_id
              and m.conversation_id = r.conversation_id
              and m.client_message_id = r.message_id
          )
          group by 1, 2
        )
        select c.oxy_user_id, c.conversation_id,
               coalesce(t.turns, 0) as turns,
               coalesce(t.turns_since, 0) as turns_since,
               coalesce(s.stored_user, 0) as stored_user,
               coalesce(s.stored_total, 0) as stored_total,
               coalesce(o.orphan_reactions, 0) as orphan_reactions,
               c.created_at as conversation_created,
               s.first_stored
        from conversations c
        left join turns t on t.oxy_user_id = c.oxy_user_id and t.conversation_id = c.conversation_id
        left join stored s on s.oxy_user_id = c.oxy_user_id and s.conversation_id = c.conversation_id
        left join orphans o on o.oxy_user_id = c.oxy_user_id and o.conversation_id = c.conversation_id
        where coalesce(t.turns_since, 0) > 0 or coalesce(o.orphan_reactions, 0) > 0
      `);
    return [...result] as Row[];
  });

  const affected = rows
    .map((row) => {
      const rewrittenAfterCreation =
        row.first_stored !== null &&
        new Date(row.first_stored) >= since &&
        new Date(row.conversation_created) < since;
      const missing = Math.max(0, row.turns - row.stored_user);
      return { row, missing, rewrittenAfterCreation };
    })
    .filter(
      ({ row, missing, rewrittenAfterCreation }) =>
        missing > 0 || row.orphan_reactions > 0 || (rewrittenAfterCreation && row.turns_since > 0),
    )
    .sort((a, b) => b.missing - a.missing);

  const report = {
    schemaVersion: 1,
    since: since.toISOString(),
    conversationsWithTurnsSince: rows.filter((row) => row.turns_since > 0).length,
    affectedConversations: affected.length,
    affectedPeople: new Set(affected.map(({ row }) => row.oxy_user_id)).size,
    missingTurnsUpperBound: affected.reduce((sum, { missing }) => sum + missing, 0),
    orphanReactions: affected.reduce((sum, { row }) => sum + row.orphan_reactions, 0),
    rewrittenAfterCreation: affected.filter(({ rewrittenAfterCreation }) => rewrittenAfterCreation)
      .length,
    conversations: affected.slice(0, LISTED).map(({ row, missing, rewrittenAfterCreation }) => ({
      oxyUserId: row.oxy_user_id,
      conversationId: row.conversation_id,
      turns: row.turns,
      turnsSince: row.turns_since,
      storedUser: row.stored_user,
      storedTotal: row.stored_total,
      missing,
      orphanReactions: row.orphan_reactions,
      rewrittenAfterCreation,
    })),
  };
  return report;
}

async function main(): Promise<void> {
  if (!connectPostgres(process.env.DATABASE_URL)) throw new Error('DATABASE_URL is not set');
  const since = new Date(arg('since') ?? '2026-12-01T00:00:00Z');
  if (Number.isNaN(since.getTime())) throw new Error('--since is not a date');
  try {
    const report = await historyWipeReport(getDb(), since);
    console.log(`GEMIES_HISTORY_WIPE_REPORT ${JSON.stringify(report)}`);
  } finally {
    await closePostgres();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
