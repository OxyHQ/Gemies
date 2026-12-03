import { $react } from '@oxy.so/bloom-language/dom';
import { createContext, useContext } from 'react';
import type { MessageBubbleGroupProps } from './MessageBubbleGroup';
import { MessageBubbleGroup as BloomGroup } from './MessageBubbleGroupDOM.generated';

const SegmentContext = createContext<MessageBubbleGroupProps['children'] | undefined>(undefined);

function Segment({ index }: { index: number }) {
  return useContext(SegmentContext)?.(index) ?? null;
}

// Stable DOM slot for a delivered segment. Markdown, reactions and selection inherit the
// thread's existing providers through Bloom's React interop and can update independently.
const segmentContent = (index: number) => $react(Segment, () => ({ index }));

export function MessageBubbleGroup({ messageId, count, children }: MessageBubbleGroupProps) {
  return (
    <SegmentContext.Provider value={children}>
      <BloomGroup messageId={messageId} count={count} segmentContent={segmentContent} />
    </SegmentContext.Provider>
  );
}
