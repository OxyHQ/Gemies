import { lazy, Suspense, type ReactNode } from 'react';
import type { SettingsPage } from './SettingsNavigation.bloom';
import { AccountsSection } from './accounts-section';
import { BillingSection } from './billing-section';
import { ConnectorsSection } from './connectors-section';
import { SettingsRowsSkeleton } from '@/shared/ui/skeletons/settings-skeleton';
import { ExternalAgentsSection } from './external-agents-section';
import { GeneralSection } from './general-section';
import { LocalModelsSection } from './local-models-section';
import { SecuritySection } from './security-section';
import { SkillsSection } from './skills-section';
import { StorageSection } from './storage-section';
import { UsageSection } from './usage-section';
import { WritingStyleSection } from './writing-style-section';

// Load the language renderer on the first visit to one of these settings pages.
const PersonalizationSection = lazy(() =>
  import('./settings-access-pages').then((pages) => ({ default: pages.PersonalizationSection })),
);
const DevicesSection = lazy(() =>
  import('./settings-access-pages').then((pages) => ({ default: pages.DevicesSection })),
);
const MemorySection = lazy(() =>
  import('./settings-access-pages').then((pages) => ({ default: pages.MemorySection })),
);
const ProactiveSection = lazy(() =>
  import('./settings-access-pages').then((pages) => ({ default: pages.ProactiveSection })),
);

const CONTENT: Record<SettingsPage, ReactNode> = {
  general: <GeneralSection />,
  devices: (
    <Suspense fallback={<SettingsRowsSkeleton />}>
      <DevicesSection />
    </Suspense>
  ),
  storage: <StorageSection />,
  personalization: (
    <Suspense fallback={<SettingsRowsSkeleton control="value" />}>
      <PersonalizationSection />
    </Suspense>
  ),
  'external-agents': <ExternalAgentsSection />,
  connectors: <ConnectorsSection />,
  accounts: <AccountsSection />,
  'local-models': <LocalModelsSection />,
  usage: <BillingSection />,
  limits: <UsageSection />,
  security: <SecuritySection />,
  memory: (
    <Suspense fallback={<SettingsRowsSkeleton control="switch" />}>
      <MemorySection />
    </Suspense>
  ),
  proactive: (
    <Suspense fallback={<SettingsRowsSkeleton control="switch" />}>
      <ProactiveSection />
    </Suspense>
  ),
  'writing-style': <WritingStyleSection />,
  skills: <SkillsSection />,
};

export default function SettingsPageContent({ page }: { page: SettingsPage }) {
  return CONTENT[page];
}
