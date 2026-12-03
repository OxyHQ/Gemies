import { lazySettingsViews } from '@/shared/ui/lazy-settings-view.web';
import type { DeviceDetailsProps } from './DeviceDetails.bloom';
import type { DevicesOverviewProps } from './DevicesOverview.bloom';
import { DeviceSettingsDomSource } from './device-settings-dom-source';

const settingsView = lazySettingsViews(DeviceSettingsDomSource);

export const DeviceDetailsSurface = settingsView<DeviceDetailsProps>(
  (views) => views.DeviceDetails,
  'switch',
);
export const DevicesOverviewSurface = settingsView<DevicesOverviewProps>(
  (views) => views.DevicesOverview,
  'value',
);
