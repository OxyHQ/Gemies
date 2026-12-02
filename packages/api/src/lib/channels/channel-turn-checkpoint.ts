import { eq } from 'drizzle-orm';
import type { ApiDatabase, Executor } from '../../db/index.js';
import {
  openTurnToolJournal,
  sealInterruptedTurnTools,
  type TurnToolKey,
} from '../../db/chat/turnToolJournalRepository.js';
import {
  withChannelInboundLease,
  type ChannelInboundLease,
} from '../../db/integrations/channelInboundRepository.js';
import { channelInbound } from '../../db/schema/bots.js';
import { refundTrackedReservation, restoreCreditReservation } from '../credits-manager.js';
import { prepareBackgroundCreditReservation } from '../product-credit-access.js';
import type { AgentTurnCheckpoint } from '../tools/agent-turn.js';
import { createTurnToolExecution } from '../tools/turn-tool-journal.js';

type Checkpoint = NonNullable<(typeof channelInbound.$inferSelect)['turnCheckpoint']>;
type Actor = Pick<Checkpoint, 'agentId' | 'payerOxyUserId' | 'ownerOxyUserId'>;

export function channelTurnToolKey(id: string): TurnToolKey {
  return { namespace: 'channel', turn: [id], authority: [id] };
}

export async function openChannelTurnCheckpoint(
  db: ApiDatabase,
  work: ChannelInboundLease & { attempts?: number },
  actor: Actor,
  now?: () => Date,
) {
  function write<T>(fn: (tx: Executor, state: Checkpoint) => Promise<T>) {
    return withChannelInboundLease(
      db,
      work,
      async (tx, row) => {
        const current = row.turnCheckpoint;
        if (
          current &&
          Object.entries(actor).some(([key, value]) => current[key as keyof Actor] !== value)
        ) {
          throw new Error('The answering gemie or its authority changed during recovery');
        }
        return fn(tx, current ?? actor);
      },
      now?.(),
    );
  }
  const store = async (tx: Executor, state: Checkpoint) => {
    await tx
      .update(channelInbound)
      .set({ turnCheckpoint: state, updatedAt: channelInbound.updatedAt })
      .where(eq(channelInbound.id, work.id));
  };
  const existing = await write(async (tx, state) => {
    await store(tx, state);
    if ((work.attempts ?? 1) > 1) await sealInterruptedTurnTools(tx, channelTurnToolKey(work.id));
    return state;
  });
  const journal = openTurnToolJournal(db, channelTurnToolKey(work.id), (run) => write(run));
  const tools = createTurnToolExecution(`channel:${work.id}`, journal, await journal.read());
  const checkpoint: AgentTurnCheckpoint = {
    generated: existing.generated,
    store: (generated) => write((tx, state) => store(tx, { ...state, generated })),
    async reserve() {
      if (existing.creditOperationId)
        return restoreCreditReservation(actor.payerOxyUserId, existing.creditOperationId);
      const reserve = await prepareBackgroundCreditReservation(
        actor.payerOxyUserId,
        undefined,
        `channel:${work.id}:inference`,
      );
      return write(async (tx, state) => {
        if (state.creditOperationId)
          return restoreCreditReservation(actor.payerOxyUserId, state.creditOperationId, tx);
        const reservation = await reserve(tx);
        if (!reservation) return null;
        if (!reservation.operationId)
          throw new Error('Channel credit reservation has no durable ID');
        await store(tx, { ...state, creditOperationId: reservation.operationId });
        return reservation;
      });
    },
  };
  return { checkpoint, tools };
}

/** The failure transition and refund share the transaction that still owns the inbound. */
export async function refundChannelTurn(tx: Executor, state: Checkpoint | null) {
  if (!state?.creditOperationId) return;
  await refundTrackedReservation(
    await restoreCreditReservation(state.payerOxyUserId, state.creditOperationId, tx),
    tx,
  );
}
