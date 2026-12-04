import {
  createContext,
  Fragment,
  type ComponentType,
  type PropsWithChildren,
  type ReactNode,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
} from 'react';

import type { ExchangeRowSurfaceProps } from './ExchangeRowSurface';
import type { ChatContactCardProps } from './ChatContactFallback';
import type { ChatPollCardProps } from './ChatPollFallback';
import type { ChatLocationCardProps } from './ChatLocationFallback';

export interface MessageBubbleGroupProps {
  messageId: string;
  count: number;
  children: (index: number) => ReactNode;
}

type Surface = ComponentType<MessageBubbleGroupProps>;
type Views = {
  ChatTranscript?: ComponentType<{ label: string }>;
  MessageBubbleGroup: Surface;
  ChatLocation?: ComponentType<ChatLocationCardProps>;
  ExchangeRow?: ComponentType<ExchangeRowSurfaceProps>;
  ChatContact?: ComponentType<ChatContactCardProps>;
  ChatPoll?: ComponentType<ChatPollCardProps>;
};

/** Shared with the composer, so loading either surface prepares both for the next conversation. */
export function createBubbleGroupSource<T extends Views>(fetchViews: () => Promise<T>) {
  let ready: T | undefined;
  let pending: Promise<T> | undefined;
  const listeners = new Set<() => void>();
  return {
    getSnapshot: () => ready?.MessageBubbleGroup,
    getViewsSnapshot: () => ready,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    load() {
      pending ??= fetchViews().then(
        (views) => {
          ready = views;
          for (const listener of listeners) listener();
          return views;
        },
        (error: unknown) => {
          pending = undefined;
          throw error;
        },
      );
      return pending;
    },
  };
}

const SourceContext = createContext<ReturnType<typeof createBubbleGroupSource> | undefined>(
  undefined,
);
export const MessageBubbleGroupDOMProvider = SourceContext.Provider;
export const ThreadViewContext = createContext<Views | undefined>(undefined);

const noView = () => undefined;
const noSubscription = () => () => {};

/** The app owns the lazy chunk. The thread loads it once for all its mounted turns. */
export function ThreadBubbleGroups({ children, enabled }: PropsWithChildren<{ enabled: boolean }>) {
  const provided = useContext(SourceContext);
  const source = enabled ? provided : undefined;
  const view = useSyncExternalStore(
    source?.subscribe ?? noSubscription,
    source?.getViewsSnapshot ?? noView,
    noView,
  );
  useEffect(() => {
    // On an unavailable offline chunk the existing renderer stays interactive.
    if (source && !view) void source.load().catch(() => {});
  }, [source, view]);
  return <ThreadViewContext.Provider value={view}>{children}</ThreadViewContext.Provider>;
}

export function MessageBubbleGroup(props: MessageBubbleGroupProps) {
  const available = useContext(ThreadViewContext)?.MessageBubbleGroup;
  // This component mounts on the first delivered segment. Keep its tree throughout a turn,
  // including when a slower chunk arrives while focus, selection or an entrance is in progress.
  const [Surface] = useState(() => available);
  if (Surface) return <Surface {...props} />;
  return Array.from({ length: props.count }, (_, index) => (
    // biome-ignore lint/suspicious/noArrayIndexKey: Stream segments are append-only, and two can have identical text.
    <Fragment key={`${props.messageId}-bubble-${index}`}>{props.children(index)}</Fragment>
  ));
}
