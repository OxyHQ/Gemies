import type { ComposedView } from '@oxy.so/bloom-language/core';

export declare function AliaLauncher(props: {
  hasSurface: boolean;
  visible: boolean;
  control: (decoration: ComposedView) => ComposedView;
  light: () => ComposedView;
  caption: () => ComposedView;
}): ComposedView;
export declare function aliaLauncherTitle(voice: boolean, label: string, resumeVoice: string): string;
export declare function aliaLauncherHint(text: string, author?: string): string;
export declare function aliaCaptionInset(height: number): number;
export declare function aliaHandoffWidth(compact: number, painted: number, height: number): number;
export declare function aliaPhraseLimit(
  available: number | undefined,
  height: number,
  maximum: number,
  styleMax?: number,
): number | undefined;
