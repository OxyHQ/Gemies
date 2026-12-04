import TestRenderer, { act } from 'react-test-renderer';
import { expect, it, vi } from 'vitest';
import { GemieAvatarIcon } from '../../src/components/GemieAvatarIcon';

const { light } = vi.hoisted(() => ({ light: vi.fn((_props: { size: number }) => null) }));
vi.mock('../../src/components/AliaLightMark', () => ({ AliaLightMark: light }));

it.each([
  [{ width: 24, height: 24 }, 24],
  [{ height: 16 }, 16],
  [{}, 20],
])('fits the light mark in the Bloom icon slot', (slot, expectedSize) => {
  let renderer!: TestRenderer.ReactTestRenderer;
  act(() => {
    renderer = TestRenderer.create(<GemieAvatarIcon {...slot} />);
  });
  expect(light.mock.lastCall?.[0]).toEqual({ size: expectedSize });
  act(() => renderer.unmount());
});
