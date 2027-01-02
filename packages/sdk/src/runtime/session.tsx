import { DataProvider, Store, withStore } from '@oxy.so/bloom-data';
import type { OxyServices } from '@oxy.so/core';
import { useOxy } from '@oxy.so/services/ui/client';
import { createContext, type ReactNode, useContext, useRef, useState } from 'react';
import { emptyConversationLists } from './data/conversations';
import { createSupportClientFactory } from './support-client';
import type { GemieSupportCredential } from './support';

/** What the chat needs of whoever is talking: their client, and who they are. */
export type GemieSession = Pick<
  ReturnType<typeof useOxy>,
  'oxyServices' | 'user' | 'isAuthenticated' | 'canUsePrivateApi'
>;

const InjectedSession = createContext<GemieSession | null>(null);

/**
 * The session the chat talks with: the host's injected one (`GemieSupport.credential`), or the
 * signed-in person's. Every module of the chat reads it here, never `useOxy`, which throws in a page
 * with no `OxyProvider`: exactly where a visitor's chat may be mounted.
 */
export function useGemieSession(): GemieSession {
  const injected = useContext(InjectedSession);
  // Which hook runs never changes while a component is mounted: the provider of an injected session
  // is part of the tree's shape, so adding or removing it mounts everything below again.
  const useSession = injected === null ? useOxy : useInjectedSession;
  return useSession() as GemieSession;
}

/** The injected session, or `null` where the chat uses the person's own. */
export function useInjectedSession(): GemieSession | null {
  return useContext(InjectedSession);
}

/**
 * Gives everything below a visitor's session and a store of its own, in memory: what a visitor
 * reads and writes never lands in the host account's records.
 */
export function InjectedSessionProvider({
  credential,
  children,
}: {
  credential: GemieSupportCredential;
  children: ReactNode;
}) {
  // Read at send time: a host that passes a new object per render keeps the same session.
  const latest = useRef(credential);
  latest.current = credential;
  const [store] = useState(() => new Store());
  const [session] = useState<GemieSession>(() => ({
    // The chat only ever asks a session's services for a linked client; the rest of `OxyServices`
    // (files, profiles) belongs to an account, and no visitor's screen reaches it.
    oxyServices: createSupportClientFactory(
      () => latest.current,
      () => withStore(store, emptyConversationLists),
    ) as unknown as OxyServices,
    user: null,
    // Let in, though nobody is signed in: the chat does not ask this person to sign in.
    isAuthenticated: true,
    canUsePrivateApi: true,
  }));
  return (
    <InjectedSession.Provider value={session}>
      <DataProvider store={store}>{children}</DataProvider>
    </InjectedSession.Provider>
  );
}
