import { useCallback, useContext, useMemo, useState, useRef, type ContextType } from 'react';
import { View, type LayoutChangeEvent } from 'react-native';
import { copyText } from '../../lib/clipboard';
import { useLabels } from '../../lib/labels';
import { useGemieRuntime } from '../../runtime/config';
import type { Message } from '../../runtime/types';
import { ExchangeRowRenderer } from './ExchangeRowSurface';
import { textExchange } from './exchange-rows';
import { GemieThread, type GemieThreadProps } from './GemieThread';
import { ThreadViewContext } from './MessageBubbleGroup';
import { useMessageSelectionContext } from './message-selection-context';

const noDates = new Map<string, string>();

export function ExchangeThread(props: GemieThreadProps) {
  const Surface = useContext(ThreadViewContext)?.ExchangeRow;
  const eligible =
    props.readOnly &&
    props.focusCursor == null &&
    !props.jumpTo &&
    !props.highlightedId &&
    !props.history?.messages.length;
  return (
    <ExchangeBody key={props.conversationId} {...props} Surface={eligible ? Surface : undefined} />
  );
}

function ExchangeBody({
  Surface,
  ...props
}: GemieThreadProps & {
  Surface?: NonNullable<ContextType<typeof ThreadViewContext>>['ExchangeRow'];
}) {
  const [width, setWidth] = useState(0);
  // If this transcript is already in use when the app-owned chunk arrives, preserve its
  // focus, text selection and open menu. The next transcript can mount the compiled rows.
  const keepRenderer = useRef(false);
  const deferUpgrade = () => {
    if (!Surface || !width) keepRenderer.current = true;
  };
  const { host } = useGemieRuntime();
  const { t } = useLabels();
  const selection = useMessageSelectionContext();
  // A quoted or rich message can refer to any earlier row, which must stay registered with the
  // rich thread's reply navigator. Keep that entire exchange together when this occurs.
  const data = useMemo(
    () => (Surface ? textExchange(props.messages, noDates) : null),
    [Surface, props.messages],
  );
  const rows = useMemo(() => {
    const grouped = new Map<string, NonNullable<typeof data>['rows']>();
    if (!data) return grouped;
    for (const row of data.rows) {
      const part = data.parts.get(row.id);
      if (!part) continue;
      const group = grouped.get(part.messageId);
      if (group) group.push(row);
      else grouped.set(part.messageId, [row]);
    }
    return grouped;
  }, [data]);
  const onLayout = useCallback(
    (event: LayoutChangeEvent) => setWidth(event.nativeEvent.layout.width),
    [],
  );
  const render = useCallback(
    (message: Message, continuesAuthor: boolean) => {
      if (keepRenderer.current || !Surface || !width || !data || !selection) return null;
      const group = rows.get(message.id);
      if (!group) return null;
      const selecting = selection.parts.size > 0;
      const inner = Math.min(768, width) - 32 - (selecting ? 32 : 0);
      const maxBubbleWidth = Math.max(25, Math.min(inner * 0.8, inner - (selecting ? 0 : 52)));
      return group.map((row, index) => {
        const part = data.parts.get(row.id);
        if (!part) return null;
        const copy = data.copyByRow.get(row.id);
        const continues = index > 0 || continuesAuthor;
        return (
          <Surface
            key={row.id}
            row={{
              ...row,
              continues,
              author: row.mine || continues ? '' : (message.agentInfo?.name ?? ''),
            }}
            agent={message.agentInfo}
            maxBubbleWidth={maxBubbleWidth}
            selecting={selecting}
            selected={selection.parts.has(row.id)}
            onAuthor={props.onOpenDirectChat ?? host.openDirectChat}
            onCopy={
              copy
                ? () => {
                    void copyText(copy, t);
                  }
                : undefined
            }
            onSelect={() => selection.toggle(part)}
          />
        );
      });
    },
    [data, rows, width, Surface, selection, t, host.openDirectChat, props.onOpenDirectChat],
  );
  return (
    <View onLayout={onLayout} style={{ flex: 1 }}>
      <div
        style={{ display: 'contents' }}
        onFocusCapture={deferUpgrade}
        onPointerDownCapture={deferUpgrade}
      >
        <ExchangeRowRenderer.Provider value={render}>
          <GemieThread {...props} />
        </ExchangeRowRenderer.Provider>
      </div>
    </View>
  );
}
