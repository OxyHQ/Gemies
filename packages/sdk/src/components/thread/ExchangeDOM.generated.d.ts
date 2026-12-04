import type { ComponentType } from 'react';
import type { Node } from '@oxy.so/bloom-language/dom';
import type { ExchangeRowData } from './exchange-rows';

export declare const ExchangeActionsButton: ComponentType<{ label: string; onOpen(): void }>;
export declare const ExchangeBubble: ComponentType<{
  row: ExchangeRowData;
  maxBubbleWidth: number;
  selecting: boolean;
  authorEnabled: boolean;
  fittedText(): Node;
  avatar(): Node;
  selectionControl(): Node;
  actionsControl(): Node;
  onAuthor(): void;
  onActions(): void;
  onSelect(): void;
  onQuote(): void;
}>;
