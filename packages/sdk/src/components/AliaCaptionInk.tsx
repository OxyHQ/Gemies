import * as appearance from '@oxy.so/bloom/appearance';
import { defineTokens, toElement, type AppToken } from '@oxy.so/bloom-language/core';
import { parseRgba, useTheme } from '@oxy.so/bloom/theme';
import { memo, useMemo } from 'react';
import type { AliaButtonLayout } from './AliaButtonCaption.shared';
import { AliaCaptionInk } from './AliaCaptionInkView.generated';

// Older Bloom releases support explicit density but do not expose the scope reader.
const useControlDensity =
  (
    appearance as typeof appearance & {
      useBloomControlDensity?: (value?: AliaButtonLayout['density']) => AliaButtonLayout['density'];
    }
  ).useBloomControlDensity ?? ((value?: AliaButtonLayout['density']) => value);

const recentColors = new Map<string, AppToken<'color'>>();
function captionColor(foreground: string) {
  const found = recentColors.get(foreground);
  if (found) return found;
  // The launcher hands us a resolved native theme colour, including across a sheet portal.
  const channels = parseRgba(foreground);
  if (!channels) return 'muted' as const;
  const value = `rgba(${channels.r},${channels.g},${channels.b},${channels.a})` as const;
  const { color } = defineTokens({ color: { ink: value } });
  if (recentColors.size >= 8) recentColors.clear();
  recentColors.set(foreground, color.ink);
  return color.ink;
}

export const CaptionInk = memo(function CaptionInk({
  text,
  foreground,
  size,
  density,
  padded = true,
}: AliaButtonLayout & { text: string; foreground: string; padded?: boolean }) {
  const scope = appearance.useBloomAppearance(
    { size: typeof size === 'number' ? 'md' : size },
    { size: 'md', tone: 'neutral' },
  );
  const compact = useControlDensity(density) === 'compact' && typeof size !== 'number';
  const { colors } = useTheme();
  const color = useMemo(
    () => (foreground === colors.textSecondary ? 'muted' : captionColor(foreground)),
    [foreground, colors.textSecondary],
  );
  return toElement(AliaCaptionInk({ text, foreground: color, size: scope.size, compact, padded }));
});
