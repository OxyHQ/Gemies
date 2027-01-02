import React, { act, createRef, useEffect, useImperativeHandle, useState } from 'react';
import { create, type ReactTestRenderer, type ReactTestRendererJSON } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The sheet as a support desk (`support`), driven whole: the real sheet, chat, composer, thread,
 * runtime and store, over a `fetch` that answers only what a support visitor may ask for. Every
 * request is recorded, so a new hook that calls something else fails here.
 *
 * The page has NO `OxyProvider` unless a test signs somebody in: `useOxy` throws as it does there.
 */

/** Oxana's id, in the docs and here only: the host passes it. */
const OXANA = '01a2d51f-01f7-759f-9ca5-06c6d1582b0d';
const API = 'https://api.example';

interface Sent {
  method: string;
  path: string;
  headers: Record<string, string>;
  body: Record<string, unknown> | undefined;
}

const world = vi.hoisted(() => ({
  signedIn: false,
  sent: [] as Sent[],
  sockets: 0,
  /** Tokens the API no longer accepts. */
  expired: new Set<string>(),
  /** Answers the next turn instead of the usual reply. */
  turn: null as null | (() => Response),
  conversations: [] as Record<string, unknown>[],
  /** The token each conversation made here belongs to: a new one is a new visitor. */
  owners: new Map<string, string>(),
  /** Answers a turn's stream read again, or its cancellation. */
  again: null as null | ((path: string) => Response),
  toasts: [] as unknown[][],
  pill: null as null | Record<string, any>,
}));

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
const sse = (...frames: string[]) =>
  new Response(frames.map((frame) => `data: ${frame}\n\n`).join(''), { status: 200 });
const word = (content: string) => JSON.stringify({ choices: [{ index: 0, delta: { content } }] });

