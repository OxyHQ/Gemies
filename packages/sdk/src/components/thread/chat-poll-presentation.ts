import { pollPercentages } from '@oxy.so/bloom/message-media';
import type { ChatPollCardProps } from './ChatPollFallback';

export function ballot(props: ChatPollCardProps) {
  const votes = props.options.map((option) => option.votes ?? 0);
  const shares = pollPercentages(votes);
  return {
    question: props.question,
    hint: props.results ? '' : props.hint,
    footer: props.formatCount(votes.reduce((sum, count) => sum + count, 0)),
    options: props.options.map((option, index) => ({
      id: option.id,
      label: option.label,
      selected: option.selected === true,
      percent: shares[index] ?? 0,
    })),
    busy: props.busy,
    results: props.results,
    undoLabel: props.undoLabel,
  };
}
