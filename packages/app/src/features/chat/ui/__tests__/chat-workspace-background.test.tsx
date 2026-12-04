import React from 'react';
import { act, create } from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';

vi.mock('react-native', async () => {
  const ReactModule = await import('react');
  const host =
    (name: string) =>
    ({ children, ...props }: React.PropsWithChildren<Record<string, unknown>>) =>
      ReactModule.createElement(name, props, children);
  return {
    View: host('View'),
    Platform: {
      OS: 'web',
      select: (o: Record<string, unknown>) => o.web ?? o.default,
    },
  };
});

/**
 * The stub renders `background` first and `children` after it, which is the
 * order Bloom documents and draws. Getting that order wrong here would make
 * the test agree with a broken implementation.
 */
vi.mock('@oxy.so/bloom/ai-chat', async () => {
  const ReactModule = await import('react');
  return {
    AiChatContainer: ({
      background,
      children,
      composer,
      topToolbar,
      ...props
    }: Record<string, any>) =>
      ReactModule.createElement(
        'AiChatContainer',
        props,
        background,
        topToolbar,
        children,
        composer,
      ),
  };
});

import { ChatWorkspace } from '@/features/chat/ui/chat-workspace';

function render(over: Record<string, unknown> = {}) {
  let renderer: any;
  act(() => {
    renderer = create(
      React.createElement(ChatWorkspace, {
        topToolbar: React.createElement('TheHeader'),
        children: React.createElement('TheContent'),
        ...over,
      } as any),
    );
  });
  return renderer;
}

describe('the chat frame around a screen that is not a conversation', () => {
  it('draws the content in Bloom’s container, with the header over it', () => {
    const renderer = render();

    expect(renderer.root.findAllByType('TheContent')).toHaveLength(1);
    expect(renderer.root.findAllByType('TheHeader')).toHaveLength(1);
  });

  it('holds a layer under the content, drawn before it', () => {
    const container = render({ background: React.createElement('TheField') }).root.findByType(
      'AiChatContainer',
    );
    const order = container.children.map((child: any) =>
      typeof child === 'string' ? child : String(child.type),
    );

    expect(order.indexOf('TheField')).toBeLessThan(order.indexOf('TheContent'));
  });

  it('leaves the window and the keyboard inset under the ownership of Bloom', () => {
    expect(render().root.findAllByType('KeyboardAvoidingView')).toHaveLength(0);
  });
});
