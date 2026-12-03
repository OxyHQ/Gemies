/**
 * The room engine: one STEP of a group room's chain (ADR 0025).
 *
 * A chain is the answer to one message of the person. It is a sequence of steps, one member each,
 * and each step is a job (`queue.ts`): take the room's lock, check the chain is still the latest,
 * read the transcript, clear a specific contribution or run the cleared member's streaming turn,
 * then enqueue the next step. Legacy queues drain under their original policies.
 *
 * ## Failure semantics
 *
 * Selection errors retry before deterministic routing. An effectful turn retains a durable receipt
 * even when a reply fails. The queue retries infrastructure errors, reusing committed replies,
 * checkpointed declines and journaled tool outputs.
 */

import type { MessageReply } from '../../../domain/conversation.js';
import { quotedContext } from '../message-reply.js';
import type { RoomDecision, RoomSelectionInput, RoomSpeakerDecision } from './decision.js';
import { validateRoomDecision } from './decision.js';
import {
  currentRoomTexts,
  hasNewCanvas,
  isAcknowledgement,
  isRedundantContribution,
} from './contribution.js';
import { directedRoomFallback, roomFallback, ROOM_SELECTION_ATTEMPTS } from './recovery.js';
import { setTimeout as delay } from 'node:timers/promises';
import type {
  RoomReplyKey,
  RoomToolJournal,
  RoomToolTurnKey,
} from '../../../db/chat/roomRepository.js';
import { ROOM_GEMIE_ID } from '../../../domain/alia-gemie.js';
import {
  effectWasAttempted,
  turnActionReceipt,
  turnToolFailed,
  type TurnToolRun,
} from '../../../domain/turn-tool-journal.js';
import { createTurnToolExecution, type TurnToolExecution } from '../../tools/turn-tool-journal.js';
import { randomUUID } from 'node:crypto';
import type { HydratedAgent } from '../../agent-identity.js';
import type { AgentInfo, ToolInvocation } from '../../../domain/conversation.js';
import { getErrorMessage } from '../../errors/index.js';
import { log } from '../../logger.js';
import type { AgentTurnResult, runAgentTurn } from '../../tools/agent-turn.js';
import type { RoomEvent } from './bus.js';
import { roomKeyOf, type RoomLock } from './lock.js';
import {
  type ChainState,
  type RoomMember,
  ROOM_REPLY_WINDOW_MS,
  MAX_REPLIES_PER_MESSAGE,
  MAX_TURNS_PER_MESSAGE,
  roomInstructions,
  createPassGate,
  isPass,
  isSuperseded,
  planNext,
  roomPrompt,
  roomRateExceeded,
} from './policy.js';
import { type GroupInputMessage, historyForMembers, memberMessages, textOf } from './transcript.js';
import { GROUP_REPLY_MESSAGE_ID_PREFIX } from '../../../domain/conversation.js';

/** One step of a chain, as the queue carries it. JSON only: it crosses Redis. */
export interface RoomJobData {
  /** New chains use v3. Unversioned and v2 jobs drain on their original queues. */
  readonly version?: 2 | 3;
  readonly phase?: 'select' | 'speak';
  readonly decision?: RoomSpeakerDecision;
  readonly userId: string;
  readonly conversationId: string;
  /** The person message (row id) this chain answers: its identity. */
  readonly triggerId: string;
  /** The members the chain may use, authorized when it started. Mentions never leave this list. */
  readonly roster: readonly RoomMember[];
  /** Who speaks in this step. */
  readonly speakerId: string;
  /** The member that handed the floor to this one by `@mention`, or `null` for the person's own turn. */
  readonly handedByAgentId: string | null;
  /** Members still to speak after this step. */
  readonly pending: readonly string[];
  readonly depth: number;
  readonly replies: number;
  /** Turns already taken: the index of this one. */
  readonly turns: number;
  readonly lastSpeakerId: string | null;
  /** Exclude redundant proposals until a published reply changes the transcript. */
  readonly redundantSpeakerIds?: readonly string[];
  /** Do not rerun a failed member in the same round. Its turn may have used tools. */
  readonly failedSpeakerIds?: readonly string[];
  /** Checkpoint a completed attempt before enqueueing the following selection. */
  readonly finishedWithoutReply?: 'silent' | 'failed';
  readonly surfaceApplicationId: string | null;
  /** The space this room is the room of (ADR 0028): its name and brief, fixed when the chain started. */
  readonly space?: { readonly name: string; readonly instructions: string } | null;
  /**
   * The person turned personalization off for the turn that started the chain. Kept on every step
   * of it (each one spreads the job), so no member's turn reads or offers their memory, as a
   * one-to-one turn with it off would not.
   */
  readonly personalization?: false;
}

