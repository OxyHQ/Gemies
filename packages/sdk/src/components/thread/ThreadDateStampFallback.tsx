import { ChatDateHeader } from '@oxy.so/bloom/chat-screen';

export function ThreadDateStampFallback({ label }: { label: string }) {
  return <ChatDateHeader label={label} placement="inline" />;
}
