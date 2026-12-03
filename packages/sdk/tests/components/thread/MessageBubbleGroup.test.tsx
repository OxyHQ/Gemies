import { createElement, useEffect } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { expect, it, vi } from 'vitest';
import {
  MessageBubbleGroup,
  createBubbleGroupSource,
  MessageBubbleGroupDOMProvider,
  type MessageBubbleGroupProps,
  ThreadBubbleGroups,
} from '../../../src/components/thread/MessageBubbleGroup';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

it('keeps a delivered segment mounted when the web chunk arrives and uses Bloom for subsequent turns', async () => {
  const mounted = vi.fn();
  function Segment({ id }: { id: string }) {
    useEffect(() => {
      mounted(id);
    }, [id]);
    return createElement('button', { type: 'button' }, id);
  }
  const Compiled = vi.fn((props: MessageBubbleGroupProps) =>
    createElement(
      'compiled-group',
      {},
      Array.from({ length: props.count }, (_, i) => props.children(i)),
    ),
  );
  const pending = Promise.withResolvers<{ MessageBubbleGroup: typeof Compiled }>();
  const load = vi.fn(() => pending.promise);
  const source = createBubbleGroupSource(load);
  const view = (second: boolean) => (
    <MessageBubbleGroupDOMProvider value={source}>
      <ThreadBubbleGroups enabled>
        <MessageBubbleGroup messageId="a" count={second ? 2 : 1}>
          {(i) => <Segment key={i} id={`a-${i}`} />}
        </MessageBubbleGroup>
        {second && (
          <MessageBubbleGroup messageId="b" count={1}>
            {(i) => <Segment key={i} id={`b-${i}`} />}
          </MessageBubbleGroup>
        )}
      </ThreadBubbleGroups>
    </MessageBubbleGroupDOMProvider>
  );
  let tree: ReactTestRenderer | undefined;
  try {
    await act(async () => {
      tree = create(view(false));
    });
    expect(load).toHaveBeenCalledTimes(1);
    expect(mounted.mock.calls.flat()).toEqual(['a-0']);
    await act(async () => pending.resolve({ MessageBubbleGroup: Compiled }));
    expect(Compiled).not.toHaveBeenCalled();
    await act(async () => tree?.update(view(true)));
    expect(Compiled.mock.calls.map(([props]) => props.messageId)).toEqual(['b']);
    expect(mounted.mock.calls.flat()).toEqual(['a-0', 'a-1', 'b-0']);
  } finally {
    await act(async () => tree?.unmount());
  }
});

it('retries an offline view and shares the successful prefetch with later conversations', async () => {
  const Compiled = () => null;
  const views = { MessageBubbleGroup: Compiled };
  const load = vi
    .fn<() => Promise<typeof views>>()
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValue(views);
  const source = createBubbleGroupSource(load);
  const update = vi.fn();
  const unsubscribe = source.subscribe(update);
  await expect(source.load()).rejects.toThrow('offline');
  expect(source.getSnapshot()).toBeUndefined();
  expect(update).not.toHaveBeenCalled();
  const prefetch = source.load();
  expect(source.load()).toBe(prefetch);
  expect(await prefetch).toBe(views);
  expect(source.getSnapshot()).toBe(Compiled);
  expect(update).toHaveBeenCalledOnce();
  unsubscribe();
});
