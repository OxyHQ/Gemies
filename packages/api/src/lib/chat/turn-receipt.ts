/**
 * Admitting a chat turn exactly once (ADR 0049).
 *
 * The client names every turn with a UUID it reuses on a retry (`turnId`, and the `Idempotency-Key`
 * header when it sends one). The first request claims the turn and records a receipt in ONE
 * transaction; a request that finds the receipt does not run the turn again, it is told what the
 * first one started. The stream itself is not replayable from here: following a turn that is still
 * running, or reading one that finished, is the client's own lookup by `conversationId`.
 */

import { createHash } from 'node:crypto';
import type { Request, Response } from 'express';
import { getDb } from '../../db/index';
import { commitWithReceipt } from '../../db/coordination/commandReceiptRepository';
import {
  TurnControlError,
  type TurnIdentity,
  type TurnControlRepository,
} from '../../db/chat/turnControlRepository';
import {
  COMMAND_ID_HEADER,
  COMMAND_REPLAY_HEADER,
  parseCommandId,
} from '../../domain/command-receipts';

export type ChatTurnAdmission =
  | { replayed: false }
  | { replayed: true; answer: ChatTurnReceiptAnswer };

export interface ChatTurnReceiptAnswer {
  object: 'chat.turn.receipt';
  id: string;
  status: 'accepted' | 'rejected';
  replayed: true;
  /** The store's verdict, for a rejected command. */
  code?: string;
  turn: {
    state: string | null;
    conversation_id: string | null;
    assistant_message_id: string | null;
    request_id: string | null;
  };
}

const text = (value: unknown): string | null => (typeof value === 'string' ? value : null);

/** The client's command id: its `Idempotency-Key` when it sends one, else the turn's own id. */
function commandIdOf(req: Request, identity: TurnIdentity): string {
  const header = req.header(COMMAND_ID_HEADER);
  if (header === undefined) return identity.id;
  const parsed = parseCommandId(header);
  // A TypeError is what the turn route already answers 400 `invalid_turn`.
  if (parsed === null) throw new TypeError('Invalid Idempotency-Key');
  return parsed;
}

/**
 * Where the turn stands now, or null when the store no longer answers for it under this identity
 * (a key reused across turns, or a control row already swept while its receipt was not).
 */
async function currentState(
  repository: TurnControlRepository,
  identity: TurnIdentity,
): Promise<string | null> {
  try {
    return await repository.describe(identity);
  } catch (error) {
    if (error instanceof TurnControlError) return null;
    throw error;
  }
}

export async function admitChatTurn(
  req: Request,
  repository: TurnControlRepository,
  identity: TurnIdentity,
  requestId: string,
): Promise<ChatTurnAdmission> {
  const commandId = commandIdOf(req, identity);
  // A different request reusing this id throws `CommandKeyReuseError`, answered 422 by the caller.
  const outcome = await commitWithReceipt(
    getDb(),
    {
      scope: `turn:${identity.authorityKey}`,
      commandId,
      kind: 'chat.turn',
      fingerprint: createHash('sha256')
        .update(JSON.stringify(req.body ?? null))
        .digest('hex'),
    },
    async (tx) => {
      const result = {
        turnId: identity.id,
        conversationId: identity.conversationId,
        assistantMessageId: text(req.body?.assistantMessageId),
        requestId,
      };
      try {
        await repository.claim(identity, requestId, tx);
      } catch (error) {
        // The store's own verdicts (already started, already cancelled by an early Stop) are the
        // command's deterministic outcome: recorded, so a retry is refused the same way instead of
        // re-asking. Anything else (a timeout, a lost connection) says nothing about the command
        // and rolls the receipt back with it.
        if (!(error instanceof TurnControlError)) throw error;
        return { status: 'rejected', result: { ...result, code: error.code }, value: error };
      }
      return { status: 'accepted', result, value: undefined };
    },
  );
  if (!outcome.replayed) {
    if (outcome.value) throw outcome.value;
    return { replayed: false };
  }

  const { result } = outcome.receipt;
  return {
    replayed: true,
    answer: {
      object: 'chat.turn.receipt',
      ...(typeof result.code === 'string' ? { code: result.code } : {}),
      id: commandId,
      status: outcome.receipt.status,
      replayed: true,
      turn: {
        state: await currentState(repository, identity),
        conversation_id: text(result.conversationId),
        assistant_message_id: text(result.assistantMessageId),
        request_id: text(result.requestId),
      },
    },
  };
}

/** Answer a duplicate with the original result; nothing runs. */
export function answerReplayedTurn(res: Response, answer: ChatTurnReceiptAnswer): void {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader(COMMAND_REPLAY_HEADER, 'true');
  if (answer.status === 'rejected') {
    // The same refusal the first request got.
    const code = answer.code ?? 'turn_already_started';
    res.status(409).json({ error: { code, message: code, type: 'invalid_request_error' } });
    return;
  }
  res.status(200).json(answer);
}
