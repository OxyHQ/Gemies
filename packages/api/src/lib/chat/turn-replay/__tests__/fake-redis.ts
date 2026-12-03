import { EventEmitter } from 'node:events';
import type Redis from 'ioredis';

/**
 * The commands the replay store uses, over one shared in-memory "server". Each `connect()` is a
 * client of that server, so two stores built on two connections behave as two API instances on one
 * Redis: a publish on one reaches a subscription on the other.
 */
export function fakeRedisServer() {
  const strings = new Map<string, string>();
  const zsets = new Map<string, Map<string, number>>();
  const subscribers = new Map<string, Set<EventEmitter>>();
  const ttls = new Map<string, number>();
  const server = { failPublish: false, commands: [] as string[] };

  const members = (key: string) => {
    let set = zsets.get(key);
    if (!set) {
      set = new Map();
      zsets.set(key, set);
    }
    return set;
  };
  const bound = (raw: string | number, inclusiveDefault = true) => {
    const text = String(raw);
    if (text === '-inf') return { value: -Infinity, inclusive: true };
    if (text === '+inf') return { value: Infinity, inclusive: true };
    return text.startsWith('(')
      ? { value: Number(text.slice(1)), inclusive: false }
      : { value: Number(text), inclusive: inclusiveDefault };
  };

  const commands = {
    zadd(key: string, score: number, member: string) {
      members(key).set(member, score);
      return 1;
    },
    zremrangebyscore(key: string, min: string | number, max: string | number) {
      const lo = bound(min);
      const hi = bound(max);
      for (const [member, score] of members(key)) {
        if (
          (lo.inclusive ? score >= lo.value : score > lo.value) &&
          (hi.inclusive ? score <= hi.value : score < hi.value)
        )
          members(key).delete(member);
      }
      return 1;
    },
    zrangebyscore(key: string, min: string | number, max: string | number) {
      const lo = bound(min);
      const hi = bound(max);
      return [...members(key)]
        .filter(
          ([, score]) =>
            (lo.inclusive ? score >= lo.value : score > lo.value) &&
            (hi.inclusive ? score <= hi.value : score < hi.value),
        )
        .sort((a, b) => a[1] - b[1])
        .map(([member]) => member);
    },
    set(key: string, value: string, _ex?: string, ttl?: number) {
      strings.set(key, value);
      if (ttl !== undefined) ttls.set(key, ttl);
      return 'OK';
    },
    get(key: string) {
      return strings.get(key) ?? null;
    },
    expire(key: string, ttl: number) {
      ttls.set(key, ttl);
      return 1;
    },
  };

  function connect() {
    const events = new EventEmitter();
    const client = Object.assign(events, {
      ...Object.fromEntries(
        Object.entries(commands).map(([name, run]) => [
          name,
          async (...args: unknown[]) => {
            server.commands.push(name);
            return (run as (...a: unknown[]) => unknown)(...args);
          },
        ]),
      ),
      multi() {
        const queued: Array<() => unknown> = [];
        const tx: Record<string, unknown> = {};
        for (const [name, run] of Object.entries(commands)) {
          tx[name] = (...args: unknown[]) => {
            queued.push(() => {
              server.commands.push(name);
              return (run as (...a: unknown[]) => unknown)(...args);
            });
            return tx;
          };
        }
        tx.exec = async () => queued.map((run) => [null, run()] as [Error | null, unknown]);
        return tx;
      },
      async publish(channel: string, payload: string) {
        if (server.failPublish) throw new Error('redis down');
        for (const connection of subscribers.get(channel) ?? [])
          connection.emit('message', channel, payload);
        return subscribers.get(channel)?.size ?? 0;
      },
      async subscribe(channel: string) {
        const set = subscribers.get(channel) ?? new Set<EventEmitter>();
        subscribers.set(channel, set);
        set.add(events);
      },
      async unsubscribe(channel: string) {
        subscribers.get(channel)?.delete(events);
      },
    });
    return client as unknown as Redis;
  }

  return { connect, strings, zsets, ttls, server };
}
