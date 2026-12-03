import { getInitials, resolveAvatarTint } from '@oxy.so/bloom/avatar';
import { resolveMessageMediaPaint, useMessageMediaHold } from '@oxy.so/bloom/message-media';
import { useTheme } from '@oxy.so/bloom/theme';
import { useMemo, useState } from 'react';
import {
  requireNativeComponent,
  UIManager,
  type NativeSyntheticEvent,
  type ViewProps,
} from 'react-native';
import { ChatContactFallback, type ChatContactCardProps } from './ChatContactFallback';

interface NativeProps extends ViewProps {
  contact: string;
  paint: string;
  canHold: boolean;
  onContactPress(event: NativeSyntheticEvent<{ action: 'call' | 'email' }>): void;
  onContactHold?: () => void;
  onContactSize(event: NativeSyntheticEvent<{ height: number }>): void;
}
type ContactView = ReturnType<typeof requireNativeComponent<NativeProps>>;
let host: ContactView | null | undefined;

export function ChatContactCard(props: ChatContactCardProps) {
  if (host === undefined) {
    host =
      typeof getInitials === 'function' &&
      typeof useMessageMediaHold === 'function' &&
      UIManager.hasViewManagerConfig('GemiesChatContact')
        ? requireNativeComponent<NativeProps>('GemiesChatContact')
        : null;
  }
  return host ? <NativeContact {...props} Host={host} /> : <ChatContactFallback {...props} />;
}

function NativeContact({ Host, ...props }: ChatContactCardProps & { Host: ContactView }) {
  const theme = useTheme();
  const onHold = useMessageMediaHold();
  const paint = useMemo(() => {
    const { text, textMuted, wash, washStrong, accent } = resolveMessageMediaPaint(
      theme,
      props.tone,
      props.onColor,
    );
    const tint = resolveAvatarTint(theme, 'neutral');
    return JSON.stringify({
      text,
      textMuted,
      wash,
      washStrong,
      accent,
      avatarNeutral: tint.background,
      avatarNeutralForeground: tint.foreground,
    });
  }, [theme, props.tone, props.onColor]);
  const contact = JSON.stringify({
    name: props.name,
    initials: getInitials(props.name),
    detail: props.detail,
    accessibilityLabel: props.accessibilityLabel,
    call: props.onCall ? props.callLabel : undefined,
    email: props.onEmail ? props.emailLabel : undefined,
  });
  const [height, setHeight] = useState(props.onCall || props.onEmail ? 88 : 44);
  return (
    <Host
      contact={contact}
      paint={paint}
      canHold={!!onHold}
      onContactHold={onHold}
      onContactPress={({ nativeEvent }) => {
        if (nativeEvent.action === 'call') props.onCall?.();
        else if (nativeEvent.action === 'email') props.onEmail?.();
      }}
      onContactSize={({ nativeEvent }) => setHeight(nativeEvent.height)}
      style={{ width: 260, maxWidth: '100%', height }}
      testID="gemie-contact"
    />
  );
}
