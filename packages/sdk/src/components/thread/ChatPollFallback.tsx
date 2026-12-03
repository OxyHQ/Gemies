import { PollMessage } from '@oxy.so/bloom/message-media';
import type { ChatPoll } from '../../runtime/types';

export interface ChatPollCardProps {
  question: string;
  options: ChatPoll['options'];
  tone: 'incoming' | 'outgoing';
  onColor?: string;
  busy: boolean;
  results: boolean;
  undoLabel: string;
  hint: string;
  formatCount: (count: number) => string;
  onVote?: (choice: string | null) => Promise<void>;
}

export function ChatPollFallback({
  question,
  options,
  tone,
  onColor,
  busy,
  results,
  undoLabel,
  hint,
  formatCount,
  onVote,
}: ChatPollCardProps) {
  return (
    <PollMessage
      question={question}
      tone={tone}
      onColor={onColor}
      options={options.map((option) => ({ ...option, selected: option.selected === true }))}
      busy={busy}
      showResults={results}
      onVote={
        onVote && !busy
          ? ([id]) => {
              if (id) void onVote(id);
            }
          : undefined
      }
      onViewResults={undoLabel && onVote ? () => void onVote(null) : undefined}
      viewResultsLabel={undoLabel}
      hintLabel={hint}
      formatVotes={formatCount}
      testID="gemie-poll"
    />
  );
}
