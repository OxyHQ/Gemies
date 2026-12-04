import { act, useLayoutEffect } from 'react';
import { create, type ReactTestRenderer } from 'react-test-renderer';
import { expect, it, vi } from 'vitest';
import type { BottomSheetProps } from '@oxy.so/bloom/bottom-sheet';

const phase = vi.hoisted(() => ({ visible: false }));
vi.mock('@oxy.so/bloom/bottom-sheet', () => ({
  BottomSheet: ({
    renderPresentationOrigin,
    renderPresentationOutline,
    onPresentationOriginCovered,
  }: BottomSheetProps) => {
    const visible = phase.visible;
    useLayoutEffect(() => {
      if (!visible) return;
      onPresentationOriginCovered?.(true, 'surface');
      return () => onPresentationOriginCovered?.(false, 'surface');
    }, [visible, onPresentationOriginCovered]);
    const fixed = <T,>(value: T) => ({
      value,
      get: () => value,
      set: vi.fn(),
      modify: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
    });
    const progress = fixed(0);
    const bounds = {
      width: 76,
      height: 36,
      radius: 18,
      bottomRadius: 18,
      topRightRadius: 18,
      bottomRightRadius: 18,
    };
    return (
      <>
        {renderPresentationOutline?.({
          geometry: fixed(bounds),
          progress,
          targetWidth: 350,
          targetHeight: 600,
        })}
        {phase.visible && renderPresentationOrigin?.({ ...bounds, progress })}
      </>
    );
  },
}));
vi.mock('@oxy.so/bloom/theme', () => ({ useTheme: () => ({ colors: {}, isDark: true }) }));
vi.mock('react-native', async () => (await import('../support/style-stubs')).reactNativeStyles);
vi.mock('react-native-reanimated', () => ({
  default: { View: 'label' },
  useAnimatedStyle: () => ({}),
}));
vi.mock('@oxy.so/bloom-language/motion', () => ({}));
vi.mock('@oxy.so/bloom-language/core', () => ({
  BottomSheet: () => ({
    glassTransition: (value: string) => ({ modifiers: [{ kind: 'glassTransition', value }] }),
  }),
}));
vi.mock('../../src/components/AliaLight', () => ({
  useAliaButtonPaint: () => ({ background: '#222', foreground: '#fff' }),
  AliaLightLegend: () => null,
}));
vi.mock('../../src/components/AliaButtonCaption', () => ({ AliaCaptionLabel: () => null }));
vi.mock('../../src/components/AliaAquaSurface', () => ({ AliaAquaSurface: () => null }));
vi.mock('../../src/components/AliaMorphLight', () => ({
  AliaMorphLight: ({ spectrumFrame }: { spectrumFrame: number }) => (
    <output>{spectrumFrame}</output>
  ),
}));
import { AliaSheetSurface } from '../../src/components/AliaSheetSurface';

it('samples the moving launcher only when the prepared outline actually takes over', () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const setCovered = vi.fn();
  const readVisibleSpectrumFrame = vi.fn().mockReturnValue(17.125);
  const origin = {
    x: 4,
    y: 8,
    width: 76,
    height: 36,
    spectrumFrame: 14,
    setCovered,
    readVisibleSpectrumFrame,
  };
  const sheet = () => <AliaSheetSurface presentationOrigin={origin}>{null}</AliaSheetSurface>;
  let node!: ReactTestRenderer;
  try {
    act(() => {
      node = create(sheet());
    });
    expect(node.root.findByType('output').children).toEqual(['14']);
    expect(readVisibleSpectrumFrame).not.toHaveBeenCalled();

    phase.visible = true;
    act(() => node.update(sheet()));
    expect(node.root.findByType('output').children).toEqual(['17.125']);
    expect(setCovered).toHaveBeenLastCalledWith(true, 'surface');
    act(() => node.update(sheet()));
    expect(readVisibleSpectrumFrame).toHaveBeenCalledTimes(1);

    phase.visible = false;
    act(() => node.update(sheet()));
    expect(setCovered).toHaveBeenLastCalledWith(false, 'surface');
    readVisibleSpectrumFrame.mockReturnValue(22.875);
    phase.visible = true;
    act(() => node.update(sheet()));
    expect(node.root.findByType('output').children).toEqual(['22.875']);
  } finally {
    phase.visible = false;
    act(() => node?.unmount());
  }
});