/** A stored message as the engine reads it. */
export interface TranscriptRow {
  readonly id: string;
  readonly clientMessageId: string | null;
  readonly role: string;
  readonly content: unknown;
  readonly agentName: string | null;
  readonly replyTo?: MessageReply;
  readonly agentId?: string | null;
  readonly seq?: number | null;
  readonly createdAt?: Date;
  readonly reactions?: readonly string[];
  readonly agentInfo?: AgentInfo;
  readonly toolInvocations?: readonly ToolInvocation[];
}

interface StoredReply {
  readonly id: string;
  readonly seq: number;
  readonly createdAt: Date;
  readonly content?: string;
}

export interface RoomEngineDeps {
  readonly select?: (input: RoomSelectionInput) => Promise<RoomDecision>;
  readonly openToolJournal?: (key: RoomToolTurnKey) => RoomToolJournal;
  readonly selectionRetryDelay?: (attempt: number) => Promise<void>;
  readonly lock: RoomLock;
  readonly publish: (event: RoomEvent) => Promise<void> | void;
  /** Queues the next step. */
  readonly enqueue: (job: RoomJobData) => Promise<void>;
  /** The primary key of the person's newest message in the conversation. */
  readonly latestPersonMessageId: (
    userId: string,
    conversationId: string,
  ) => Promise<string | null>;
  readonly loadTranscript: (userId: string, conversationId: string) => Promise<TranscriptRow[]>;
  readonly repliesSince: (userId: string, conversationId: string, since: Date) => Promise<number>;
  readonly loadAgent: (agentId: string) => Promise<HydratedAgent | null>;
  readonly runTurn: typeof runAgentTurn;
  readonly storeReply: (
    input: RoomReplyKey & {
      readonly content: string;
      /**
       * What the member drew while answering: its finished `canvas` calls (`AgentTurnResult.canvas`),
       * kept on its own message as a gemie's answer to another gemie is (ADR 0042), so a reload and a share show them where
       * they were seen live. Never its other tools: their results are the person's data.
       */
      readonly toolInvocations?: readonly ToolInvocation[];
    },
  ) => Promise<StoredReply>;
  readonly now: () => number;
  /** Waits between attempts to store a reply that did not store. Defaults to {@link STORE_RETRY_DELAYS_MS}. */
  readonly storeRetryDelaysMs?: readonly number[];
}

/**
 * Pauses before each further attempt to store a finished reply. The member's turn is already paid
 * for, so a database that blinks is waited out here instead of being answered with a lost reply.
 */
const STORE_RETRY_DELAYS_MS: readonly number[] = [150, 500];

/**
 * A reply could not be stored after every attempt. Thrown out of the step (never turned into the
 * member's `failed`), so the queue retries the step instead of the room silently losing a paid reply.
 */
class RoomStoreError extends Error {
  constructor(cause: unknown) {
    super(`Could not store a room reply: ${getErrorMessage(cause)}`, { cause });
    this.name = 'RoomStoreError';
  }
}

