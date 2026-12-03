import { toElement } from '@oxy.so/bloom-language/core';
import {
  PersonalizationSettings,
  type PersonalizationSettingsProps,
} from './PersonalizationSettings.bloom';

export function PersonalizationSettingsSurface(props: PersonalizationSettingsProps) {
  return toElement(PersonalizationSettings(props));
}
