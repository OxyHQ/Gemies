import type { DialogControlProps } from '@oxy.so/bloom/dialog';
import { SettingsModal, type SettingsModalPage } from '@oxy.so/bloom/settings-modal/modal';
import { useOxy } from '@oxy.so/services/ui/client';
import { lazy, Suspense, useEffect, useMemo } from 'react';
import { useTranslation } from '@/shared/i18n/use-translation';
import { SettingsRowsSkeleton } from '@/shared/ui/skeletons/settings-skeleton';
import { settingsIcons } from './settings-icons';
import { settingsNavigation, type SettingsPage } from './SettingsNavigation.bloom';

// The compact menu can open without evaluating any settings page. Keep its detailed
// pages in a shared chunk so Metro does not move their controls into the startup bundle.
const SettingsPageContent = lazy(() => import('./settings-page-content'));

function pageContent(page: SettingsPage) {
  return (
    <Suspense
      fallback={
        <SettingsRowsSkeleton
          control={page === 'memory' || page === 'proactive' ? 'switch' : 'value'}
        />
      }
    >
      <SettingsPageContent page={page} />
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
