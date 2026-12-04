import type { LocalModelsSettingsProps } from './LocalModelsSettings.bloom';
import { lazySettingsViews } from '@/shared/ui/lazy-settings-view.web';
import type { GeneralSettingsProps } from './GeneralSettings.bloom';
import type { MemorySettingsProps } from './MemorySettings.bloom';
import type { PersonalizationSettingsProps } from './PersonalizationSettings.bloom';
import type { ProactiveSettingsProps } from './ProactiveSettings.bloom';
import { SettingsDomSource } from './settings-dom-source';

const settingsView = lazySettingsViews(SettingsDomSource);

export const GeneralSettings = settingsView<GeneralSettingsProps>(
  (views) => views.GeneralSettings,
  'value',
);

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

export const LocalModelsSettings = settingsView<LocalModelsSettingsProps>(
  (views) => views.LocalModelsSettings,
  'switch',
);
