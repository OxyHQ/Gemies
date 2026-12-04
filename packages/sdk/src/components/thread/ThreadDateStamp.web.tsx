import { useContext } from 'react';
import { ThreadViewContext } from './MessageBubbleGroup';
import { ThreadDateStampFallback } from './ThreadDateStampFallback';

export function ThreadDateStamp({ label }: { label: string }) {
  const Stamp = useContext(ThreadViewContext)?.ChatTranscript ?? ThreadDateStampFallback;
  return <Stamp label={label} />;
}
