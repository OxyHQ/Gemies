import * as avatars from '@oxy.so/bloom/avatar';
import * as media from '@oxy.so/bloom/message-media';
import { useTheme } from '@oxy.so/bloom/theme';
import { useMemo, useState } from 'react';
import { NativeModules } from 'react-native';
import { getGemiesBloomHost, type IslandComponent } from '../bloom-island';
import { ChatContactFallback, type ChatContactCardProps } from './ChatContactFallback';

const getInitials = (avatars as typeof avatars & { getInitials?: (name: string) => string })
  .getInitials;
const useHold = (media as typeof media & { useMessageMediaHold?: () => (() => void) | undefined })
  .useMessageMediaHold;

export function CompiledChatContactCard(props: ChatContactCardProps) {
  const Island =
    NativeModules.GemieChatAttachments?.contactVersion === 1 &&
    getGemiesBloomHost({ measureContent: true });
  if (!Island || !getInitials || !useHold) return <ChatContactFallback {...props} />;
  return (
    <MeasuredContact
      {...props}
      Island={Island}
      initials={getInitials(props.name)}
      useMessageHold={useHold}
    />
  );
}

function MeasuredContact({
  Island,
  initials,
  useMessageHold,
  ...props
}: ChatContactCardProps & {
  Island: IslandComponent;
  initials: string;
  useMessageHold: NonNullable<typeof useHold>;
}) {
  const theme = useTheme();
  const hold = useMessageHold();
  const hasHold = Boolean(hold);
  const canCall = Boolean(props.onCall);
  const canEmail = Boolean(props.onEmail);
  const [height, setHeight] = useState(canCall || canEmail ? 88 : 44);
  const data = useMemo(() => {
    const { text, textMuted, accent, wash } = media.resolveMessageMediaPaint(
      theme,
      props.tone,
      props.onColor,
    );
    const tint = avatars.resolveAvatarTint(theme, 'neutral');
    return JSON.stringify({
      name: props.name,
      detail: props.detail,
      accessibilityLabel: props.accessibilityLabel,
      initials,
      call: canCall ? props.callLabel : null,
      email: canEmail ? props.emailLabel : null,
      hasHold,
      text,
      textMuted,
      accent,
      wash,
      avatarBackground: tint.background,
      avatarForeground: tint.foreground,
    });
  }, [
    props.name,
    props.detail,
    props.accessibilityLabel,
    props.tone,
    props.onColor,
    props.callLabel,
    props.emailLabel,
    initials,
    hasHold,
    canCall,
    canEmail,
    theme,
  ]);
  return (
    <Island
      island="ChatContact"
      testID="compiled-contact"
      measureContent
      props={data}
      themeScheme={theme.isDark ? 'dark' : 'light'}
      style={{ width: 260, maxWidth: '100%', height }}
      onIslandContentSizeChange={({ nativeEvent }) => {
        if (nativeEvent.width > 0 && Number.isFinite(nativeEvent.height) && nativeEvent.height > 0)
          setHeight(nativeEvent.height);
      }}
      onIslandEvent={({ nativeEvent }) => {
        if (nativeEvent.name === 'call') props.onCall?.();
        if (nativeEvent.name === 'email') props.onEmail?.();
        if (nativeEvent.name === 'hold') hold?.();
      }}
    />
  );
}
