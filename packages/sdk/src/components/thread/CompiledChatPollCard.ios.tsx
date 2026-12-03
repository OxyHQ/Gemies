import * as media from '@oxy.so/bloom/message-media';
import { useTheme } from '@oxy.so/bloom/theme';
import { useState } from 'react';
import { NativeModules } from 'react-native';
import { getGemiesBloomHost, type IslandComponent } from '../bloom-island';
import { ChatPollFallback, type ChatPollCardProps } from './ChatPollFallback';
import { ballot } from './chat-poll-presentation';

const bloomMedia = media as typeof media & { useMessageMediaHold?: () => (() => void) | undefined };

export function CompiledChatPollCard(props: ChatPollCardProps) {
  const Island =
    NativeModules.GemieChatAttachments?.pollVersion === 1 &&
    getGemiesBloomHost({ measureContent: true });
  const useHold = bloomMedia.useMessageMediaHold;
  if (
    !Island ||
    !useHold ||
    !props.options.length ||
    new Set(props.options.map((option) => option.id)).size !== props.options.length
  ) {
    return <ChatPollFallback {...props} />;
  }
  return <MeasuredPoll {...props} Island={Island} useHold={useHold} />;
}

function MeasuredPoll({
  Island,
  useHold,
  ...props
}: ChatPollCardProps & {
  Island: IslandComponent;
  useHold: NonNullable<typeof bloomMedia.useMessageMediaHold>;
}) {
  const theme = useTheme();
  const hold = useHold();
  const { text, textMuted, rail, accent, onAccent, wash } = media.resolveMessageMediaPaint(
    theme,
    props.tone,
    props.onColor,
  );
  const [height, setHeight] = useState(52 + props.options.length * 36);
  return (
    <Island
      island="ChatPoll"
      measureContent
      testID="compiled-poll"
      themeScheme={theme.isDark ? 'dark' : 'light'}
      props={JSON.stringify({
        ...ballot(props),
        text,
        textMuted,
        rail,
        accent,
        onAccent,
        wash,
        hasHold: Boolean(hold),
      })}
      style={{ width: 260, maxWidth: '100%', height }}
      onIslandContentSizeChange={({ nativeEvent }) => {
        if (
          nativeEvent.width > 0 &&
          Number.isFinite(nativeEvent.height) &&
          nativeEvent.height > 0
        ) {
          setHeight(nativeEvent.height);
        }
      }}
      onIslandEvent={({ nativeEvent }) => {
        if (nativeEvent.name === 'hold') {
          hold?.();
          return;
        }
        if (nativeEvent.name !== 'vote' || props.busy || !props.onVote) return;
        const id: unknown = JSON.parse(nativeEvent.payload);
        if (id === null && props.results && props.undoLabel) void props.onVote(null);
        if (
          typeof id === 'string' &&
          !props.results &&
          props.options.some((option) => option.id === id)
        )
          void props.onVote(id);
      }}
    />
  );
}
