import { createElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { expect, it, vi } from 'vitest';
import type { GemieThreadProps } from '../../../src/components/thread/GemieThread';

const native = vi.hoisted(() => ({ setSelection: vi.fn() }));
vi.mock('react-native', () => ({ NativeModules: { GemieExchange: native } }));
vi.mock('../../../src/components/BloomIslandHost', () => ({ getBloomIslandHost: () => 'Island' }));
vi.mock('../../../src/components/thread/CompiledExchangeHost', () => ({
  NativeExchange: ({ Viewport, ...props }: { Viewport: string }) => createElement(Viewport, props),
}));
vi.mock('../../../src/components/thread/GemieThread', () => ({
  GemieThread: () => createElement('OriginalThread'),
}));
import { NativeExchangeThread } from '../../../src/components/thread/CompiledExchange.ios';
import { ExchangeThread } from '../../../src/components/thread/ExchangeThread.ios';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

it('forwards selection without serializing or decoding the transcript again', async () => {
  const rows = Array.from({ length: 1000 }, (_, i) => ({ id: String(i), text: String(i) }));
  const onExchangeIntent = vi.fn();
  const make = (selectedIds: string[]) =>
    createElement(NativeExchangeThread, {
      rows,
      selectedIds,
      onExchangeIntent,
    } as unknown as GemieThreadProps);
  const json = vi.spyOn(JSON, 'stringify');
  let tree!: ReactTestRenderer;
  try {
    await act(async () => {
      tree = create(make([]));
    });
    const island = tree.root.findByType('Island' as never);
    const initial = JSON.parse(island.props.props);
    expect(initial.rows).toHaveLength(1000);
    json.mockClear();
    await act(async () => tree.update(make(['14'])));
    expect(json.mock.calls.some(([value]) => value?.rows === rows)).toBe(false);
    expect(native.setSelection).toHaveBeenLastCalledWith(initial.viewportId, ['14']);
    const send = (name: string, payload: string) =>
      island.props.onIslandEvent({ nativeEvent: { name, payload } });
    native.setSelection.mockClear();
    send('ready', '{}');
    expect(native.setSelection).toHaveBeenCalledWith(initial.viewportId, ['14']);
    send('author', '{"id":"mira"}');
    expect(onExchangeIntent).toHaveBeenCalledWith({ nativeEvent: { name: 'author', id: 'mira' } });
    send('select', 'broken');
    expect(onExchangeIntent).toHaveBeenCalledTimes(1);
  } finally {
    json.mockRestore();
    if (tree) await act(async () => tree.unmount());
  }
});

it('retains the original thread when an installed binary lacks the viewport', async () => {
  let tree!: ReactTestRenderer;
  await act(async () => {
    tree = create(createElement(ExchangeThread, { readOnly: true } as GemieThreadProps));
  });
  expect(tree.root.findAllByType('OriginalThread' as never)).toHaveLength(1);
  await act(async () => tree.unmount());
});
