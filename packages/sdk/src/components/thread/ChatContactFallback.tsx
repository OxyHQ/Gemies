import { ContactMessage } from '@oxy.so/bloom/message-media';

export interface ChatContactCardProps {
  name: string;
  detail: string;
  accessibilityLabel: string;
  callLabel: string;
  emailLabel: string;
  tone: 'incoming' | 'outgoing';
  onColor?: string;
  onCall?: () => void;
  onEmail?: () => void;
}

export function ChatContactFallback({
  callLabel,
  emailLabel,
  onCall,
  onEmail,
  ...contact
}: ChatContactCardProps) {
  return (
    <ContactMessage
      {...contact}
      messageLabel={callLabel}
      addLabel={emailLabel}
      onMessage={onCall}
      onAdd={onEmail}
      testID="gemie-contact"
    />
  );
}
