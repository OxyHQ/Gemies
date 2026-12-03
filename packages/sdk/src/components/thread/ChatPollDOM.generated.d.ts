import type { Node } from '@oxy.so/bloom-language/dom';

export declare function ChatPoll(props: {
  question: string; hint: string; footer: string; optionIds: string[];
  textColor: string; mutedColor: string; hasAction: boolean;
  choice(id: string): Node; action(): Node;
}): HTMLElement;

export declare function ChatPollChoice(props: {
  label: string; percentage: string; textColor: string; mutedColor: string;
  selected: boolean; rail: string; accent: string; onAccent: string;
  meter(): Node;
}): HTMLElement;
