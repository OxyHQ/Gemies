import type { Node } from '@oxy.so/bloom-language/dom';

export declare function ChatContact(props: {
  name: string;
  detail: string;
  textColor: string;
  mutedColor: string;
  hasCall: boolean;
  hasEmail: boolean;
  avatar(): Node;
  action(kind: string): Node;
}): HTMLElement;

export declare function ChatContactAction(props: { label: string; color: string }): HTMLElement;
