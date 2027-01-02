/**
 * The realtime connection in React (`docs/realtime.mdx`).
 *
 * {@link GemieRealtimeProvider} is mounted by `GemieRuntimeProvider`: it holds the signed-in
 * account's connection to the runtime's API and keeps the account's store and the activity store
 * in step with it. Everything else only listens: {@link useRealtimeEvent} for a type,
 * {@link useRealtimeTopic} for an agent run, {@link useConversationActivity} for "typing…".
 */

import { useStore } from '@oxy.so/bloom-data';
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useGemieSession } from '../runtime/session';
import { useRealtimeActivityStore } from './activity';
import { attachRealtimeStore } from './store';
import { acquireRealtime, type RealtimeConnection, type RealtimeListener } from './connection';
import type { RealtimeActivity, RealtimeFrame, RealtimeSignalType, RealtimeType } from './contract';

interface RealtimeHold {
  readonly apiUrl: string;
  readonly connection: RealtimeConnection | null;
}

const RealtimeContext = createContext<RealtimeHold | null>(null);

/** Hold the signed-in account's connection to `apiUrl`; `null` while signed out. */
function useHeldConnection(apiUrl: string, enabled: boolean): RealtimeConnection | null {
  const { oxyServices, user, canUsePrivateApi } = useGemieSession();
  const account = enabled && canUsePrivateApi ? (user?.id ?? null) : null;
  const [connection, setConnection] = useState<RealtimeConnection | null>(null);
  // The connection is the account's: a new services object for the same account does not open
  // another one (read when the connection is opened).
  const servicesRef = useRef(oxyServices);
  servicesRef.current = oxyServices;

  useEffect(() => {
    if (!account) {
      setConnection(null);
      return;
    }
    // The API's own token, refreshed by Oxy when it is due — never a captured one.
    const linked = servicesRef.current.createLinkedClient({ baseURL: apiUrl });
    const held = acquireRealtime(apiUrl, account, () => linked.getAccessToken(apiUrl));
    setConnection(held.connection);
    return () => {
      held.release();
      linked.dispose();
      setConnection(null);
    };
  }, [apiUrl, account]);

  return connection;
}

const activityHolders = new WeakMap<RealtimeConnection, { refs: number; detach: () => void }>();

/** Feed a connection's `activity` frames into the store, once per connection. */
function attachActivity(connection: RealtimeConnection): () => void {
  const existing = activityHolders.get(connection);
  if (existing) existing.refs++;
  else {
    const store = useRealtimeActivityStore.getState;
    const offFrames = connection.on('activity', (frame) =>
      store().apply(frame.data as RealtimeActivity),
    );
    // What happened while away is unknown: a stale "typing…" is worse than none.
    const offStatus = connection.onStatus((connected) => {
      if (!connected) store().clear();
    });
    activityHolders.set(connection, {
      refs: 1,
      detach: () => {
        offFrames();
        offStatus();
        store().clear();
      },
    });
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const entry = activityHolders.get(connection);
    if (!entry || --entry.refs > 0) return;
    entry.detach();
    activityHolders.delete(connection);
  };
}

/**
 * Mounted by `GemieRuntimeProvider`: the account's connection for everything below, wired into the
 * account's store and the activity store. A nested provider on the same API shares its parent's.
 */
export function GemieRealtimeProvider({
  apiUrl,
  enabled = true,
  children,
}: {
  apiUrl: string;
  /** `false` opens no connection and hides an outer one: a support chat has no realtime. */
  enabled?: boolean;
  children: ReactNode;
}) {
  const parent = useContext(RealtimeContext);
  const inherited = enabled && parent !== null && parent.apiUrl === apiUrl;
  const connection = useHeldConnection(apiUrl, enabled && !inherited);
  // The store is the signed-in account's: a switch re-attaches the connection to the next one.
  const store = useStore();
  useEffect(() => {
    if (inherited || !connection) return;
    const detachStore = attachRealtimeStore(connection, store);
    const detachActivity = attachActivity(connection);
    return () => {
      detachStore();
      detachActivity();
    };
  }, [inherited, connection, store]);
  const value = useMemo<RealtimeHold>(
    () => (inherited && parent ? parent : { apiUrl, connection }),
    [inherited, parent, apiUrl, connection],
  );
  return <RealtimeContext.Provider value={value}>{children}</RealtimeContext.Provider>;
}

/** The account's realtime connection, or `null` while signed out or outside a runtime provider. */
export function useGemieRealtime(): RealtimeConnection | null {
  return useContext(RealtimeContext)?.connection ?? null;
}

/** Call `handler` for every frame of `type` while mounted (the latest `handler`, without resubscribing). */
export function useRealtimeEvent<T extends RealtimeType | '*'>(
  type: T,
  handler: (frame: RealtimeFrame) => void,
): void {
  const connection = useGemieRealtime();
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => {
    if (!connection) return;
    const listener: RealtimeListener = (frame) => ref.current(frame);
    return connection.on(type, listener);
  }, [connection, type]);
}

/** Call `handler` when the client must reload what it shows (its cursor fell out of the log). */
export function useRealtimeReset(handler: () => void): void {
  const connection = useGemieRealtime();
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => {
    if (!connection) return;
    return connection.onReset(() => ref.current());
  }, [connection]);
}

/**
 * Follow a topic (`agent:<id>`, `agent-session:<id>`, `step-output:<conversation>:<call>`) while
 * mounted, and hear its frames of one `type` (an agent run's detail by default). The server checks
 * the person may; a refused topic simply never speaks. A `null` topic follows nothing: that is how
 * a caller says "not now", and the subscription is released.
 */
export function useRealtimeTopic(
  topic: string | null,
  handler: (frame: RealtimeFrame) => void,
  type: RealtimeSignalType = 'agent.activity',
): void {
  const connection = useGemieRealtime();
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => {
    if (!connection || !topic) return;
    const release = connection.follow(topic);
    const off = connection.on(type, (frame) => {
      if (frame.topic === topic) ref.current(frame);
    });
    return () => {
      off();
      release();
    };
  }, [connection, topic, type]);
}

/**
 * Hear the account's `activity` where no runtime provider holds the connection — an "Ask Alia"
 * button an app draws on its own (`useGemieActivity`). Inside a provider it does nothing: the
 * provider already feeds the store.
 */
export function useRealtimeActivityFeed(apiUrl: string): void {
  const inherited = useContext(RealtimeContext) !== null;
  const connection = useHeldConnection(apiUrl, !inherited);
  useEffect(() => {
    if (!connection) return;
    return attachActivity(connection);
  }, [connection]);
}
