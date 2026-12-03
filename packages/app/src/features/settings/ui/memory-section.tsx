import { MemorySettingsSurface } from './memory-settings-surface';
import { useUserData } from '@/features/memory/runtime/use-user-data';
import { useUserDataStore } from '@/features/memory/runtime/user-data-store';
import apiClient from '@/shared/api/client';
import { currentAccountEpoch, isCurrentAccountEpoch } from '@/shared/state/account-epoch';
import { useTranslation } from '@/shared/i18n/use-translation';

import { toast } from '@oxy.so/bloom/toast';
import { useAuth, useOxy } from '@oxy.so/services/ui/client';
import * as Linking from 'expo-linking';
import { useEffect, useRef, useState } from 'react';

/** This page's own strings. */
const K = 'settings.assistant.memory';

/** What Alia remembers about the person lives in the `memories` database of their Nilo workspace. */
const NILO_URL = 'https://nilo.so';

export function MemorySection() {
  const { isAuthenticated } = useOxy();
  const { signIn } = useAuth();
  const { memory } = useUserData();
  const setMemory = useUserDataStore((state) => state.setMemory);
  const { t } = useTranslation();
  const [updating, setUpdating] = useState(false);

  const saving = useRef(false);

  useEffect(() => {
    if (!isAuthenticated) {
      signIn().catch(() => {});
    }
  }, [isAuthenticated, signIn]);

  const handleToggleRecall = async (recallEnabled: boolean) => {
    if (!isAuthenticated || !memory || saving.current) return;

    const epoch = currentAccountEpoch();
    saving.current = true;
    setUpdating(true);
    try {
      const response = await apiClient.put('/memory/settings', { recallEnabled });
      const latest = useUserDataStore.getState().memory;
      if (latest && isCurrentAccountEpoch(epoch)) setMemory({ ...latest, settings: response.data });
    } catch (error) {
      if (!isCurrentAccountEpoch(epoch)) return;
      console.error('Error updating memory settings:', error);
      toast.error(t('memory.failedToSaveSettings'));
    } finally {
      saving.current = false;
      setUpdating(false);
    }
  };

  const openNilo = () => {
    Linking.openURL(NILO_URL).catch(() => toast.error(t(`${K}.openNiloFailed`)));
  };

  return (
    <MemorySettingsSurface
      title={t(`${K}.niloTitle`)}
      description={t(`${K}.niloDescription`)}
      openLabel={t(`${K}.openNilo`)}
      recallLabel={t('memory.recallToggleLabel')}
      recallDescription={t('memory.recallToggleDescription')}
      enabled={memory?.settings?.recallEnabled ?? true}
      updating={updating}
      onOpen={openNilo}
      onToggle={handleToggleRecall}
    />
  );
}
