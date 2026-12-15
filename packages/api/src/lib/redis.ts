/**
 * Shared Redis client singleton.
 * Used by rate limiting, Socket.IO adapter, and task queue.
 * Requires REDIS_URL env var. Returns null if not configured.
 */

import Redis, { type RedisOptions } from 'ioredis';
import { log } from './logger.js';

let client: Redis | null = null;
let subClient: Redis | null = null;

const MAX_RETRIES = 10;
const ERROR_LOG_INTERVAL_MS = 60_000;
let lastErrorLogTime = 0;

function throttledErrorLog(label: string, err: Error) {
  const now = Date.now();
  if (now - lastErrorLogTime > ERROR_LOG_INTERVAL_MS) {
    log.general.error({ err }, `${label} (suppressing repeats for 60s)`);
    lastErrorLogTime = now;
  }
}

function parseRedisUrl(): {
  host: string;
  port: number;
  password?: string;
  username?: string;
  tls?: object;
} | null {
  const url = process.env.REDIS_URL;
  if (!url) return null;

  try {
    const parsed = new URL(url);
    let tls: object | undefined;
    if (parsed.protocol === 'rediss:') {
      const caCert = process.env.REDIS_CA_CERT;
      tls = caCert ? { ca: caCert } : {};
    }
    return {
      host: parsed.hostname,
      port: parseInt(parsed.port || '6379', 10),
      password: parsed.password || undefined,
      username: parsed.username || undefined,
      tls,
    };
  } catch {
    log.general.warn('REDIS_URL is set but could not be parsed');
    return null;
  }
}

/**
 * Get the shared Redis client (singleton). Returns null if REDIS_URL not set.
 */
/**
 * The wire protocol every connection speaks. ioredis 6 defaults to RESP3; this service, BullMQ and
 * the Socket.IO adapter were built and tested on RESP2 replies and pub/sub, so it stays pinned until
 * a change moves it on purpose.
 */
export const REDIS_PROTOCOL = 2;

/**
 * The options of the shared client and the subscriber.
 *
 * What a dropped connection does to a command with these options (ioredis 6): a command in flight
 * is resent after the reconnect (`autoResendUnfulfilledCommands`), except one a cut transaction or
 * pipeline cannot resend, which REJECTS with an `AbortError` (`isRedisCommandAborted`); a command
 * still waiting after `maxRetriesPerRequest` reconnects rejects with `MaxRetriesPerRequestError`;
 * any command past `commandTimeout` rejects. Every caller handles the rejection: it retries
 * (BullMQ re-runs a failed job), falls back (pub/sub delivers locally) or surfaces it, and
 * `lib/__tests__/redis-reconnect.test.ts` holds that against a real ioredis client.
 */
export function redisClientOptions(
  config: NonNullable<ReturnType<typeof parseRedisUrl>>,
  label: string,
): RedisOptions {
  return {
    ...config,
    protocol: REDIS_PROTOCOL,
    maxRetriesPerRequest: 3,
    connectTimeout: 5000,
    commandTimeout: 2000,
    retryStrategy: (times) => {
      if (times > MAX_RETRIES) {
        log.general.warn(`${label} giving up after ${MAX_RETRIES} retries`);
        return null; // Stop reconnecting
      }
      return Math.min(times * 500, 5000);
    },
  };
}

/**
 * Get the shared Redis client (singleton). Returns null if REDIS_URL not set.
 */
export function getRedisClient(): Redis | null {
  if (client) return client;

  const config = parseRedisUrl();
  if (!config) return null;

  client = new Redis(redisClientOptions(config, 'Redis client'));

  client.on('error', (err) => {
    throttledErrorLog('Redis client error', err);
  });

  client.on('connect', () => {
    log.general.info('Redis connected');
  });

  return client;
}

/**
 * Get a dedicated subscriber client for Socket.IO adapter.
 * Socket.IO needs a separate connection in subscriber mode.
 */
export function getRedisSubClient(): Redis | null {
  if (subClient) return subClient;

  const config = parseRedisUrl();
  if (!config) return null;

  subClient = new Redis(redisClientOptions(config, 'Redis subscriber'));

  subClient.on('error', (err) => {
    throttledErrorLog('Redis subscriber client error', err);
  });

  return subClient;
}

/**
 * Get BullMQ-compatible connection config (not an ioredis instance).
 * BullMQ requires maxRetriesPerRequest: null.
 */
export function getRedisConnection():
  | (NonNullable<ReturnType<typeof parseRedisUrl>> & {
      maxRetriesPerRequest: null;
      protocol: typeof REDIS_PROTOCOL;
    })
  | null {
  const config = parseRedisUrl();
  if (!config) return null;
  return { ...config, maxRetriesPerRequest: null, protocol: REDIS_PROTOCOL };
}

/**
 * Race a promise against a timeout. Used by rate limiters to fail-open
 * if Redis is slow. Exported so callers don't duplicate this helper.
 */
const REDIS_TIMEOUT_MS = 1_000;

export function withRedisTimeout<T>(promise: Promise<T>, ms = REDIS_TIMEOUT_MS): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) => setTimeout(() => reject(new Error('Redis timeout')), ms)),
  ]);
}

/**
 * Close all Redis connections. Call during graceful shutdown.
 */
export async function closeRedis(): Promise<void> {
  if (client) {
    await client.quit();
    client = null;
  }
  if (subClient) {
    await subClient.quit();
    subClient = null;
  }
}
