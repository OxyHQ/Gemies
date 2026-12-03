import { resolveMessageMediaPaint, useMessageMediaHold } from '@oxy.so/bloom/message-media';
import { useTheme } from '@oxy.so/bloom/theme';
import { useMemo, useState } from 'react';
import {
  type NativeSyntheticEvent,
  requireNativeComponent,
  UIManager,
  type ViewProps,
} from 'react-native';
import { ChatPollFallback, type ChatPollCardProps } from './ChatPollFallback';
import { ballot } from './chat-poll-presentation';

interface NativeProps extends ViewProps {
  ballot: string;
  paint: string;
  canHold: boolean;
  onPollHold?: () => void;
  onPollVote(event: NativeSyntheticEvent<{ optionId: string | null }>): void;
  onPollSize(event: NativeSyntheticEvent<{ height: number }>): void;
}
type BallotView = ReturnType<typeof requireNativeComponent<NativeProps>>;
let host: BallotView | null | undefined;

export function ChatPollCard(props: ChatPollCardProps) {
  if (host === undefined) {
    host =
      typeof useMessageMediaHold === 'function' && UIManager.hasViewManagerConfig('GemiesChatPoll')
        ? requireNativeComponent<NativeProps>('GemiesChatPoll')
        : null;
  }
  return host ? <NativePoll {...props} Host={host} /> : <ChatPollFallback {...props} />;
}

function NativePoll({ Host, ...props }: ChatPollCardProps & { Host: BallotView }) {
  const theme = useTheme();
  const onHold = useMessageMediaHold();
  const paint = useMemo(() => {
    const { text, textMuted, rail, accent, onAccent, wash } = resolveMessageMediaPaint(
      theme,
      props.tone,
      props.onColor,
    );
    return JSON.stringify({ text, textMuted, rail, accent, onAccent, wash });
  }, [theme, props.tone, props.onColor]);
  const [height, setHeight] = useState(52 + props.options.length * 36);
  return (
    <Host
      ballot={JSON.stringify(ballot(props))}
      paint={paint}
      canHold={onHold !== undefined}
      onPollHold={onHold}
      onPollVote={({ nativeEvent }) => {
        if (props.busy || !props.onVote) return;
        const { optionId } = nativeEvent;
        if (
          optionId === null
            ? props.results && props.undoLabel
            : !props.results && props.options.some((o) => o.id === optionId)
        ) {
          void props.onVote(optionId);
        }
      }}
      onPollSize={({ nativeEvent }) => setHeight(nativeEvent.height)}
      style={{ width: 260, maxWidth: '100%', height }}
      testID="gemie-poll"
    />
  );
}
