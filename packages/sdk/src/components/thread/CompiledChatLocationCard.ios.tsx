import * as messageMedia from '@oxy.so/bloom/message-media';
import { useTheme } from '@oxy.so/bloom/theme';
import { useMemo, useState } from 'react';
import { NativeModules } from 'react-native';
import { getGemiesBloomHost, type IslandComponent } from '../bloom-island';
import { ChatLocationFallback, type ChatLocationCardProps } from './ChatLocationFallback';

const bloomMedia = messageMedia as typeof messageMedia & {
  useMessageMediaHold?: () => (() => void) | undefined;
};

export function CompiledChatLocationCard(props: ChatLocationCardProps) {
  const Island =
    NativeModules.GemieChatAttachments?.locationVersion === 1 &&
    getGemiesBloomHost({ measureContent: true });
  const useHold = bloomMedia.useMessageMediaHold;
  if (!Island || !useHold) return <ChatLocationFallback {...props} />;
  return <MeasuredLocation {...props} Island={Island} useHold={useHold} />;
}

function MeasuredLocation({
  Island,
  useHold,
  title,
  address,
  accessibilityLabel,
  tone,
  onColor,
  onPress,
}: ChatLocationCardProps & {
  Island: IslandComponent;
  useHold: NonNullable<typeof bloomMedia.useMessageMediaHold>;
}) {
  const theme = useTheme();
  const onHold = useHold();
  const hasHold = Boolean(onHold);
  const [height, setHeight] = useState(100);
  const data = useMemo(() => {
    const { text, textMuted, accent, wash, border } = messageMedia.resolveMessageMediaPaint(
      theme,
      tone,
      onColor,
    );
    return JSON.stringify({
      title,
      address,
      accessibilityLabel,
      mapHeight: 100,
      text,
      textMuted,
      accent,
      wash,
      border,
      hasHold,
    });
  }, [title, address, accessibilityLabel, theme, tone, onColor, hasHold]);
  return (
    <Island
      island="ChatLocation"
      testID="compiled-location"
      measureContent
      props={data}
      themeScheme={theme.isDark ? 'dark' : 'light'}
      style={{ width: 260, maxWidth: '100%', height }}
      onIslandContentSizeChange={({ nativeEvent }) => {
        if (
          nativeEvent.width > 0 &&
          Number.isFinite(nativeEvent.height) &&
          nativeEvent.height >= 100
        )
          setHeight(nativeEvent.height);
      }}
      onIslandEvent={({ nativeEvent }) => {
        if (nativeEvent.name === 'open') onPress();
        if (nativeEvent.name === 'hold') onHold?.();
      }}
    />
  );
}
