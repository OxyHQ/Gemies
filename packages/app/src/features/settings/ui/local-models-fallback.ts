import { toElement } from '@oxy.so/bloom-language/core';
import { LocalModelsSettings, type LocalModelsSettingsProps } from './LocalModelsSettings.bloom';

export function LocalModelsSurface(props: LocalModelsSettingsProps) {
  return toElement(LocalModelsSettings(props));
}
