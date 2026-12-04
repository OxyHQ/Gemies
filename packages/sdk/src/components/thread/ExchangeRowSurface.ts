import { createContext, type ReactNode } from 'react';
import type { Message } from '../../runtime/types';
import type { GemieRuntimeHost } from '../../runtime/config';
import type { ExchangeRowData } from './exchange-rows';

export interface ExchangeRowSurfaceProps {
  row: ExchangeRowData;
  agent?: Message['agentInfo'];
  maxBubbleWidth: number;
  onAuthor?: GemieRuntimeHost['openDirectChat'];
  onCopy?: () => void;
  onSelect: () => void;
  selected: boolean;
  selecting: boolean;
}

/** The existing thread owns dates, paging, scroll retention and render windows on web. */
export const ExchangeRowRenderer = createContext<
  ((message: Message, continuesAuthor: boolean) => ReactNode) | undefined
>(undefined);
