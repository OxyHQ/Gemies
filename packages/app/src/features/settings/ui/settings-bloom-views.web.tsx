import { lazySettingsViews } from '@/shared/ui/lazy-settings-view.web';
import type { MemorySettingsProps } from './MemorySettings.bloom';
import type { PersonalizationSettingsProps } from './PersonalizationSettings.bloom';
import type { ProactiveSettingsProps } from './ProactiveSettings.bloom';
import { SettingsDomSource } from './settings-dom-source';

const settingsView = lazySettingsViews(SettingsDomSource);

export const MemorySettings = settingsView<MemorySettingsProps>(
  (views) => views.MemorySettings,
  'switch',
);
export const ProactiveSettings = settingsView<ProactiveSettingsProps>(
  (views) => views.ProactiveSettings,
  'switch',
);

export const PersonalizationSettings = settingsView<PersonalizationSettingsProps>(
  (views) => views.PersonalizationSettings,
  'value',
);
