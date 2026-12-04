import { createContext, useContext, type PropsWithChildren } from 'react';

import { ThreadBubbleGroups } from '../components/thread/MessageBubbleGroup';

/** The default reply appearance when an older message has no author identity. */
const BubblesContext = createContext(false);

export function BubblesProvider({ value, children }: PropsWithChildren<{ value: boolean }>) {
  return (
    <BubblesContext.Provider value={value}>
      <ThreadBubbleGroups enabled>{children}</ThreadBubbleGroups>
    </BubblesContext.Provider>
  );
}

export function useBubbles(): boolean {
  return useContext(BubblesContext);
}
