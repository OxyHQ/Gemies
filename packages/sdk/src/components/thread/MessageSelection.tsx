import { ChatHeader } from '@oxy.so/bloom/chat-screen';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { BackHandler, Platform } from 'react-native';
import { copyText } from '../../lib/clipboard';
import { useLabels } from '../../lib/labels';
import type { Message } from '../../runtime/types';
import { useTimelineShape } from '../../hooks/useTimelineWindow';

import { type BubblePart, type Selection, selectionKey } from './message-selection-context';

const NONE = new Map<string, BubblePart>();
const NO_HISTORY: readonly Message[] = [];

export function useMessageSelection(
  scope: string | undefined,
  messages: readonly Message[],
  history: readonly Message[] = NO_HISTORY,
): Selection {
  const { t } = useLabels();
  const [state, setState] = useState({ scope, parts: NONE });
  const parts = state.scope === scope ? state.parts : NONE;
  const active = parts.size > 0;
  const live = useTimelineShape(active ? messages : NO_HISTORY);
  const earlier = useTimelineShape(active ? history : NO_HISTORY);
  const clear = useCallback(
    () => setState((prev) => (prev.parts.size ? { scope, parts: NONE } : prev)),
    [scope],
  );
  const toggle = useCallback(
    (part: BubblePart) => {
      setState((prev) => {
        const next = new Map(prev.scope === scope ? prev.parts : NONE);
        const key = selectionKey(part);
        if (!next.delete(key)) next.set(key, part);
        return { scope, parts: next };
      });
    },
    [scope],
  );

  // Read the order from the whole current transcript, including previously loaded pages.
  // Scrolling a bubble out of the window or selecting in reverse never changes copy order.
  const ordered = useMemo(() => {
    if (!parts.size) return [];
    const positions = new Map([...earlier, ...live].map((message, index) => [message.id, index]));
    return [...parts.values()]
      .flatMap((part) => {
        const position = positions.get(part.messageId);
        return position === undefined ? [] : [{ position, part }];
      })
      .sort((a, b) => a.position - b.position || a.part.index - b.part.index)
      .map(({ part }) => part);
  }, [live, earlier, parts]);
  useEffect(() => {
    if (state.scope === scope && ordered.length === parts.size) return;
    setState({ scope, parts: new Map(ordered.map((part) => [selectionKey(part), part])) });
  }, [state.scope, scope, ordered, parts]);

  useEffect(() => {
    if (!active) return;
    if (Platform.OS === 'android') {
      const handler = BackHandler.addEventListener('hardwareBackPress', () => {
        clear();
        return true;
      });
      return () => handler.remove();
    }
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      event.preventDefault();
      clear();
    };
    document.addEventListener('keydown', handleEscape);
    return () => document.removeEventListener('keydown', handleEscape);
  }, [active, clear]);

  const copy = useMemo(() => {
    const text = ordered
      .map((part) => part.text)
      .filter(Boolean)
      .join('\n');
    if (!text) return undefined;
    return () => {
      void copyText(text, t).then((success) => {
        if (success) setState((prev) => (prev.parts === parts ? { scope, parts: NONE } : prev));
      });
    };
  }, [ordered, parts, scope, t]);
  return useMemo(() => ({ parts, toggle, clear, copy }), [parts, toggle, clear, copy]);
}

export function MessageSelectionHeader({ selection }: { selection: Selection }) {
  const { t } = useLabels();
  return (
    <ChatHeader
      title=""
      selectionCount={selection.parts.size}
      onClearSelection={selection.clear}
      clearSelectionLabel={t('chat.cancelMessageSelection')}
      formatSelectionCount={(count) => t('chat.selectedMessages', { count })}
      onCopy={selection.copy}
      copyLabel={t('chat.copySelectedMessages')}
      divider={false}
      testID="gemie-message-selection"
    />
  );
}
