import { LocationMessage } from '@oxy.so/bloom/message-media';

export interface ChatLocationCardProps {
  title: string;
  address: string;
  accessibilityLabel: string;
  tone: 'incoming' | 'outgoing';
  onColor?: string;
  onPress: () => void;
}

export function ChatLocationFallback(props: ChatLocationCardProps) {
  return <LocationMessage {...props} mapHeight={100} testID="gemie-location" />;
}
