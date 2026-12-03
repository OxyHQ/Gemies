import { Suspense, use, useContext, type ReactElement } from 'react';
import { toElement } from '@oxy.so/bloom-language/core';
import {
  SettingsRowsSkeleton,
  type SettingsControlShape,
} from '@/shared/ui/skeletons/settings-skeleton';
import type { DeviceDetailsProps } from '@/features/connections/ui/DeviceDetails.bloom';
import type { DevicesOverviewProps } from '@/features/connections/ui/DevicesOverview.bloom';
import type { MemorySettingsProps } from './MemorySettings.bloom';
import type { PersonalizationSettingsProps } from './PersonalizationSettings.bloom';
import type { ProactiveSettingsProps } from './ProactiveSettings.bloom';
import type { ComposedView } from '@oxy.so/bloom-language';

import { SettingsDomSource, type SettingsDomViews } from './settings-dom-source';

/** Load the compiled settings forms when the first page opens. */
function settingsView<P extends object>(
  select: (views: SettingsDomViews) => (props: P) => ComposedView,
  control: SettingsControlShape,
) {
  function Form(props: P) {
    const load = useContext(SettingsDomSource);
    if (!load) throw new Error('BloomWebViews must provide the settings views');
    const view = select(use(load()));
    return toElement(view(props));
  }
  return (props: P): ReactElement => (
    <Suspense fallback={<SettingsRowsSkeleton control={control} />}>
      <Form {...props} />
    </Suspense>
  );
}

export const DeviceDetails = settingsView<DeviceDetailsProps>(
  (views) => views.DeviceDetails,
  'switch',
);
export const DevicesOverview = settingsView<DevicesOverviewProps>(
  (views) => views.DevicesOverview,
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
