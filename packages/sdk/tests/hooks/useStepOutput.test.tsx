import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StepOutput } from '../../src/runtime/thread/agent-work';

/**
 * Expand-to-subscribe: a step's output is followed on its topic only while the caller says the
 * step is open and running, the latest frame is the whole output, and a step reopened starts from
 * nothing instead of showing what an earlier open left behind.
 */

const realtime = vi.hoisted(() => ({
  followed: [] as string[],
  types: [] as string[],
  handlers: new Map<string, (frame: unknown) => void>(),
}));
vi.mock('../../src/realtime/react', async () => {
  const ReactModule = await import('react');
  return {
    useRealtimeTopic: (topic: string | null, handler: (frame: unknown) => void, type: string) => {
      const ref = ReactModule.useRef(handler);
      ref.current = handler;
      ReactModule.useEffect(() => {
        if (!topic) return;
        realtime.followed.push(topic);
        realtime.types.push(type);
        realtime.handlers.set(topic, (frame) => ref.current(frame));
        return () => {
          realtime.followed.splice(realtime.followed.indexOf(topic), 1);
        };
      }, [topic, type]);
    },
  };
});

import { useStepOutput } from '../../src/runtime/use-step-output';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let seen: StepOutput | null = null;
let renderer: ReactTestRenderer | null = null;

function Probe(props: { conversationId: string | null; call: string; enabled: boolean }) {
  seen = useStepOutput(props.conversationId, props.call, props.enabled);
  return null;
}
const mount = (props: Parameters<typeof Probe>[0]) => {
  act(() => {
    renderer = create(<Probe {...props} />);
  });
  return renderer as unknown as ReactTestRenderer;
};
const frame = (call: string, text: string, truncated = false) => ({
  data: { conversationId: 'c', toolCallId: call, text, truncated },
});

beforeEach(() => {
  realtime.followed.length = 0;
  realtime.types.length = 0;
  realtime.handlers.clear();
  seen = null;
});
afterEach(() => {
  act(() => renderer?.unmount());
  renderer = null;
});

describe('useStepOutput', () => {
  it('follows nothing while the step is closed or not running', () => {
    mount({ conversationId: 'c', call: 'ext_a', enabled: false });
    expect(realtime.followed).toEqual([]);
  });

  it('follows nothing for a conversation that has no id yet', () => {
    mount({ conversationId: null, call: 'ext_a', enabled: true });
    expect(realtime.followed).toEqual([]);
  });

  it('follows the step’s own topic for its output frames while open', () => {
    mount({ conversationId: 'c', call: 'ext_a', enabled: true });
    expect(realtime.followed).toEqual(['step-output:c:ext_a']);
    expect(realtime.types).toEqual(['step.output']);
  });

  it('holds the latest frame as the whole output, and only for its own step', () => {
    mount({ conversationId: 'c', call: 'ext_a', enabled: true });
    const deliver = realtime.handlers.get('step-output:c:ext_a') as (f: unknown) => void;
    act(() => deliver(frame('ext_a', 'one\n')));
    expect(seen).toEqual({ text: 'one\n', truncated: false });
    act(() => deliver(frame('ext_a', 'two\n', true)));
    expect(seen).toEqual({ text: 'two\n', truncated: true });
    act(() => deliver(frame('ext_b', 'someone else’s')));
    expect(seen).toEqual({ text: 'two\n', truncated: true });
  });

  it('lets go when the step is closed, and starts from nothing when it is opened again', () => {
    const r = mount({ conversationId: 'c', call: 'ext_a', enabled: true });
    act(() => realtime.handlers.get('step-output:c:ext_a')?.(frame('ext_a', 'old\n')));
    expect(seen?.text).toBe('old\n');
    act(() => r.update(<Probe conversationId="c" call="ext_a" enabled={false} />));
    expect(realtime.followed).toEqual([]);
    expect(seen).toBeNull();
    act(() => r.update(<Probe conversationId="c" call="ext_a" enabled />));
    expect(realtime.followed).toEqual(['step-output:c:ext_a']);
    expect(seen).toBeNull();
  });
});
