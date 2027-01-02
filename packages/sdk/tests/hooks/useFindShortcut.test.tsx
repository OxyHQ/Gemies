import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { isFindShortcut, useFindShortcut } from '../../src/hooks/useFindShortcut';

vi.mock('react-native', () => ({ Platform: { OS: 'web' } }));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const key = (extra: Record<string, unknown> = {}) => ({ key: 'f', ctrlKey: true, ...extra });

describe('the find shortcut', () => {
  it('is Ctrl+F, or ⌘F on a Mac, where Ctrl+F is the caret’s', () => {
    expect(isFindShortcut(key(), false)).toBe(true);
    expect(isFindShortcut(key({ key: 'F' }), false)).toBe(true);
    expect(isFindShortcut(key(), true)).toBe(false);
    expect(isFindShortcut({ key: 'f', metaKey: true }, true)).toBe(true);
    expect(isFindShortcut(key({ shiftKey: true }), false)).toBe(false);
    expect(isFindShortcut({ key: 'f' }, false)).toBe(false);
    expect(isFindShortcut(key({ defaultPrevented: true }), false)).toBe(false);
  });
});

describe('who answers it', () => {
  const listeners = new Set<(event: unknown) => void>();
  const target = {
    addEventListener: (_: string, listener: never) => listeners.add(listener),
    removeEventListener: (_: string, listener: never) => listeners.delete(listener),
  };
  const press = (mac = false) => {
    const preventDefault = vi.fn();
    for (const listener of listeners)
      listener(key({ preventDefault, ctrlKey: !mac, metaKey: mac }));
    return preventDefault;
  };
  function Chat({ open }: { open: (() => void) | undefined }) {
    useFindShortcut(open, target);
    return null;
  }
  let renderers: ReactTestRenderer[] = [];
  const mount = (open: (() => void) | undefined) => {
    let renderer!: ReactTestRenderer;
    act(() => {
      renderer = create(<Chat open={open} />);
    });
    renderers.push(renderer);
    return renderer;
  };

  afterEach(() => {
    for (const renderer of renderers) act(() => renderer.unmount());
    renderers = [];
    vi.unstubAllGlobals();
  });

  it.each(['Linux', 'MacIntel'])(
    'on %s, answers in the top chat and then the one under it once that closes',
    (platform) => {
      vi.stubGlobal('navigator', { platform });
      const mac = platform === 'MacIntel';
      const screen = vi.fn();
      const sheet = vi.fn();
      mount(screen);
      const top = mount(sheet);

      expect(press(!mac)).not.toHaveBeenCalled();
      expect(press(mac)).toHaveBeenCalledTimes(1);
      expect([screen.mock.calls.length, sheet.mock.calls.length]).toEqual([0, 1]);

      act(() => top.unmount());
      renderers.pop();
      expect(press(mac)).toHaveBeenCalledTimes(1);
      expect(screen).toHaveBeenCalledTimes(1);
    },
  );

  it('is left to the browser while the chat offers no find', () => {
    mount(undefined);
    expect(press()).not.toHaveBeenCalled();
    expect(press(true)).not.toHaveBeenCalled();
  });
});
