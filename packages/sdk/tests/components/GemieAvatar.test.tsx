import TestRenderer, { act } from 'react-test-renderer';
import { expect, it, vi } from 'vitest';
import { GemieAvatar } from '../../src/components/GemieAvatar';

const { light } = vi.hoisted(() => ({ light: vi.fn((_props: { size: number }) => null) }));
vi.mock('../../src/components/AliaLightMark', () => ({ AliaLightMark: light }));

it('keeps the size of a legacy Alia avatar and draws only the decorative light', () => {
  let renderer!: TestRenderer.ReactTestRenderer;
  act(() => {
    renderer = TestRenderer.create(
      <GemieAvatar size={40} interactive state="working" reactionKey={1} />,
    );
  });
  expect(light.mock.lastCall?.[0]).toEqual({ size: 40 });
  act(() => renderer.unmount());
});
