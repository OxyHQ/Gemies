import { mixColors } from '@oxy.so/bloom/styles';

/** The shaded body and the illuminated crest belong to the current speaker’s scoped accent. */
export function aliaVoicePalette(accent: string, dark: boolean) {
  return {
    shade: mixColors(accent, '#000000', dark ? 0.28 : 0.15),
    primary: accent,
    highlight: mixColors(accent, '#ffffff', dark ? 0.31 : 0.22),
    bodyOpacity: dark ? 0.23 : 0.13,
  };
}

/** The reflected accent concentrates on the upper-right corner of the growing sheet. */
export const VOICE_RIM_LIGHT = [
  { offset: -0.23, color: 'shade', opacity: 0 },
  { offset: -0.14, color: 'shade', opacity: 0.32 },
  { offset: -0.048, color: 'primary', opacity: 0.76 },
  { offset: 0, color: 'highlight', opacity: 1 },
  { offset: 0.06, color: 'primary', opacity: 0.66 },
  { offset: 0.16, color: 'shade', opacity: 0 },
] as const;
