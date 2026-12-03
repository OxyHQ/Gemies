import type { Node } from '@oxy.so/bloom-language/dom';

export declare function MessageLinkContent(props: {
  site: string;
  heading: string;
  detail: string;
  textColor: string;
  mutedColor: string;
  accent: string;
  hasCover: boolean;
  inline: boolean;
  cover(): Node;
}): HTMLElement;
