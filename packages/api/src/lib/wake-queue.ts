import { DelayedError, Job, Queue, Worker } from 'bullmq';
import { log } from './logger.js';
import { getRedisConnection } from './redis.js';

const QUEUE_NAME = 'agent-inbox-wakes';

interface WakeJob {
  agentId: string;
}

let queue: Queue<WakeJob> | undefined;
let worker: Worker<WakeJob> | undefined;
const localWakes = new Map<string, ReturnType<typeof setTimeout>>();

async function processWake(agentId: string): Promise<Date | null> {
  const { processInboxWake } = await import('./agent/heartbeat.js');
  return processInboxWake(agentId);
}

export async function enqueueAgentWake(
  agentId: string,
  delay: number,
  options: { recovery?: boolean; budgetChanged?: boolean } = {},
): Promise<void> {
  if (queue) {
    // BullMQ reserves colons in custom job IDs. Its deduplication ID can use the
    // canonical wake key and retain a successor if mail arrives during processing.
    const key = `wake:${agentId}`;
    if (options.recovery || options.budgetChanged) {
      const jobId = await queue.getDeduplicationJobId(key);
      const existing = jobId ? await queue.getJob(jobId) : undefined;
      if (existing && options.recovery) return;
      if (existing && (await existing.isDelayed())) {
        try {
          await existing.changeDelay(delay);
          return;
        } catch {
          // A worker promoted it while we checked. The deduplication key keeps its successor.
        }
      }
      // Redis can retain the dedup key when an individual job key is lost. The
      // dedup mapping is only removed if it still points at this same missing job.
      if (jobId && !existing) {
        const job = new Job(queue, key, { agentId }, { deduplication: { id: key } }, jobId);
        await job.removeDeduplicationKey();
      }
    }
    await queue.add(
      key,
      { agentId },
      {
        delay,
        deduplication: { id: key, keepLastIfActive: true },
      },
    );
    return;
  }
  const local = localWakes.get(agentId);
  if (local) {
    if (!options.budgetChanged) return;
    clearTimeout(local);
  }
  const timer = setTimeout(() => {
    localWakes.delete(agentId);
    void processWake(agentId)
      .then(async (retryAt) => {
        if (retryAt) await enqueueAgentWake(agentId, Math.max(0, retryAt.getTime() - Date.now()));
      })
      .catch((err: unknown) => log.agents.warn({ err, agentId }, 'Local inbox wake failed'));
  }, delay);
  timer.unref();
  localWakes.set(agentId, timer);
}

export async function startWakeQueue(): Promise<void> {
  const connection = getRedisConnection();
  if (!connection) return;
  const wakeQueue = new Queue<WakeJob>(QUEUE_NAME, {
    connection: { ...connection, maxRetriesPerRequest: 1, commandTimeout: 2_000 },
    defaultJobOptions: {
      attempts: 4,
      backoff: { type: 'exponential', delay: 5_000 },
      removeOnComplete: true,
      removeOnFail: true,
    },
  });
  wakeQueue.on('error', (err) => log.agents.error({ err }, 'Inbox wake queue error'));
  const wakeWorker = new Worker<WakeJob>(
    QUEUE_NAME,
    async (job, token) => {
      const retryAt = await processWake(job.data.agentId);
      if (!retryAt) return;
      await job.moveToDelayed(Math.max(Date.now() + 1, retryAt.getTime()), token);
      throw new DelayedError();
    },
    { connection, concurrency: 10 },
  );
  wakeWorker.on('error', (err) => log.agents.error({ err }, 'Inbox wake worker error'));
  wakeWorker.on('failed', (job, err) =>
    log.agents.warn({ err, agentId: job?.data.agentId }, 'Inbox wake failed'),
  );
  queue = wakeQueue;
  worker = wakeWorker;
}

export async function shutdownWakeQueue(): Promise<void> {
  for (const timer of localWakes.values()) clearTimeout(timer);
  localWakes.clear();
  await worker?.close();
  await queue?.close();
  worker = undefined;
  queue = undefined;
}
