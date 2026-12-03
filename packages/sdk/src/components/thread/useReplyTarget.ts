import type { AiChatThreadHandle } from '@oxy.so/bloom/ai-chat';
import { usePrefersReducedMotion } from '@oxy.so/bloom/hooks';
import {
  type ComponentRef,
  type RefObject,
  type Ref,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import type { View } from 'react-native';
import type { MessageReply } from '../../runtime/types';

type MeasuredView = ComponentRef<typeof View>;
interface ReplyNavigation {
  listRef: RefObject<MeasuredView | null>;
  openReply: (reply: MessageReply) => void;
  navigating: boolean;
  targetProps: (id: string) => {
    targetRef?: Ref<MeasuredView>;
    targetSegment?: number;
    highlightTarget?: boolean;
  };
}

const ARRIVAL_TOLERANCE = 2;
const MARK_DURATION = 1050;

/** Jump to an original segment with the platform scroller, then mark it when it actually arrives. */
export function useReplyTarget(
  threadRef: RefObject<AiChatThreadHandle | null>,
  revealMessage?: (id: string) => void,
  conversationId?: string,
): ReplyNavigation {
  const reduced = usePrefersReducedMotion();
  const listRef = useRef<MeasuredView>(null);
  const [request, setTarget] = useState<{
    reply: MessageReply;
    id: number;
    conversationId?: string;
  } | null>(null);
  const target = request?.conversationId === conversationId ? request : null;
  const [landed, setLanded] = useState(0);
  const serial = useRef(0);
  const moving = useRef<AiChatThreadHandle | null>(null);
  const openReply = useCallback(
    (reply: MessageReply) => {
      const id = ++serial.current;
      const previous = moving.current;
      const position = previous?.getScrollPosition?.();
      if (previous && position) {
        // Stop the previous native animation at its current position while the next target mounts.
        previous.scrollToOffset({ offset: position.offset, animated: false });
      }
      moving.current = null;
      revealMessage?.(reply.messageId);
      setTarget({ reply, id, conversationId });
    },
    [revealMessage, conversationId],
  );

  useEffect(() => {
    if (!target) return;
    // A deletion or an interrupted window load can remove the target before the view ref attaches.
    const timeout = setTimeout(() => {
      if (serial.current === target.id) setTarget(null);
    }, 5000);
    return () => clearTimeout(timeout);
  }, [target]);

  const focus = useCallback(
    (node: MeasuredView | null) => {
      const handle = threadRef.current;
      if (!node || !target || !handle) return;
      let mounted = true;
      let frame = 0;
      let clear: ReturnType<typeof setTimeout> | undefined;
      const current = () => mounted && serial.current === target.id;
      const finish = () => {
        if (current()) setTarget(null);
      };
      const mark = () => {
        if (!current()) return;
        moving.current = null;
        setLanded(target.id);
        clear = setTimeout(finish, MARK_DURATION);
      };
      const started = Date.now();
      const measure = () => {
        if (!current() || !listRef.current) return;
        // Let the thread compensate a prepended window before it starts its smooth scroll.
        if (handle.getScrollPosition?.().awaitingPrepend && Date.now() - started < 400) {
          frame = requestAnimationFrame(measure);
          return;
        }
        const scrollTo = (destination: number) => {
          if (!current()) return;
          moving.current = reduced ? null : handle;
          handle.scrollToOffset({ offset: destination, animated: !reduced });
          const afterScroll = () => {
            if (!current()) return;
            const position = handle.getScrollPosition?.();
            if (
              !position ||
              Math.abs(position.offset - Math.min(position.maxOffset, destination)) <=
                ARRIVAL_TOLERANCE
            ) {
              mark();
            } else if (Date.now() - started < 3500) {
              frame = requestAnimationFrame(afterScroll);
            } else {
              // A drag may interrupt native smoothing. Leave the reader there.
              finish();
            }
          };
          frame = requestAnimationFrame(afterScroll);
        };
        if (handle.measureTargetOffset) {
          handle.measureTargetOffset(node, scrollTo, finish);
        } else {
          // Hosts on earlier Bloom releases expose only an absolute-offset scroller.
          node.measureLayout(listRef.current, (_x, y) => scrollTo(Math.max(0, y)), finish);
        }
      };
      frame = requestAnimationFrame(measure);
      return () => {
        mounted = false;
        if (serial.current === target.id) moving.current = null;
        cancelAnimationFrame(frame);
        clearTimeout(clear);
      };
    },
    [target, reduced, threadRef],
  );

  const targetProps = (id: string) =>
    target?.reply.messageId === id
      ? {
          targetRef: focus,
          targetSegment: target.reply.segmentIndex,
          highlightTarget: landed === target.id,
        }
      : {};
  return { listRef, openReply, targetProps, navigating: target !== null && landed !== target.id };
}
