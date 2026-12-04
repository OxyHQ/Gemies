import { ScrollEdgeMask } from '@oxy.so/bloom/layout';
import type { ReactNode } from 'react';

interface AliaCaptionViewportProps {
  width: number;
  height: number;
  rounded?: boolean;
  children: ReactNode;
}

/** The moving label fades at both edges over the button's own material. */
export function AliaCaptionViewport({
  width,
  height,
  rounded = false,
  children,
}: AliaCaptionViewportProps) {
  const fade = Math.min(width / 8, Math.round(height * (rounded ? 0.075 : 0.15)));
  return (
    <ScrollEdgeMask
      start
      end
      fadeWidth={fade}
      style={{
        width,
        height,
        borderRadius: rounded ? height / 2 : undefined,
        overflow: 'hidden',
        justifyContent: 'center',
      }}
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      aria-hidden
    >
      {children}
    </ScrollEdgeMask>
  );
}
