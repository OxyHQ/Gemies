import type { DialogControlProps } from '@oxy.so/bloom/dialog';
import { SettingsModal, type SettingsModalPage } from '@oxy.so/bloom/settings-modal';
import { useOxy } from '@oxy.so/services/ui/client';
import { lazy, Suspense, useEffect, useMemo, type ComponentType } from 'react';
import { useTranslation } from '@/shared/i18n/use-translation';
import { SettingsRowsSkeleton } from '@/shared/ui/skeletons/settings-skeleton';
import { GeneralSection } from './general-section';
import { settingsIcons } from './settings-icons';
import { settingsNavigation, type SettingsPage } from './SettingsNavigation.bloom';

// A narrow settings menu can open before the chosen page needs its feature modules.
const contentByPage = {
  general: GeneralSection,
  usage: lazy(() => import('./billing-section').then((page) => ({ default: page.BillingSection }))),
  limits: lazy(() => import('./usage-section').then((page) => ({ default: page.UsageSection }))),
  connectors: lazy(() =>
    import('./connectors-section').then((page) => ({ default: page.ConnectorsSection })),
  ),
  accounts: lazy(() =>
    import('./accounts-section').then((page) => ({ default: page.AccountsSection })),
  ),
  storage: lazy(() =>
    import('./storage-section').then((page) => ({ default: page.StorageSection })),
  ),
  security: lazy(() =>
    import('./security-section').then((page) => ({ default: page.SecuritySection })),
  ),
  personalization: lazy(() =>
    import('./personalization-section').then((page) => ({ default: page.PersonalizationSection })),
  ),
  memory: lazy(() =>
    import('./settings-access-pages').then((page) => ({ default: page.MemorySection })),
  ),
  proactive: lazy(() =>
    import('./settings-access-pages').then((page) => ({ default: page.ProactiveSection })),
  ),
  skills: lazy(() => import('./skills-section').then((page) => ({ default: page.SkillsSection }))),
  'writing-style': lazy(() =>
    import('./writing-style-section').then((page) => ({ default: page.WritingStyleSection })),
  ),
  'external-agents': lazy(() =>
    import('./external-agents-section').then((page) => ({ default: page.ExternalAgentsSection })),
  ),
  devices: lazy(() =>
    import('./settings-access-pages').then((page) => ({ default: page.DevicesSection })),
  ),
  'local-models': lazy(() =>
    import('./local-models-section').then((page) => ({ default: page.LocalModelsSection })),
  ),
} satisfies Record<SettingsPage, ComponentType>;

function pageContent(page: SettingsPage) {
  const Section = contentByPage[page];
  if (page === 'general') return <Section />;
  return (
    <Suspense
      fallback={
        <SettingsRowsSkeleton
          control={page === 'memory' || page === 'proactive' ? 'switch' : 'value'}
        />
      }
    >
      <Section />
    </Suspense>
  );
}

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
      settingsNavigation(isAuthenticated).map((group) => ({
        label: t(group.titleKey),
        items: group.entries.map((entry) => ({
          key: entry.page,
          page: entry.page,
          label: t(entry.labelKey),
          icon: settingsIcons[entry.page],
        })),
      })),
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
              content: pageContent(item.key),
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
