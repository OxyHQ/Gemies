import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import type { DemoPlayback } from './demo-playback';
import { releaseAttachmentUri } from '../../sdk/src/runtime/composer-draft-store';

interface DemoHistory {
  sessions: Map<string, DemoPlayback>;
  attachmentUrls: Map<string, string>;
}
const History = createContext<DemoHistory | null>(null);

/** A fixture session survives both sidebar switches and direct-chat routes pushed on the stack. */
export function DemoHistoryProvider({ children }: { children: ReactNode }) {
  const [history] = useState<DemoHistory>(() => ({
    sessions: new Map(),
    attachmentUrls: new Map(),
  }));
  useEffect(
    () => () => {
      for (const url of history.attachmentUrls.values()) releaseAttachmentUri(url);
      history.attachmentUrls.clear();
    },
    [history],
  );
  return <History.Provider value={history}>{children}</History.Provider>;
}

export function useDemoHistory() {
  const history = useContext(History);
  if (!history) throw new Error('DemoHistoryProvider is required');
  return history;
}