async function storeWithRetry(
  deps: RoomEngineDeps,
  input: Parameters<RoomEngineDeps['storeReply']>[0],
): Promise<StoredReply> {
  const delays = deps.storeRetryDelaysMs ?? STORE_RETRY_DELAYS_MS;
  let lastError: unknown;
  for (let attempt = 0; attempt <= delays.length; attempt += 1) {
    try {
      return await deps.storeReply(input);
    } catch (error: unknown) {
      lastError = error;
      log.general.warn(
        { err: error, conversationId: input.conversationId, attempt: attempt + 1 },
        'Could not store a room reply',
      );
      const delay = delays[attempt];
      if (delay !== undefined) await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
  throw new RoomStoreError(lastError);
}

export type RoomStepOutcome = 'skipped' | 'ended' | 'continued';
export type RoomStepCheckpoint = (data: RoomJobData) => Promise<void>;

/** The id a step's reply is stored under: derived, so a retried step finds its own reply. */
export const replyIdOf = (triggerId: string, turn: number) =>
  `${GROUP_REPLY_MESSAGE_ID_PREFIX}${triggerId}-${turn}`;

const infoOf = (roster: readonly RoomMember[], agentId: string) =>
  roster.find((member) => member.info.id === agentId);

const ROOM_NOTICE_AUTHOR: AgentInfo = {
  id: ROOM_GEMIE_ID,
  name: 'Gemies',
  handle: '',
  color: null,
  character: null,
};

type EmitRoomEvent = (event: RoomEvent['event'], body: Record<string, unknown>) => Promise<void>;

async function publishCompleted(
  emit: EmitRoomEvent,
  reply: { id: string; content: string; seq?: number | null; createdAt?: Date },
  agentInfo: AgentInfo,
  consultId = reply.id,
) {
  await emit('alia.agent_end', {
    consultId,
    status: 'completed',
    content: reply.content,
    messageId: reply.id,
  });
  await emit('group.message', {
    message: {
      id: reply.id,
      role: 'assistant',
      content: reply.content,
      agentInfo,
      ...(reply.seq == null ? {} : { seq: reply.seq }),
      ...(reply.createdAt ? { createdAt: reply.createdAt.toISOString() } : {}),
    },
  });
}

async function decideRoomStep(
  data: RoomJobData,
  deps: RoomEngineDeps,
  input: RoomSelectionInput,
  superseded: () => Promise<boolean>,
): Promise<RoomDecision | 'superseded' | 'done' | 'failed'> {
  const directed = input.preTurn ? directedRoomFallback(input) : null;
  const attempts = input.preTurn ? ROOM_SELECTION_ATTEMPTS : 1;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      if (!deps.select) throw new Error('No room selector configured');
      const decision = validateRoomDecision(await deps.select(input), input);
      if (directed?.soleAddressee && decision.action !== 'idle') {
        if (decision.agentId !== directed.agentId || decision.action !== directed.action) {
          throw new Error('Selection violated a uniquely addressed request');
        }
        return { ...decision, reason: directed.reason, soleAddressee: true };
      }
      return decision;
    } catch {
      // Generation errors can contain prompts. Log identifiers and counts only.
      log.agents.warn(
        { conversationId: data.conversationId, triggerId: data.triggerId, attempt },
        'Room selection failed',
      );
      if (await superseded()) return 'superseded';
      if (attempt < attempts) {
        const pause =
          deps.selectionRetryDelay ??
          ((count: number) => delay(100 * count + Math.floor(Math.random() * 100)));
        await pause(attempt);
        if (await superseded()) return 'superseded';
      }
    }
  }
  if (!input.preTurn) return 'failed';
  if (data.replies > 0) return 'done';
  return roomFallback(input) ?? 'failed';
}

