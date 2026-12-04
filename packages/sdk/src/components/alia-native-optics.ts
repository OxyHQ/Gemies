import { parseRgba } from '@oxy.so/bloom/theme';
import { processColor } from 'react-native';
import { SPECTRUM_FALLOFF, SPECTRUM_LIGHT } from './alia-spectrum-geometry';
import { VOICE_RIM_LIGHT, type aliaVoicePalette } from './alia-voice-palette';

export function argb(color: string) {
  const rgba = parseRgba(color);
  if (!rgba) return Number(processColor(color) ?? 0);
  return (Math.round(rgba.a * 255) << 24) | (rgba.r << 16) | (rgba.g << 8) | rgba.b;
}

function field(stops: readonly { offset: number; opacity: number; color: string }[]) {
  return JSON.stringify({
    stops: stops.map(({ offset }) => offset + 0.5),
    colors: stops.map(
      ({ color, opacity }) => (argb(color) & 0xffffff) | (Math.round(opacity * 255) << 24),
    ),
    distances: SPECTRUM_FALLOFF.map(([distance]) => distance),
    opacity: SPECTRUM_FALLOFF.map(([, alpha]) => alpha),
  });
}

function spectrum(dark: boolean) {
  return field(SPECTRUM_LIGHT.map((stop) => ({ ...stop, color: dark ? stop.dark : stop.light })));
}
export const spectralFields = [spectrum(false), spectrum(true)] as const;

export function voiceField(palette: ReturnType<typeof aliaVoicePalette>) {
  return field(VOICE_RIM_LIGHT.map((stop) => ({ ...stop, color: palette[stop.color] })));
}
