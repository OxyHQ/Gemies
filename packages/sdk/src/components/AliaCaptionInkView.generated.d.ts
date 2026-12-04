import type { AppToken, ComposedView } from '@oxy.so/bloom-language/core';

export declare function AliaCaptionInk(props: {
  text: string;
  foreground: AppToken<'color'> | 'muted';
  size: 'xs' | 'sm' | 'md' | 'lg';
  compact: boolean;
  padded: boolean;
}): ComposedView;

export declare function aliaPromptTravel(
  limit: number,
  natural: number,
  height: number,
  adaptive: boolean,
  rtl: boolean,
): {
  viewport: number;
  inset: number;
  fits: boolean;
  start: number;
  end: number;
  speed: number;
  leadingHold: number;
  trailingHold: number;
};

export declare function aliaPromptHold(characters: number): number;