const named = (event: string, data: unknown) =>
  `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

const row = (id: string, agentId: string) => ({
  id,
  agentId,
  title: `Title of ${id}`,
  createdAt: '2027-01-01T00:00:00Z',
  updatedAt: '2027-01-01T00:00:00Z',
  unreadCount: 0,
});

/** The API, for both kinds of person: the allow-list of a support visitor and nothing else. */
function answer(request: Sent): Response {
  world.sent.push(request);
  const { method, path, headers } = request;
  const token = headers.Authorization?.replace('Bearer ', '') ?? '';
  if (world.expired.has(token)) {
    return json(
      { error: { code: 'support_session_required', message: 'Verify that you are human.' } },
      401,
    );
  }
  const about = path.match(/^\/v1\/conversations\/([^/?]+)/)?.[1] ?? request.body?.conversationId;
  if (typeof about === 'string' && (world.owners.get(about) ?? token) !== token) {
    return json({ error: { code: 'conversation_not_found', message: 'Not found' } }, 404);
  }
  if (path === `/v1/agents/${OXANA}/profile`) {
    return json({ id: OXANA, name: 'Oxana', color: 'teal', starters: [], features: [] });
  }
  if (method === 'GET' && path.startsWith('/v1/conversations?')) {
    return json({ conversations: world.conversations, nextCursor: null, hasMore: false });
  }
  if (path === '/v1/conversations/new') {
    const id = world.owners.size === 0 ? 'made' : `made-${world.owners.size + 1}`;
    world.owners.set(id, token);
    return json(row(id, OXANA));
  }
  if (method === 'POST' && /^\/v1\/conversations\/[^/]+\/read$/.test(path)) return json({});
  if (path.startsWith('/v1/chat/turns/')) return world.again?.(path) ?? json({}, 404);
  if (method === 'GET' && path.startsWith('/v1/conversations/')) {
    const id = path.split('/').pop() ?? '';
    return json({
      ...row(id, id === 'of-alia' ? 'another-gemie' : OXANA),
      ...(id === 'earlier' ? { unreadCount: 2 } : {}),
      messages: id.startsWith('made')
        ? []
        : [{ id: 'm1', role: 'user', content: 'An earlier question' }],
    });
  }
  if (path === '/v1/chat/completions') {
    return world.turn?.() ?? sse(word('Hello '), word('there'), '[DONE]');
  }
  return json({ error: 'forbidden' }, 403);
}

vi.mock('react-native', async () =>
  (await import('../support/native-module-stubs')).reactNativeModule({ OS: 'web' }),
);
vi.mock('react-native-reanimated', async () =>
  (await import('../support/native-module-stubs')).reanimatedModule(),
);
vi.mock('react-native-svg', async () =>
  (await import('../support/native-module-stubs')).svgModule(),
);
vi.mock('react-native-gesture-handler', async () =>
  (await import('../support/native-module-stubs')).gestureHandlerModule(),
);
vi.mock('react-native-screens', async () =>
  (await import('../support/native-module-stubs')).screensModule(),
);
vi.mock('react-native-safe-area-context', async () =>
  (await import('../support/native-module-stubs')).safeAreaModule(),
);
vi.mock('expo-blur', async () => (await import('../support/native-module-stubs')).blurModule());
vi.mock('expo-file-system', () => ({ File: class {}, Paths: {} }));
vi.mock('expo-image', () => ({ Image: 'Image' }));
vi.mock('expo-image-picker', () => ({}));
vi.mock('expo-document-picker', () => ({}));
vi.mock('expo-clipboard', () => ({ setStringAsync: async () => true }));
vi.mock('expo-haptics', () => ({}));
vi.mock('expo-web-browser', () => ({}));
vi.mock('expo-audio', () => ({}));
vi.mock('../../src/lib/keyboard', () => ({
  KeyboardSafeAreaFloor: () => null,
  KeyboardAvoidingView: ({ children }: { children?: React.ReactNode }) => children,
}));
vi.mock('../../src/lib/dictation-recorder', () => ({
  useDictationRecorder: () => ({ cancel: () => {}, start: async () => {}, stop: async () => {} }),
}));
vi.mock('../../src/components/AmbientField', () => ({ AmbientField: () => null }));
vi.mock('../../src/components/ReplyMarkdown', () => ({
  ReplyMarkdown: ({ content }: { content: string }) => React.createElement('Reply', null, content),
}));
vi.mock('socket.io-client', () => ({
  io: () => {
    world.sockets += 1;
    throw new Error('a support chat opens no socket');
  },
}));
vi.mock('@oxy.so/bloom/toast', () => {
  const say = (...args: unknown[]) => void world.toasts.push(args);
  return { toast: Object.assign(say, { error: say, info: say, success: say, dismiss: () => {} }) };
});
// The sheet's frame, mounting its content only while presented, as Bloom's does.
vi.mock('@oxy.so/bloom/bottom-sheet', () => ({
  BottomSheet: React.forwardRef(function Sheet(
    props: { children?: React.ReactNode; open?: boolean; onDismiss?: () => void },
    ref,
  ) {
    const [open, setOpen] = useState(false);
    useEffect(() => setOpen(props.open ?? false), [props.open]);
    useImperativeHandle(ref, () => ({
      present: () => setOpen(true),
      dismiss: () => {
        setOpen(false);
        props.onDismiss?.();
      },
    }));
    return open ? React.createElement('Sheet', null, props.children) : null;
  }),
}));
// The frame and the scroll are layout, which a test renderer has none of; every turn is Bloom's own.
vi.mock('@oxy.so/bloom/ai-chat', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  AiChatContainer: ({
    header,
    composer,
    children,
  }: Record<'header' | 'composer' | 'children', React.ReactNode>) =>
    React.createElement(
      'Chat',
      null,
      header ? React.createElement('ContainerHeader', null, header) : null,
      children,
      composer,
    ),
  AiChatThread: ({ children }: { children?: React.ReactNode }) =>
    React.createElement('Scroll', null, children),
}));
// Bloom's pill, recorded: what it is handed is what it draws.
vi.mock('@oxy.so/bloom/composer-panel', () => ({
  ComposerPill: (props: Record<string, unknown>) => {
    world.pill = props;
    return React.createElement('Pill', props);
  },
}));
vi.mock('@oxy.so/services/ui/client', () => {
  const outside = () => {
    throw new Error('useOxy must be used within an OxyProvider');
  };
  const session = {
    user: { id: 'u1', name: { displayName: 'Nate' } },
    isAuthenticated: true,
    canUsePrivateApi: true,
    oxyServices: {
      createLinkedClient: ({ baseURL }: { baseURL: string }) => {
        const send = async (config: {
          method: string;
          url: string;
          headers?: Record<string, string>;
          body?: string;
        }) =>
          answer({
            method: config.method,
            path: `${baseURL}${config.url}`.replace(API, ''),
            headers: config.headers ?? {},
            body: config.body === undefined ? undefined : JSON.parse(config.body),
          });
        return {
          client: {
            getSessionEpoch: () => 0,
            addTokenChangeListener: () => () => {},
            requestAuthenticatedResponse: send,
            requestResponse: send,
          },
          getAccessToken: async () => 'person',
          dispose: () => {},
        };
      },
    },
  };
  return {
    useOxy: () => (world.signedIn ? session : outside()),
    useAuth: () => outside(),
    useAppAssertion: () =>
      world.signedIn
        ? { getAppAssertion: async () => null, getAppAssertionHeaders: async () => ({}) }
        : outside(),
    useFileDownloadUrl: () => ({ url: null }),
  };
});

import { Button } from '@oxy.so/bloom/button';
import { loadBloomLocale, LocaleProvider } from '@oxy.so/bloom/locale';
import { BloomThemeProvider } from '@oxy.so/bloom/theme';
import { GemieChatSheet, type GemieChatSheetRef } from '../../src/components/GemieChatSheet';
import { SupportNotice } from '../../src/components/SupportNotice';
import { withVoiceCall } from '../../src/components/voice/withVoiceCall';
import { COPY_EN } from '../../src/lib/copy-en';
import { DEFAULT_LABELS } from '../../src/lib/labels';
import { SUPPORT_LOCALES } from '../../src/lib/support-locales';
import { AI_NOTICE_VERSION } from '../../src/lib/support-notice';
import { useComposerDraftStore } from '../../src/runtime/composer-draft-store';
import type { GemieSupport } from '../../src/runtime/support';
import { useThoughtStore } from '../../src/runtime/thought-store';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let renderer: ReactTestRenderer | undefined;
let sheet: React.RefObject<GemieChatSheetRef | null>;
/** The visitor's token as the host holds it, made here: nothing shaped like a real one is written down. */
let held: string | null;
const onSessionExpired = vi.fn<() => Promise<void>>();

const visitor = (): GemieSupport => ({
  agentId: OXANA,
  name: 'Oxana',
  credential: {
    getAccessToken: async () => held,
    extraHeaders: { 'X-Support-Tenant': 'oxy' },
    onSessionExpired,
  },
  footer: 'support@oxy.so',
});
const person = (): GemieSupport => ({ agentId: OXANA, name: 'Oxana' });

/** Long enough for reads, the stream's 50 ms flush and the turn's end. */
const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 120))));

type SheetProps = React.ComponentProps<typeof GemieChatSheet>;
async function open(props: SheetProps, Sheet: typeof GemieChatSheet = GemieChatSheet) {
  sheet = createRef<GemieChatSheetRef>();
  await act(async () => {
    renderer = create(
      <BloomThemeProvider mode="light">
        <Sheet ref={sheet} apiUrl={API} {...props} />
      </BloomThemeProvider>,
    );
  });
  expect(world.sent).toEqual([]);
  await act(async () => sheet.current?.present());
  await settle();
}
const write = async (text: string) => {
  await act(async () => world.pill?.onValueChange(text));
  await act(async () => world.pill?.onSubmit());
  await settle();
};
const calls = () => world.sent.map(({ method, path }) => `${method} ${path}`);
const turns = () => world.sent.filter(({ path }) => path === '/v1/chat/completions');
const printed = () => JSON.stringify(renderer?.toJSON());

const ON_OPEN = [
  `GET /v1/agents/${OXANA}/profile`,
  `GET /v1/conversations?limit=20&agentId=${OXANA}`,
];
/** The first message makes its conversation, which the thread that opens on it reads. */
const FIRST_MESSAGE = [
  'POST /v1/conversations/new',
  'GET /v1/conversations/made',
  'POST /v1/chat/completions',
];

beforeEach(() => {
  world.signedIn = false;
  world.sent = [];
  world.sockets = 0;
  world.expired = new Set();
  world.turn = null;
  world.conversations = [];
  world.owners = new Map();
  world.again = null;
  world.toasts = [];
  world.pill = null;
  held = 'token-1';
  onSessionExpired.mockReset();
  onSessionExpired.mockImplementation(async () => {
    held = 'token-2';
  });
  useComposerDraftStore.setState({ account: null, drafts: {} });
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) =>
    answer({
      method: init.method ?? 'GET',
      path: url.replace(API, ''),
      headers: init.headers as Record<string, string>,
      body: init.body === undefined ? undefined : JSON.parse(init.body as string),
    }),
  );
});
afterEach(async () => {
  await act(async () => renderer?.unmount());
  renderer = undefined;
  vi.unstubAllGlobals();
});

describe('a visitor with an injected credential', () => {
  it('opens, talks and talks again with these requests and no others', async () => {
    await open({ support: visitor() });
    expect(calls().sort()).toEqual([...ON_OPEN].sort());

    world.sent = [];
    await write('How do I delete my account?');
    expect(calls()).toEqual(FIRST_MESSAGE);
    expect(printed()).toContain('Hello there');

    world.sent = [];
    await write('And then?');
    expect(calls()).toEqual(['POST /v1/chat/completions']);
    expect(world.sockets).toBe(0);
  });

  it('sends the token and the host’s headers on every request', async () => {
    await open({ support: visitor() });
    await write('Hi');
    expect(calls()).toHaveLength(ON_OPEN.length + FIRST_MESSAGE.length);
    for (const { headers } of world.sent) {
      expect(headers.Authorization).toBe('Bearer token-1');
      expect(headers['X-Support-Tenant']).toBe('oxy');
      expect(headers['X-Oxy-App-Assertion']).toBeUndefined();
    }
  });

  it('keeps the host’s Ask cards out of a support dialog', async () => {
    const renderWelcomeCards = vi.fn(() => null);
    await open({ support: visitor(), renderWelcomeCards });
    expect(renderWelcomeCards).not.toHaveBeenCalled();
  });

  it('is locked to the gemie, whatever else the host passes', async () => {
    await open({
      support: visitor(),
      agent: { id: 'another-gemie' },
      model: 'ultra',
      app: 'website',
      hostTools: { definitions: [], execute: async () => ({ outcome: 'applied' }) },
      clientContext: 'The pricing page',
    });
    await write('Hi');
    expect(calls().filter((call) => call.includes('another-gemie'))).toEqual([]);
    const created = world.sent.find(({ path }) => path === '/v1/conversations/new');
    expect(created?.body).toMatchObject({ agentId: OXANA });
    const [turn] = turns();
    expect(turn?.body).toMatchObject({ agentId: OXANA, conversationId: 'made', stream: true });
    for (const key of ['model', 'deepResearch', 'mcpServerId', 'skillIds', 'host']) {
      expect(turn?.body).not.toHaveProperty(key);
    }
  });

  it('sends the last message alone, with the page, the language and the notice as fields', async () => {
    await open({ support: visitor(), clientContext: 'The pricing page', labels: { locale: 'es' } });
    await write('Hi');
    await write('And then?');
    expect(turns()[1]?.body).toMatchObject({
      messages: [{ role: 'user', content: 'And then?' }],
      clientContext: 'The pricing page',
      locale: 'es',
      aiNoticeVersion: AI_NOTICE_VERSION,
    });
    expect(turns()[1]?.body?.messages).toHaveLength(1);
  });

  it('leaves a conversation with another gemie instead of showing it', async () => {
    await open({ support: visitor() });
    await act(async () => sheet.current?.resume('of-alia'));
    await settle();
    expect(printed()).not.toContain('An earlier question');
  });

  it('opens its own earlier conversation, and marks it read', async () => {
    world.conversations = [row('earlier', OXANA)];
    await open({ support: visitor() });
    expect(printed()).toContain('Title of earlier');
    world.sent = [];
    await act(async () => sheet.current?.resume('earlier'));
    await settle();
    expect(calls()).toEqual([
      'GET /v1/conversations/earlier',
      'POST /v1/conversations/earlier/read',
    ]);
    expect(printed()).toContain('An earlier question');
  });

  it('keeps what it writes apart from the app’s own new chat', async () => {
    await open({ support: visitor() });
    await act(async () => world.pill?.onValueChange('half a question'));
    const { drafts } = useComposerDraftStore.getState();
    expect(drafts['']).toBeUndefined();
    expect(drafts[`surface:support:${OXANA}`]?.text).toBe('half a question');
  });
});

describe('the words a host hands over (`draft`)', () => {
  const draft = 'How do I delete my account?';
  /** The composer of each sheet on screen, the newest last. */
  const typed = () =>
    renderer?.root.findAllByType('Pill' as never).map((pill) => pill.props.value as string);

  it('are in the composer, unsent, until the person sends them, and do not come back', async () => {
    await open({ support: { ...visitor(), draft } });
    expect(typed()).toEqual([draft]);
    expect(calls().sort()).toEqual([...ON_OPEN].sort());

    await act(async () => world.pill?.onSubmit());
    await settle();
    expect(turns().map(({ body }) => body?.messages)).toEqual([
      [expect.objectContaining({ content: draft })],
    ]);
    expect(typed()).toEqual(['', '']);
  });

  it('stay erased while the dialog is open', async () => {
    await open({ support: { ...visitor(), draft } });
    await act(async () => world.pill?.onValueChange(''));
    await settle();
    expect(typed()).toEqual(['']);
  });

  it('never replace what the person left there', async () => {
    useComposerDraftStore
      .getState()
      .setText({ account: null, target: `surface:support:${OXANA}` }, 'half a question');
    await open({ support: { ...visitor(), draft } });
    expect(typed()).toEqual(['half a question']);
  });

  it('are the ones of this opening', async () => {
    await open({ support: visitor() });
    expect(typed()).toEqual(['']);
    await act(async () => sheet.current?.dismiss());
    await act(async () => {
      renderer?.update(
        <BloomThemeProvider mode="light">
          <GemieChatSheet ref={sheet} apiUrl={API} support={{ ...visitor(), draft }} />
        </BloomThemeProvider>,
      );
      sheet.current?.present();
    });
    await settle();
    expect(typed()).toEqual([draft]);
  });
});

describe('an expired session', () => {
  it('on opening asks the host for a new one once, and reads with it', async () => {
    world.expired.add('token-1');
    await open({ support: visitor() });
    expect(onSessionExpired).toHaveBeenCalledTimes(1);
    const read = world.sent.filter(({ headers }) => headers.Authorization === 'Bearer token-2');
    expect(read.map(({ method, path }) => `${method} ${path}`).sort()).toEqual([...ON_OPEN].sort());
    expect(world.toasts).toEqual([]);
  });

  it('sends a turn refused mid-conversation once, in a new conversation of the new visitor', async () => {
    await open({ support: visitor() });
    await write('Hi');
    world.sent = [];
    world.expired.add('token-1');
    await write('Still there?');
    await settle();
    expect(onSessionExpired).toHaveBeenCalledTimes(1);
    expect(calls()).toEqual([
      'POST /v1/chat/completions',
      'POST /v1/conversations/new',
      'GET /v1/conversations/made-2',
      'POST /v1/chat/completions',
    ]);
    expect(turns()[1]).toMatchObject({
      headers: { Authorization: 'Bearer token-2' },
      body: { conversationId: 'made-2', messages: [{ content: 'Still there?' }] },
    });
    expect(printed()).toContain('Still there?');
    expect(printed()).toContain('Hello there');
    expect(world.toasts).toEqual([]);

    world.sent = [];
    await write('Good');
    expect(calls()).toEqual(['POST /v1/chat/completions']);
  });

  it('does the same when the host renewed the token by itself', async () => {
    await open({ support: visitor() });
    await write('Hi');
    held = 'token-2';
    world.sent = [];
    await write('Still there?');
    await settle();
    expect(calls()).toEqual(
      ['POST /v1/conversations/new', ...FIRST_MESSAGE.slice(1)].map((call) =>
        call.replace('/made', '/made-2'),
      ),
    );
    expect(onSessionExpired).not.toHaveBeenCalled();
  });

  it('survives an expiry between making a conversation and its first turn', async () => {
    await open({ support: visitor() });
    const create = world.owners.set.bind(world.owners);
    world.owners.set = (id, token) => {
      if (id === 'made') world.expired.add('token-1');
      return create(id, token);
    };
    await write('Hi');
    await settle();
    expect(turns().at(-1)?.body).toMatchObject({ conversationId: 'made-2' });
    expect(turns()).toHaveLength(2);
    expect(printed()).toContain('Hello there');
  });

  it('forgets the last visitor’s conversations', async () => {
    world.conversations = [row('earlier', OXANA)];
    await open({ support: visitor() });
    expect(printed()).toContain('Title of earlier');
    world.conversations = [];
    world.expired.add('token-1');
    await act(async () => sheet.current?.resume('earlier'));
    await settle();
    expect(printed()).not.toContain('Title of earlier');
    expect(printed()).not.toContain('An earlier question');
  });

  it('keeps the message with Retry when no new session comes, and never says the code', async () => {
    await open({ support: visitor() });
    await write('Hi');
    world.expired.add('token-1');
    onSessionExpired.mockImplementationOnce(async () => {
      held = null;
    });
    world.sent = [];
    await write('Still there?');
    expect(turns()).toHaveLength(1);
    expect(printed()).toContain('Still there?');
    expect(world.toasts).toHaveLength(1);
    const [line, options] = world.toasts[0] as [string, { action?: { onClick: () => void } }];
    expect(line).toContain("Oxana couldn't answer");
    expect(JSON.stringify(world.toasts)).not.toMatch(/session_required|Verify/);

    // The host got one meanwhile: Retry goes through.
    held = 'token-3';
    await act(async () => options.action?.onClick());
    await settle();
    await settle();
    expect(turns().at(-1)).toMatchObject({
      headers: { Authorization: 'Bearer token-3' },
      body: { conversationId: 'made-2', messages: [{ content: 'Still there?' }] },
    });
  });

  it('sends nothing at all without a token', async () => {
    held = null;
    onSessionExpired.mockImplementation(async () => undefined);
    await open({ support: visitor() });
    await write('Hi');
    expect(world.sent).toEqual([]);
    expect(JSON.stringify(world.toasts)).not.toMatch(/session_required|Verify/);
  });
});

describe('a turn that goes wrong', () => {
  it('tells a limit as a failed turn and leaves the composer open', async () => {
    await open({ support: visitor() });
    world.turn = () => json({ error: { message: 'Too many messages today', code: 'LIMIT' } }, 429);
    await write('Hi');
    expect(calls()).not.toContain('DELETE /v1/conversations/made');
    // In the chat's own words, never the server's.
    expect(JSON.stringify(world.toasts)).toContain("You've sent too many messages");
    expect(JSON.stringify(world.toasts)).not.toMatch(/today|LIMIT/);
    expect(world.pill?.placeholder).toContain('Oxana');
    world.turn = null;
    world.sent = [];
    await write('Again');
    expect(calls()).toEqual(['POST /v1/chat/completions']);
  });

  it('reads a dropped stream again from where it broke', async () => {
    await open({ support: visitor() });
    world.turn = () => sse(word('Half an ans'));
    world.again = () => sse(word('wer, whole'), '[DONE]');
    await write('Hi');
    await vi.waitFor(async () => {
      await settle();
      expect(printed()).toContain('Half an answer, whole');
    }, 5_000);
    expect(calls().at(-1)).toMatch(/^GET \/v1\/chat\/turns\/[\w-]+\/stream\?.*conversationId=made/);
    expect(world.toasts).toEqual([]);
  });

  it('stops on the server', async () => {
    await open({ support: visitor() });
    world.turn = () =>
      new Response(
        new ReadableStream({
          start: (controller) =>
            controller.enqueue(new TextEncoder().encode(`data: ${word('Going on')}\n\n`)),
        }),
      );
    world.again = () => json({ state: 'cancelled' });
    // A real `fetch` fails its body when the signal aborts.
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      const response = answer({
        method: init.method ?? 'GET',
        path: url.replace(API, ''),
        headers: init.headers as Record<string, string>,
        body: init.body === undefined ? undefined : JSON.parse(init.body as string),
      });
      const reader = response.body?.getReader();
      return new Response(
        new ReadableStream({
          start(controller) {
            init.signal?.addEventListener('abort', () =>
              controller.error(new DOMException('Aborted', 'AbortError')),
            );
          },
          async pull(controller) {
            const next = await reader?.read();
            if (!next || next.done) controller.close();
            else controller.enqueue(next.value);
          },
        }),
        { status: response.status },
      );
    });
    await write('Hi');
    expect(world.pill?.busy).toBe(true);
    await act(async () => world.pill?.onStop());
    await settle();
    expect(world.pill?.busy).toBe(false);
    expect(calls().at(-1)).toMatch(/^POST \/v1\/chat\/turns\/[\w-]+\/cancel$/);
    expect(world.sent.at(-1)?.body).toEqual({ conversationId: 'made' });
    expect(printed()).toContain('Going on');
  });
});

describe('support’s own events', () => {
  /** The host's line and whether it is set apart. */
  const standsOut = () =>
    (renderer?.root.findAllByType(SupportNotice) ?? []).some(
      (notice) => notice.findAllByType(Button)[0]?.props.appearance === 'outline',
    );
  const answered = (kind: string) => () =>
    new Response(
      named('alia.support', { eventVersion: 1, kind, conversationId: 'made' }) +
        `data: ${word('Write to support@oxy.so')}\n\ndata: [DONE]\n\n`,
    );

  it.each(['busy', 'turnLimit'])(
    'tells %s as an answer and brings the footer out',
    async (kind) => {
      await open({ support: visitor() });
      world.turn = answered(kind);
      await write('Hi');
      expect(printed()).toContain('Write to support@oxy.so');
      expect(world.toasts).toEqual([]);
      expect(standsOut()).toBe(true);
      // The next answer is hers again.
      world.turn = null;
      await write('Again');
      expect(standsOut()).toBe(false);
    },
  );

  it('tells an off-topic refusal as an answer, and no more', async () => {
    await open({ support: visitor() });
    world.turn = answered('offTopic');
    await write('Hi');
    expect(printed()).toContain('Write to support@oxy.so');
    expect(standsOut()).toBe(false);
  });

  it('brings the footer out when too many messages were sent', async () => {
    await open({ support: visitor() });
    world.turn = () =>
      json({ error: { code: 'support_rate_limited', message: 'Too many messages.' } }, 429);
    await write('Hi');
    expect(standsOut()).toBe(true);
  });

  it('tells the host of a ticket she opened, once', async () => {
    const onHandoff = vi.fn();
    await open({ support: { ...visitor(), onHandoff } });
    const handoff = { ticketId: 't-1', ticketToken: 'way-back', conversationId: 'made' };
    world.turn = () =>
      new Response(
        named('alia.handoff', { eventVersion: 1, ...handoff }) +
          `data: ${word('A person will write to you')}\n\ndata: [DONE]\n\n`,
      );
    await write('I want a person');
    expect(onHandoff.mock.calls).toEqual([[handoff]]);
    expect(printed()).toContain('A person will write to you');
  });

  const talkToPerson = () =>
    renderer?.root.findAllByType(SupportNotice).at(-1)?.findAllByType(Button)[0];

  it('hands the host what its form needs when a person is asked for', async () => {
    const onRequestHuman = vi.fn();
    await open({ support: { ...visitor(), onRequestHuman }, labels: { locale: 'fr-CA' } });
    await write('Bonjour');
    expect(printed()).toContain('Parler à une personne');
    await act(async () => talkToPerson()?.props.onPress());
    expect(onRequestHuman.mock.calls).toEqual([
      [
        {
          agentId: OXANA,
          conversationId: 'made',
          locale: 'fr-CA',
          aiNoticeVersion: AI_NOTICE_VERSION,
          transcript: [
            { role: 'user', content: 'Bonjour' },
            { role: 'assistant', content: 'Hello there' },
          ],
        },
      ],
    ]);
    expect(standsOut()).toBe(false);
  });

  it('brings the footer out when the host has no form', async () => {
    await open({ support: visitor() });
    await act(async () => talkToPerson()?.props.onPress());
    expect(standsOut()).toBe(true);
  });
});

describe('what a support chat shows', () => {
  it('has words and send: no mic, attachments, menu, levels, voice or share', async () => {
    const WithVoice = withVoiceCall(GemieChatSheet, 'GemieChatSheet') as typeof GemieChatSheet;
    await open({ support: visitor(), onShare: () => {} }, WithVoice);
    const check = () => {
      expect(world.pill).toMatchObject({ showVoice: false, addMenu: [], permissions: [] });
      expect(world.pill?.emptyAction).toBeUndefined();
      for (const label of ['Start voice', 'Share', 'Read aloud', 'Regenerate', 'Edit', 'Like']) {
        expect(printed()).not.toContain(`"${label}"`);
      }
    };
    check();
    await write('Hi');
    check();
    expect(printed()).toContain('Copy');
  });

  it('says it is an AI, in the person’s language, with the host’s footer, before any request answers', async () => {
    const waiting = visitor();
    // The host is still running its challenge.
    const credential = { getAccessToken: () => new Promise<string | null>(() => {}) };
    await open({ support: { ...waiting, credential }, labels: { locale: 'de-AT' } });
    expect(world.sent).toEqual([]);
    expect(printed()).toContain(
      'Sie sprechen mit Oxana, einem KI-Assistenten, nicht mit einem Menschen.',
    );
    expect(printed()).toContain('support@oxy.so');
  });

  it('keeps the notice on the open conversation', async () => {
    await open({ support: visitor() });
    await write('Hi');
    const sheets = renderer?.root.findAllByType('Sheet' as never) ?? [];
    expect(sheets).toHaveLength(2);
    for (const one of sheets) {
      expect(
        one.findAll((node) => node.children.includes('support@oxy.so')).length,
      ).toBeGreaterThan(0);
    }
  });
});

describe('the conversation bar over the thread', () => {
  // The container scrolls its thread UNDER any header it owns, and the bar has no scrim: a reply a
  // little taller than the sheet (a window resized to 360px re-wraps it into exactly that) was left
  // scrolled to its end with the first message under the bar's buttons. The bar is in flow above
  // the container instead, so the thread's viewport starts at its foot at any width.
  const isBack = (node: { props?: Record<string, unknown> }) =>
    node.props?.accessibilityLabel === 'Back';
  const sheetsJson = (nodes: ReactTestRendererJSON[]): ReactTestRendererJSON[] =>
    nodes.flatMap((node) =>
      node.type === 'Sheet'
        ? [node]
        : sheetsJson(
            (node.children ?? []).filter((c): c is ReactTestRendererJSON => typeof c !== 'string'),
          ),
    );

  it('is laid out above the thread’s container, never inside the one that scrolls under it', async () => {
    await open({ support: visitor() });
    await write('¿Qué es Oxy?');
    const sheets = renderer?.root.findAllByType('Sheet' as never) ?? [];
    expect(sheets).toHaveLength(2);
    const conversation = sheets[1];
    expect(conversation.findAll(isBack).length).toBeGreaterThan(0);

    // Not in the container, whose own header slot is an empty element...
    const chat = conversation.findByType('Chat' as never);
    expect(chat.findAll(isBack)).toEqual([]);
    expect(chat.findByType('ContainerHeader' as never).props.children.props).toEqual({});

    // ...but before it in the same column.
    const column = JSON.stringify(
      sheetsJson([renderer?.toJSON()].flat() as ReactTestRendererJSON[])[1],
    );
    expect(column.indexOf('"Back"')).toBeGreaterThan(-1);
    expect(column.indexOf('"Back"')).toBeLessThan(column.indexOf('"type":"Chat"'));
  });

  it('is not drawn over the welcome, which has no thread to scroll under it', async () => {
    await open({ support: visitor() });
    const sheets = renderer?.root.findAllByType('Sheet' as never) ?? [];
    expect(sheets).toHaveLength(1);
    expect(sheets[0].findAll(isBack)).toEqual([]);
  });
});

describe('a signed-in person', () => {
  it('gets the same desk over their own session', async () => {
    world.signedIn = true;
    await open({ support: person() });
    expect(calls().sort()).toEqual([...ON_OPEN].sort());
    await write('Hi');
    expect(calls().slice(2)).toEqual(FIRST_MESSAGE);
    expect(turns()[0]?.body).toMatchObject({ agentId: OXANA });
    expect(world.pill).toMatchObject({ showVoice: false, addMenu: [], permissions: [] });
    expect(world.sockets).toBe(0);
    expect(printed()).toContain('You are talking to Oxana, an AI assistant, not a person.');
  });
});

describe('the language of the host’s page', () => {
  /** The chat's own English, parameters and all: none of it may be on a translated screen. */
  const ENGLISH = [
    ...Object.values(COPY_EN).flatMap((entry) =>
      typeof entry === 'string' ? [entry] : Object.values(entry),
    ),
    ...Object.values(DEFAULT_LABELS).flatMap((label) => (typeof label === 'string' ? [label] : [])),
    DEFAULT_LABELS.placeholder('{{name}}'),
    DEFAULT_LABELS.activity('{{name}}', 'writing'),
    DEFAULT_LABELS.activity('{{name}}', 'tool'),
    DEFAULT_LABELS.activity('{{name}}', 'thinking'),
  ]
    .filter((words) => /[a-z]{3}/i.test(words.replace(/\{\{\w+\}\}|%\{\w+\}/g, '')))
    .map(
      (words) =>
        new RegExp(
          `^${words
            .replace(/[.*+?^$()|[\]\\]/g, '\\$&')
            .replace(/\{\{\w+\}\}|%\{\w+\}/g, '.+')
            .replace(/[{}]/g, '\\$&')}$`,
        ),
    );
  const SPOKEN = /^(children|label|title|placeholder|description|hint|aria-label|.*Label|.*Hint)$/;

  /** Every string a person reads or hears, with the pill's and the toasts' of this moment. */
  function said(): string[] {
    const words: string[] = [];
    const read = (value: unknown, key = 'children'): void => {
      if (typeof value === 'string') {
        if (SPOKEN.test(key)) words.push(value);
      } else if (Array.isArray(value)) {
        for (const one of value) read(one, key);
      } else if (value !== null && typeof value === 'object') {
        for (const [name, one] of Object.entries(value)) {
          read(one, name === 'children' ? 'children' : name);
        }
      }
    };
    read(renderer?.toJSON());
    for (const label of Object.values(world.pill?.labels ?? {})) read(label);
    read(world.pill?.placeholder);
    for (const [line, options] of world.toasts) {
      read(line);
      read((options as { description?: string } | undefined)?.description);
      read((options as { action?: { label: string } } | undefined)?.action?.label);
    }
    return words;
  }

  /** The whole dialog: its opening, a turn with her tools, its details, and every way it fails. */
  async function everything(props: SheetProps): Promise<string[]> {
    const words = new Set<string>();
    const note = () => {
      for (const one of said()) words.add(one);
    };
    world.conversations = [row('earlier', OXANA)];
    await open(props);
    note();
    world.turn = () =>
      new Response(
        ['support_search_knowledge', 'support_handoff_to_human', 'support_list_invoices']
          .map(
            (name, index) =>
              `data: ${JSON.stringify({
                choices: [
                  {
                    index: 0,
                    delta: {
                      tool_calls: [{ id: `c${index}`, function: { name, arguments: '{}' } }],
                    },
                  },
                ],
              })}\n\n${named('alia.tool_result', { tool_call_id: `c${index}`, name, output: {} })}`,
          )
          .concat(`data: ${word('42')}\n\ndata: [DONE]\n\n`)
          .join(''),
      );
    await write('1');
    note();
    const details = renderer?.root
      .findAll((node) => typeof node.props.accessibilityHint === 'string' && node.props.onPress)
      .at(-1);
    await act(async () => details?.props.onPress());
    await settle();
    note();
    for (const tab of ['sources', 'activity']) {
      await act(async () => useThoughtStore.getState().setTab(tab as 'sources'));
      note();
    }
    for (const [status, code] of [
      [429, 'support_rate_limited'],
      [413, 'message_too_long'],
      [500, 'server_error'],
      [404, 'agent_unavailable'],
    ] as const) {
      world.turn = () => json({ error: { code, message: 'The words of the server' } }, status);
      await write('2');
      note();
    }
    world.turn = () => {
      throw new TypeError('Failed to fetch');
    };
    await write('3');
    note();
    return [...words];
  }

  it.each(Object.keys(SUPPORT_LOCALES))('is the whole dialog’s in %s', async (language) => {
    await loadBloomLocale(language);
    const words = await everything({ support: visitor(), labels: { locale: language } });
    const { copy, labels } = SUPPORT_LOCALES[language] as (typeof SUPPORT_LOCALES)[string];
    const expected = new Set([...Object.values(copy), ...Object.values(labels)]);
    const english = words.filter(
      (one) => !expected.has(one) && ENGLISH.some((words) => words.test(one)),
    );
    expect(english).toEqual([]);
    expect(words.filter((one) => /server|fetch|unavailable/i.test(one))).toEqual([]);
    // In another script English shows whoever wrote it, Bloom included, which has no Korean.
    if (['ar', 'bn', 'hi', 'ja', 'ko', 'ru', 'zh'].includes(language)) {
      const latin = words.filter((one) =>
        /[a-z]{3}/i.test(one.replace(/Oxana|Title of earlier|support@oxy\.so/g, '')),
      );
      expect(latin).toEqual(language === 'ko' ? ['Agent avatar'] : []);
    }
    for (const key of [
      'chat.support.tooManyMessages',
      'chat.support.messageTooLong',
      'tasks.tool.done.support_search_knowledge',
      'tasks.tool.done.support_handoff_to_human',
      'thought.noSources',
      'chat.copy',
    ] as const) {
      expect(words, key).toContain(copy[key]);
    }
    for (const label of ['composerSend', 'recentConversations', 'back'] as const) {
      expect(words, label).toContain(labels[label]);
    }
  });

  it('follows BloomProvider’s when the host passes none', async () => {
    await loadBloomLocale('fr');
    sheet = createRef<GemieChatSheetRef>();
    await act(async () => {
      renderer = create(
        <BloomThemeProvider mode="light">
          <LocaleProvider locale="fr-CA">
            <GemieChatSheet ref={sheet} apiUrl={API} support={visitor()} />
          </LocaleProvider>
        </BloomThemeProvider>,
      );
    });
    await act(async () => sheet.current?.present());
    await settle();
    expect(printed()).toContain('comment puis-je vous aider');
    expect(printed()).toContain('Parler à une personne');
  });

  it('keeps what the host says itself, over the dialog’s language', async () => {
    await open({ support: visitor(), labels: { locale: 'de', greeting: 'Servus' } });
    expect(printed()).toContain('Servus');
    expect(world.pill?.labels.send).toBe(SUPPORT_LOCALES.de?.labels.composerSend);
  });

  it('offers no retry for a message that is too long', async () => {
    await open({ support: visitor() });
    world.turn = () => json({ error: { code: 'message_too_long', message: 'At most 1000' } }, 413);
    await write('Hi');
    const [line, options] = world.toasts[0] as [string, { description: string; action?: unknown }];
    expect(line).toBe("Oxana couldn't answer right now.");
    expect(options.description).toBe('Your message is too long. Send a shorter one.');
    expect(options.action).toBeUndefined();
  });
});
