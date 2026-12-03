import { resolveMessageMediaPaint, useMessageMediaHold } from '@oxy.so/bloom/message-media';
import { useTheme } from '@oxy.so/bloom/theme';
import { useMemo, useState } from 'react';
import {
  type NativeSyntheticEvent,
  requireNativeComponent,
  UIManager,
  type ViewProps,
} from 'react-native';
import { ChatLocationFallback, type ChatLocationCardProps } from './ChatLocationFallback';

interface HostProps extends ViewProps {
  title: string;
  address: string;
  mapLabel: string;
  paint: string;
  canHold: boolean;
  onPlaceHold?: () => void;
  onPlaceOpen: () => void;
  onPlaceSize: (event: NativeSyntheticEvent<{ height: number }>) => void;
}

type PlaceView = ReturnType<typeof requireNativeComponent<HostProps>>;
let host: PlaceView | null | undefined;

export function ChatLocationCard(props: ChatLocationCardProps) {
  if (host === undefined) {
    host =
      typeof useMessageMediaHold === 'function' &&
      UIManager.hasViewManagerConfig('GemiesChatLocation')
        ? requireNativeComponent<HostProps>('GemiesChatLocation')
        : null;
  }
  return host ? <NativePlace {...props} HostView={host} /> : <ChatLocationFallback {...props} />;
}

function NativePlace({
  title,
  address,
  accessibilityLabel,
  tone,
  onColor,
  onPress,
  HostView,
}: ChatLocationCardProps & { HostView: PlaceView }) {
  const theme = useTheme();
  const onHold = useMessageMediaHold();
  const paint = useMemo(() => {
    const { text, textMuted, accent, wash, border } = resolveMessageMediaPaint(
      theme,
      tone,
      onColor,
    );
    return JSON.stringify({ text, textMuted, accent, wash, border });
  }, [theme, tone, onColor]);
  const [height, setHeight] = useState(100 + (title ? 28 : address ? 8 : 0) + (address ? 18 : 0));
  return (
    <HostView
      title={title}
      address={address}
      mapLabel={accessibilityLabel}
      paint={paint}
      canHold={onHold !== undefined}
      onPlaceHold={onHold}
      onPlaceOpen={onPress}
      onPlaceSize={({ nativeEvent }) => setHeight(nativeEvent.height)}
      style={{ width: 260, maxWidth: '100%', height }}
      testID="gemie-location"
    />
  );
}
