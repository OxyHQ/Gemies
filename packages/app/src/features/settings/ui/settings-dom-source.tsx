import { createContext, type PropsWithChildren } from 'react';
import { DeviceSettingsDomSource } from '@/features/connections/ui/device-settings-dom-source';

type LoadSettingsViews = () => Promise<typeof import('./compiled-settings')>;

export const SettingsDomSource = createContext<LoadSettingsViews | null>(null);

/** All settings features share the web shell's cached module import. */
export function SettingsDomProvider({
  load,
  children,
}: PropsWithChildren<{ load: LoadSettingsViews }>) {
  return (
    <SettingsDomSource.Provider value={load}>
      <DeviceSettingsDomSource.Provider value={load}>{children}</DeviceSettingsDomSource.Provider>
    </SettingsDomSource.Provider>
  );
}
