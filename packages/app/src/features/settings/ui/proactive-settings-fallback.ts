import { toElement } from '@oxy.so/bloom-language/core';
import { ProactiveSettings, type ProactiveSettingsProps } from './ProactiveSettings.bloom';

export function ProactiveSettingsSurface(props: ProactiveSettingsProps) {
  return toElement(ProactiveSettings(props));
}
