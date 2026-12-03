import { toElement } from '@oxy.so/bloom-language/core';
import { GeneralSettings, type GeneralSettingsProps } from './GeneralSettings.bloom';

export function GeneralSettingsSurface(props: GeneralSettingsProps) {
  return toElement(GeneralSettings(props));
}
