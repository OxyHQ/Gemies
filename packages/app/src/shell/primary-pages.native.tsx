import { TabPagerLayout, TabPagerProvider } from '@oxy.so/bloom/tab-pager/expo-router';
import { useIsFocused } from 'expo-router';
import { createContext, useContext, useLayoutEffect, useState, type ReactNode } from 'react';
import { primaryDestinations } from './primary-destinations';

const pages = Object.values(primaryDestinations);
const PrimaryAccount = createContext('');
const ReportWelcome = createContext<((showing: boolean) => void) | undefined>(undefined);

export function usePrimaryWelcome(showing: boolean) {
  const report = useContext(ReportWelcome);
  const focused = useIsFocused();
  useLayoutEffect(() => {
    if (!showing || !focused || !report) return;
    report(true);
    return () => report(false);
  }, [report, showing, focused]);
}

export function PrimaryNavigationProvider({
  children,
  scope,
  guest,
}: {
  children: ReactNode;
  scope: string;
  guest: boolean;
}) {
  const [welcome, reportWelcome] = useState(false);
  const [owner, setOwner] = useState({ scope, guest });
  // The guest intro animates out after sign-in resolves. Give that visible intro its exit,
  // then discard guest pages. Switching away from a signed-in account always resets immediately.
  if (owner.scope !== scope && !(owner.guest && !guest && welcome)) {
    setOwner({ scope, guest });
  }
  return (
    <ReportWelcome.Provider value={reportWelcome}>
      <PrimaryAccount.Provider value={owner.scope}>
        <TabPagerProvider destinations={pages} navigationScopeKey={scope}>
          {children}
        </TabPagerProvider>
      </PrimaryAccount.Provider>
    </ReportWelcome.Provider>
  );
}

export function PrimaryPages() {
  // Discard retained page state when account ownership changes, including local search text.
  const scope = useContext(PrimaryAccount);
  return <TabPagerLayout key={scope} />;
}
