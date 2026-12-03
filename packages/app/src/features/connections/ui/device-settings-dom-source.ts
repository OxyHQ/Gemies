import { createContext } from 'react';

type DeviceSettingsViews = typeof import('./compiled-device-settings');

export const DeviceSettingsDomSource = createContext<(() => Promise<DeviceSettingsViews>) | null>(
  null,
);