function selectionInput(data: RoomJobData, rows: readonly TranscriptRow[]): RoomSelectionInput {
  return {
    userId: data.userId,
    conversationId: data.conversationId,
    triggerId: data.triggerId,
    roster: data.roster,
    rows,
    lastSpeakerId: data.lastSpeakerId,
    depth: data.depth,
    space: data.space,
    preTurn: data.version === 3,
    excludedSpeakerIds: [...(data.redundantSpeakerIds ?? []), ...(data.failedSpeakerIds ?? [])],
  };
}

function followingSelection(data: RoomJobData, changes: Partial<RoomJobData>): RoomJobData {
  const { decision: _decision, finishedWithoutReply: _finished, ...prior } = data;
  return {
    ...prior,
    phase: 'select',
    speakerId: '',
    handedByAgentId: null,
    turns: data.turns + 1,
    ...changes,
  };
}

/** Run one step of a chain, serialized with every other step of the same room. */
export function processRoomStep(
  data: RoomJobData,
  deps: RoomEngineDeps,
  checkpoint?: RoomStepCheckpoint,
): Promise<RoomStepOutcome> {
  return deps.lock.run(roomKeyOf(data.userId, data.conversationId), () =>
    runStep(data, deps, checkpoint),
  );
}

async function runStep(
  data: RoomJobData,
  deps: RoomEngineDeps,
  checkpoint?: RoomStepCheckpoint,
): Promise<RoomStepOutcome> {
  const { userId, conversationId, triggerId } = data;
  const selectedRoom = data.version !== undefined;
  const preTurn = data.version === 3;
  // Events leave in the order they were made: a delta never overtakes the one before it.
  let tail: Promise<unknown> = Promise.resolve();
  const emit = (event: RoomEvent['event'], body: Record<string, unknown>): Promise<void> => {
    const sent = tail
      .then(() => deps.publish({ userId, conversationId, chainId: triggerId, event, data: body }))
      .catch((err: unknown) => log.general.warn({ err, event }, 'Could not publish a room event'));
    tail = sent;
    return sent;
  };
  const end = async (reason: string, outcome: RoomStepOutcome): Promise<RoomStepOutcome> => {
    await emit('group.idle', { reason });
    return outcome;
  };

  const member = infoOf(data.roster, data.speakerId);
  const replyId = replyIdOf(triggerId, data.turns);
  const replyKey = { userId, conversationId, clientMessageId: replyId };
  const journal =
    member && (!selectedRoom || data.phase === 'speak')
      ? deps.openToolJournal?.({ ...replyKey, triggerId, agentInfo: member.info })
      : undefined;
  const priorRuns = (await journal?.read()) ?? {};
  const priorEffects = Object.values(priorRuns).filter(effectWasAttempted);
  const superseded = async () =>
    isSuperseded(triggerId, await deps.latestPersonMessageId(userId, conversationId));
  const notice = async (agentInfo: AgentInfo, content: string) => {
    const stored = await storeWithRetry(deps, { ...replyKey, agentInfo, content });
    await emit('alia.agent_start', { consultId: replyId, agent: agentInfo });
    await publishCompleted(emit, { ...stored, content: stored.content ?? content }, agentInfo);
  };
  const unavailable = async () => {
    await notice(
      ROOM_NOTICE_AUTHOR,
      'I couldn’t continue this room turn because no eligible gemie could respond.',
    );
    return end('error', 'ended');
  };

  if (await superseded()) {
    if (member && priorEffects.length) {
      await notice(member.info, turnActionReceipt(priorEffects));
    } else {
      await journal?.clearUnattempted();
    }
    return end('superseded', 'skipped');
  }

  const since = new Date(deps.now() - ROOM_REPLY_WINDOW_MS);
  if (
    !priorEffects.length &&
    roomRateExceeded(await deps.repliesSince(userId, conversationId, since))
  ) {
    return end('rate_limited', 'ended');
  }

  const rows = await deps.loadTranscript(userId, conversationId);
  const triggerIndex = rows.findIndex((row) => row.id === triggerId);
  if (triggerIndex === -1) {
    if (member && priorEffects.length) await notice(member.info, turnActionReceipt(priorEffects));
    else await journal?.clearUnattempted();
    return end('superseded', 'skipped');
  }
  const previous = preTurn
    ? currentRoomTexts(
        rows[triggerIndex],
        rows.slice(triggerIndex + 1).filter((row) => row.clientMessageId !== replyId),
      )
    : [];

  if (selectedRoom) {
    if (data.turns >= MAX_TURNS_PER_MESSAGE) return end('turn_cap', 'ended');
    if (data.replies >= MAX_REPLIES_PER_MESSAGE) return end('reply_cap', 'ended');
    if (data.phase === 'select') {
      const input = selectionInput(data, rows);
      if (preTurn && previous[0]?.trim() && isAcknowledgement(previous[0])) {
        return end('done', 'ended');
      }
      if (
        preTurn &&
        !data.roster.some(
          (member) =>
            member.available !== false && !data.failedSpeakerIds?.includes(member.info.id),
        )
      ) {
        return data.replies > 0 ? end('done', 'ended') : unavailable();
      }
      const decision = await decideRoomStep(data, deps, input, superseded);
      if (decision === 'superseded' || (await superseded())) {
        return end('superseded', 'skipped');
      }
      if (decision === 'done') return end('done', 'ended');
      if (decision === 'failed') return preTurn ? unavailable() : end('error', 'ended');
      if (decision.action === 'idle') return end('done', 'ended');
      const speaker = decision.agentId;
      if (speaker === null) return end('error', 'ended');
      if (decision.action === 'unavailable') {
        if (preTurn) {
          log.agents.warn(
            { conversationId, triggerId, agentId: speaker },
            'Room member unavailable',
          );
        }
        if (!preTurn) return end('error', 'ended');
        if (decision.soleAddressee) return unavailable();
        await deps.enqueue(
          followingSelection(data, {
            failedSpeakerIds: [...(data.failedSpeakerIds ?? []), speaker],
          }),
        );
        return 'continued';
      }
      if (
        preTurn &&
        decision.contribution &&
        isRedundantContribution(decision.contribution, previous)
      ) {
        if (decision.soleAddressee) return end('done', 'ended');
        await deps.enqueue(
          followingSelection(data, {
            redundantSpeakerIds: [...(data.redundantSpeakerIds ?? []), speaker],
          }),
        );
        return 'continued';
      }
      await deps.enqueue({
        ...data,
        phase: 'speak',
        speakerId: speaker,
        decision: { ...decision, action: decision.action, agentId: speaker },
        handedByAgentId: decision.reason === 'handoff' ? data.lastSpeakerId : null,
        depth: data.depth + (decision.reason === 'handoff' ? 1 : 0),
        turns: data.turns + 1,
      });
      return 'continued';
    }
    // A speak job contains the validated decision chosen before it was queued.
    if (
      data.phase !== 'speak' ||
      !data.decision ||
      data.decision.agentId !== data.speakerId ||
      (preTurn && !data.decision.contribution)
    ) {
      return end('error', 'ended');
    }
    if (infoOf(data.roster, data.speakerId)?.available === false) return end('error', 'ended');
  }

  const alreadyStored = rows.find((row) => row.clientMessageId === replyId);

  let outcome: SpeakerOutcome = { status: 'failed' };
  if (alreadyStored && !priorEffects.length) {
    // A retried step whose reply was stored before the failure: it spoke, do not answer twice.
    if (selectedRoom && alreadyStored.agentId !== data.speakerId) return end('error', 'ended');
    const reply = textOf(alreadyStored.content);
    outcome = { status: 'posted', content: reply };
    if (selectedRoom && member) {
      // The database commit may have preceded a lost event or failed next-job enqueue. Replay the
      // SAME turn and stored message so every subscriber converges, without another turn.
      await emit('alia.agent_start', {
        consultId: replyId,
        agent: member.info,
        task: textOf(rows[triggerIndex]?.content),
      });
      await publishCompleted(
        emit,
        { id: replyId, content: reply, seq: alreadyStored.seq, createdAt: alreadyStored.createdAt },
        member.info,
      );
    }
  } else if (data.finishedWithoutReply) {
    outcome = { status: data.finishedWithoutReply };
  } else if (
    preTurn &&
    !priorEffects.length &&
    data.decision?.contribution &&
    isRedundantContribution(data.decision.contribution, previous)
  ) {
    outcome = { status: 'silent' };
  } else if (member) {
    if (preTurn && !journal) throw new Error('Room tool journal unavailable');
    outcome = await speak({
      data,
      deps,
      member,
      rows,
      triggerIndex,
      replyId,
      emit,
      previous,
      toolExecution: journal
        ? createTurnToolExecution(`room:${replyId}`, journal, priorRuns)
        : undefined,
    });
  }

  if (outcome.status !== 'posted') await journal?.clearUnattempted();
  if (selectedRoom) {
    if (isSuperseded(triggerId, await deps.latestPersonMessageId(userId, conversationId))) {
      return end('superseded', 'skipped');
    }
    if (outcome.status === 'failed' && (!preTurn || data.decision?.soleAddressee)) {
      return end('error', 'ended');
    }
    const posted = outcome.status === 'posted';
    if (data.decision?.soleAddressee || (posted && data.decision?.action === 'clarify')) {
      return end('done', 'ended');
    }
    if (outcome.status !== 'posted' && !data.finishedWithoutReply) {
      await checkpoint?.({ ...data, finishedWithoutReply: outcome.status });
    }
    await deps.enqueue(
      followingSelection(data, {
        replies: data.replies + (posted ? 1 : 0),
        lastSpeakerId: posted ? data.speakerId : data.lastSpeakerId,
        redundantSpeakerIds: posted
          ? undefined
          : outcome.status === 'silent'
            ? [...(data.redundantSpeakerIds ?? []), data.speakerId]
            : data.redundantSpeakerIds,
        failedSpeakerIds:
          outcome.status === 'failed'
            ? [...(data.failedSpeakerIds ?? []), data.speakerId]
            : data.failedSpeakerIds,
      }),
    );
    return 'continued';
  }

  const reply = outcome.status === 'posted' ? outcome.content : null;
  const state: ChainState = {
    pending: data.pending,
    depth: data.depth,
    replies: data.replies + (reply === null ? 0 : 1),
    turns: data.turns + 1,
    lastSpeakerId: reply === null ? data.lastSpeakerId : data.speakerId,
  };
  const next = planNext({
    roster: data.roster.map((m) => m.info),
    speakerId: data.speakerId,
    reply,
    state,
  });
  const [nextSpeaker, ...rest] = next.queue;
  if (nextSpeaker === undefined) return end(next.stop ?? 'done', 'ended');

  await deps.enqueue({
    ...data,
    speakerId: nextSpeaker,
    // The depth only rises when the reply handed the floor on, and then the handed member is first.
    handedByAgentId: next.depth > data.depth ? data.speakerId : null,
    pending: rest,
    depth: next.depth,
    replies: state.replies,
    turns: state.turns,
    lastSpeakerId: state.lastSpeakerId,
  });
  return 'continued';
}

