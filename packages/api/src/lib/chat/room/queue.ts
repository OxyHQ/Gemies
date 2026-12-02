/**
 * Group room queue — one job per step of a room's chain (ADR 0025), on the shared conversation step
 * queue (`step-queue.ts`). The v3 queue requires contribution clearance before a member can run.
 * The v2 and unversioned queues drain work started by their original workers.
 */

import type { RoomJobData, RoomStepCheckpoint } from './engine.js';
import { createStepQueue } from './step-queue.js';

/** The id of a step's job: one per (chain, turn), so a step is queued once however often it is asked. */
export const jobIdOf = (
  data: Pick<RoomJobData, 'conversationId' | 'triggerId' | 'turns' | 'version' | 'phase'>,
) =>
  // BullMQ refuses ':' in a custom id.
  `room-${data.conversationId}-${data.triggerId}-${data.turns}${data.version ? `-${data.phase}` : ''}`.replace(
    /:/g,
    '_',
  );

async function processStep(data: RoomJobData, checkpoint?: RoomStepCheckpoint): Promise<void> {
  const { roomRuntime } = await import('./runtime.js');
  await roomRuntime().processStep(data, checkpoint);
}

async function abandon(data: RoomJobData): Promise<void> {
  const { roomRuntime } = await import('./runtime.js');
  await roomRuntime().abandon(data);
}

const queueOf = (name: string) =>
  createStepQueue<RoomJobData>({
    name,
    label: 'group room',
    jobIdOf,
    conversationIdOf: (data) => data.conversationId,
    process: processStep,
    abandon,
    // A lost Redis acknowledgement may have queued the selected turn already. Running it locally
    // would create a second execution with a possibly different selection: retry the durable job.
    directOnEnqueueFailure: (data) => data.version === undefined,
  });

const queues = {
  1: queueOf('group-rooms'),
  2: queueOf('group-rooms-v2'),
  3: queueOf('group-rooms-v3'),
};

/** Initialize the queues. Without Redis they stay off and {@link enqueueRoomJob} runs steps directly. */
export async function initRoomQueue(): Promise<void> {
  await Promise.all(Object.values(queues).map((queue) => queue.init()));
}

/** Start the current worker and both legacy drains after {@link initRoomQueue}. */
export async function startRoomWorker(): Promise<void> {
  await Promise.all(Object.values(queues).map((queue) => queue.startWorker()));
}

/** Queue one step. Deduplicated by chain and turn. */
export async function enqueueRoomJob(data: RoomJobData): Promise<void> {
  await queues[data.version ?? 1].enqueue(data);
}

/** Graceful shutdown. Call before process exit. */
export async function shutdownRoomQueue(): Promise<void> {
  await Promise.all(Object.values(queues).map((queue) => queue.shutdown()));
}
