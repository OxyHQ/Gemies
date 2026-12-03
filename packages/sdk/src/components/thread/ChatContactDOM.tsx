import { $react, m$onLongPress } from '@oxy.so/bloom-language/dom';
import { $reactView } from '@oxy.so/bloom-language/dom/react';
import { Avatar, getInitials } from '@oxy.so/bloom/avatar';
import {
  createDOMContactAction,
  resolveMessageMediaPaint,
  useMessageMediaHold,
} from '@oxy.so/bloom/message-media';
import { useTheme } from '@oxy.so/bloom/theme';
import { ChatContact as ContactSurface, ChatContactAction } from './ChatContactDOM.generated';
import { ChatContactFallback, type ChatContactCardProps } from './ChatContactFallback';

const Contact = $reactView(ContactSurface);
export function ChatContact(props: ChatContactCardProps) {
  if (
    typeof getInitials !== 'function' ||
    typeof createDOMContactAction !== 'function' ||
    typeof useMessageMediaHold !== 'function' ||
    typeof m$onLongPress !== 'function'
  ) {
    return <ChatContactFallback {...props} />;
  }
  return <CompiledContact {...props} />;
}

function CompiledContact(props: ChatContactCardProps) {
  const onHold = useMessageMediaHold();
  const paint = resolveMessageMediaPaint(useTheme(), props.tone, props.onColor);
  const initials = getInitials(props.name);
  return (
    <div
      role="group"
      aria-label={props.accessibilityLabel}
      style={{ width: 260, maxWidth: '100%' }}
      data-testid="gemie-contact"
    >
      <Contact
        name={props.name}
        detail={props.detail}
        textColor={paint.text}
        mutedColor={paint.textMuted}
        hasCall={!!props.onCall}
        hasEmail={!!props.onEmail}
        avatar={() => $react(Avatar, () => ({ name: props.name, initials, size: 44 }))}
        action={(kind) => {
          const isCall = kind === 'call';
          const button = createDOMContactAction(paint);
          button.dataset.testid = isCall ? 'gemie-contact-message' : 'gemie-contact-add';
          button.onclick = (event) => {
            event.stopPropagation();
            (isCall ? props.onCall : props.onEmail)?.();
          };
          button.append(
            ChatContactAction({
              label: isCall ? props.callLabel : props.emailLabel,
              color: isCall ? paint.accent : paint.text,
            }),
          );
          return m$onLongPress(button, onHold);
        }}
      />
    </div>
  );
}
