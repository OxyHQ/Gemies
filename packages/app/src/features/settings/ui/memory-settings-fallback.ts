import { toElement } from '@oxy.so/bloom-language/core';
import { MemorySettings, type MemorySettingsProps } from './MemorySettings.bloom';

export function MemorySettingsFallback(props: MemorySettingsProps) {
  return toElement(MemorySettings(props));
}
