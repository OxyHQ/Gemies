import type { ComponentType } from 'react';
import type { Node } from '@oxy.so/bloom-language/dom';

export declare const MessageBubbleGroup: ComponentType<{
  messageId: string;
  count: number;
  segmentContent(index: number): Node;
}>;
