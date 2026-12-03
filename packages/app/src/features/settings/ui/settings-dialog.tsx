import type { DialogControlProps } from '@oxy.so/bloom/dialog';
import { SettingsModal, type SettingsModalPage } from '@oxy.so/bloom/settings-modal';
import { useOxy } from '@oxy.so/services/ui/client';
import { lazy, Suspense, useEffect, useMemo, type ReactNode } from 'react';
import { useTranslation } from '@/shared/i18n/use-translation';
import { AccountsSection } from './accounts-section';
import { BillingSection } from './billing-section';
import { ConnectorsSection } from './connectors-section';
import { SettingsRowsSkeleton } from '@/shared/ui/skeletons/settings-skeleton';
import { ExternalAgentsSection } from './external-agents-section';
import { GeneralSection } from './general-section';
import { LocalModelsSection } from './local-models-section';
import { SETTINGS_GROUPS } from './sections';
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

const CONTENT: Record<string, ReactNode> = {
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

interface Props {
  control: DialogControlProps;
  page: string;
  onPageChange: (page: string) => void;
  initialView: 'navigation' | 'page';
  onReadyToOpen: () => void;
  onClose: () => void;
}

export default function SettingsDialog({
  control,
  page,
  onPageChange,
  initialView,
  onReadyToOpen,
  onClose,
}: Props) {
  const { isAuthenticated } = useOxy();
  const { t } = useTranslation();
  const groups = useMemo(
    () =>
      SETTINGS_GROUPS.map((group) => ({
        label: t(group.titleKey),
        items: group.sections
          .filter((section) => isAuthenticated || section.id === 'general')
          .map((section) => ({
            key: section.id,
            page: section.id,
            label: t(section.labelKey),
            icon: section.icon,
          })),
      })).filter((group) => group.items.length),
    [isAuthenticated, t],
  );
  const pages = useMemo(
    () =>
      Object.fromEntries(
        groups.flatMap((group) =>
          group.items.map((item) => [
            item.key,
            {
              title: item.label,
              content: CONTENT[item.key],
            } satisfies SettingsModalPage,
          ]),
        ),
      ),
    [groups],
  );
  // Bloom's control is registered after the modal and its requested page commit.
  useEffect(onReadyToOpen, [onReadyToOpen]);
  return (
    <SettingsModal
      control={control}
      groups={groups}
      pages={pages}
      page={Object.hasOwn(pages, page) ? page : 'general'}
      onPageChange={onPageChange}
      initialView={initialView}
      labels={{ dialog: t('settings.title') }}
      headerPresentation="floating"
      onClose={onClose}
    />
  );
}
