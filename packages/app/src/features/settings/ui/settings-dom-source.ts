import { createContext } from 'react';

export type SettingsDomViews = typeof import('./compiled-settings');

/** The web shell shares one cached import between chat and settings. */
export const SettingsDomSource = createContext<(() => Promise<SettingsDomViews>) | null>(null);