type SpeakerOutcome = { status: 'posted'; content: string } | { status: 'silent' | 'failed' };

/** Run one member and publish only an accepted reply. */
async function speak(input: {
  readonly data: RoomJobData;
  readonly deps: RoomEngineDeps;
  readonly member: RoomMember;
  readonly rows: readonly TranscriptRow[];
  readonly triggerIndex: number;
  readonly replyId: string;
  readonly previous: readonly string[];
  readonly toolExecution?: TurnToolExecution;
  readonly emit: EmitRoomEvent;
}): Promise<SpeakerOutcome> {
  const { data, deps, member, rows, triggerIndex, replyId, toolExecution, emit } = input;
  const { info } = member;
  const selectedRoom = data.version !== undefined;
  const preTurn = data.version === 3;
  const consultId = selectedRoom ? replyId : randomUUID();
  const roster = data.roster.map((m) => m.info);
  const originalText = textOf(rows[triggerIndex]?.content);
  const personText = selectedRoom ? originalText : originalText.trim();

  let started = false;
  const start = async () => {
    if (started) return;
    started = true;
    await emit('alia.agent_start', { consultId, agent: info, task: personText });
  };
  const activity = (
    event: 'alia.agent_delta' | 'alia.agent_tool',
    body: Record<string, unknown>,
  ) => {
    void start();
    void emit(event, body);
  };
  const decline = async () => {
    if (started) await emit('alia.agent_end', { consultId, status: 'declined' });
  };
  const fail = async (error: Record<string, unknown>): Promise<SpeakerOutcome> => {
    if (preTurn) {
      log.agents.warn(
        { conversationId: data.conversationId, agentId: info.id, code: error.code },
        'Cleared room member failed',
      );
    }
    if (preTurn && !data.decision?.soleAddressee) {
      await decline();
    } else {
      await start();
      await emit('alia.agent_end', { consultId, status: 'failed', error });
    }
    return { status: 'failed' };
  };
  const superseded = async () =>
    isSuperseded(
      data.triggerId,
      await deps.latestPersonMessageId(data.userId, data.conversationId),
    );
  let effects: TurnToolRun[] = [];
  const post = async (
    content: string,
    canvas?: AgentTurnResult['canvas'],
  ): Promise<SpeakerOutcome> => {
    let stored: StoredReply;
    try {
      stored = await storeWithRetry(deps, {
        userId: data.userId,
        conversationId: data.conversationId,
        clientMessageId: replyId,
        content,
        agentInfo: info,
        ...(canvas ? { toolInvocations: canvas } : {}),
      });
    } catch (error) {
      // The action receipt already exists in storage. Deliver it while the queue retries finalization.
      await start();
      if (effects.length) {
        await publishCompleted(
          emit,
          { id: replyId, content: turnActionReceipt(effects, true) },
          info,
        );
      } else {
        await emit('alia.agent_end', {
          consultId,
          status: 'failed',
          error: { code: 'store_failed' },
        });
      }
      throw error;
    }
    const canonical = stored.content ?? content;
    await start();
    await publishCompleted(emit, { ...stored, content: canonical }, info, consultId);
    return { status: 'posted', content: canonical };
  };

  try {
    const agent = await deps.loadAgent(info.id);
    if (selectedRoom && (await superseded())) {
      effects = (await toolExecution?.settle()) ?? [];
      if (effects.length) return await post(turnActionReceipt(effects));
      return { status: 'failed' };
    }
    // Cleared turns start on the first activity so a failure before any output needs no client UI.
    if (!preTurn) await start();
    if (agent === null) {
      effects = (await toolExecution?.settle()) ?? [];
      if (effects.length) return await post(turnActionReceipt(effects, true));
      return await fail({ code: 'agent_unavailable' });
    }

    const handedBy =
      data.handedByAgentId === null
        ? null
        : (infoOf(data.roster, data.handedByAgentId)?.info.name ?? null);
    const asRow = (row: TranscriptRow): GroupInputMessage => ({
      id: row.clientMessageId ?? row.id,
      reactions: row.reactions,
      replyTo: row.replyTo,
      role: row.role,
      content: row.content,
      agentInfo:
        row.agentName === null ? null : { id: row.agentId ?? undefined, name: row.agentName },
    });
    const history = historyForMembers(rows.slice(0, triggerIndex + 1).map(asRow), info.id);
    const replyTo = rows[triggerIndex]?.replyTo;
    if (replyTo) history.push({ role: 'user', content: quotedContext(replyTo) });
    const currentRows = rows
      .slice(triggerIndex + 1)
      .filter((row) => row.clientMessageId !== replyId);
    const since = currentRows
      .filter((row) => row.role === 'assistant' && row.agentName !== null)
      .map((row) => ({ name: row.agentName!, content: textOf(row.content).trim() }))
      .filter((reply) => reply.content !== '');

    // The unversioned queue holds a possible decline sentinel during its legacy drain.
    const gate = createPassGate((content) => {
      void emit('alia.agent_delta', { consultId, content });
    });
    const result: AgentTurnResult = await deps.runTurn({
      agent,
      task: selectedRoom
        ? personText
        : roomPrompt({
            self: info,
            roster,
            personText,
            since,
            handedBy,
            space: data.space ?? null,
          }),
      history,
      ...(toolExecution ? { toolExecution } : {}),
      ...(selectedRoom
        ? {
            room: {
              instructions: roomInstructions({
                self: info,
                roster,
                clarify: data.decision?.action === 'clarify',
                contribution: data.decision?.contribution,
                space: data.space,
              }),
              observations: memberMessages(currentRows.map(asRow), info.id),
            },
          }
        : {}),
      person: {
        oxyUserId: data.userId,
        isDirectSession: false,
        surfaceApplicationId: data.surfaceApplicationId,
        ...(data.personalization === false ? { personalization: false as const } : {}),
      },
      payerOxyUserId: data.userId,
      observer: {
        onTextDelta: (content) =>
          selectedRoom ? activity('alia.agent_delta', { consultId, content }) : gate.push(content),
        onToolCall: ({ toolCallId, name, input: args }) => {
          activity('alia.agent_tool', { consultId, phase: 'call', toolCallId, name, input: args });
        },
        onToolResult: ({ toolCallId, name, output }) => {
          activity('alia.agent_tool', {
            consultId,
            phase: 'result',
            toolCallId,
            name,
            output,
          });
        },
      },
    });
    effects = (await toolExecution?.settle()) ?? [];
    const passed = !selectedRoom && gate.finish();

    const content = selectedRoom ? result.response : result.response.trim();
    if (result.error !== undefined || !content.trim()) {
      if (effects.length) return await post(turnActionReceipt(effects, true));
      return await fail({ code: 'agent_unavailable' });
    }
    if (effects.some(turnToolFailed)) {
      return await post(turnActionReceipt(effects, true), result.canvas);
    }
    if (!selectedRoom && (passed || isPass(content))) {
      if (effects.length) return await post(turnActionReceipt(effects), result.canvas);
      await decline();
      return { status: 'silent' };
    }

    if (selectedRoom && !effects.length && (await superseded())) {
      await decline();
      return { status: 'failed' };
    }
    if (preTurn && isRedundantContribution(content, input.previous)) {
      if (effects.length) return await post(turnActionReceipt(effects), result.canvas);
      if (!hasNewCanvas(result.canvas ?? [], currentRows)) {
        await decline();
        return { status: 'silent' };
      }
    }
    return await post(content, result.canvas);
  } catch (error: unknown) {
    if (error instanceof RoomStoreError) throw error;
    effects = (await toolExecution?.settle()) ?? [];
    if (effects.length) return await post(turnActionReceipt(effects, true));
    if (!preTurn) log.general.error({ err: error, agentId: info.id }, 'A group member failed');
    return fail({
      code: 'agent_unavailable',
      ...(!preTurn ? { message: getErrorMessage(error) } : {}),
    });
  }
}

/**
 * A step the queue gave up on (its retries are spent): end the chain for the watchers, so a room
 * never stays "typing".
 */
export async function abandonRoomChain(data: RoomJobData, deps: RoomEngineDeps): Promise<void> {
  await Promise.resolve(
    deps.publish({
      userId: data.userId,
      conversationId: data.conversationId,
      chainId: data.triggerId,
      event: 'group.idle',
      data: { reason: 'error' },
    }),
  );
}
