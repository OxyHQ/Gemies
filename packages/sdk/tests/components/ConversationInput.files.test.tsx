import type React from 'react';
import type { Composer } from '@oxy.so/bloom/composer';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, expectTypeOf, it, vi } from 'vitest';

/**
 * The composer as a place files arrive: dropped on it, sent on their own, and
 * failing to read.
 *
 * `useComposerDropTarget` and `ComposerDropOverlay` were written and imported
 * nowhere, so on web a file dropped on the composer did what the browser does
 * by default — navigated the tab to it. `drop-zone.test.tsx` pins the hook;
 * this pins that the composer MOUNTS it, on its own element, into the same
 * intake a paste uses. Bloom's panel is stubbed to capture its props: what is
 * asserted is what Alia hands it.
 */

const panel = vi.hoisted(() => ({ props: null as Record<string, unknown> | null }));
const toastError = vi.hoisted(() => vi.fn());
const loader = vi.hoisted(() => ({ phase: null as string | null }));
const richFormModule = vi.hoisted(() => ({
  loading: undefined as Promise<void> | undefined,
  started: undefined as (() => void) | undefined,
}));

vi.mock('react-native', async () => {
  const ReactModule = await import('react');
  return {
    ...(await import('../support/style-stubs')).reactNativeStyles,
    Platform: { OS: 'web' },
    View: ({ children, ...props }: React.PropsWithChildren<Record<string, unknown>>) =>
      ReactModule.createElement('View', props, children),
  };
});
vi.mock('../../src/components/RichMessageForm', async () => {
  richFormModule.started?.();
  await richFormModule.loading;
  const { createElement } = await import('react');
  return { default: (props: Record<string, unknown>) => createElement('RichMessageForm', props) };
});
vi.mock('react-native-svg', () => ({ default: 'Svg', Svg: 'Svg', Path: 'Path' }));
vi.mock('@oxy.so/bloom/chat-composer', () => ({ ComposerBanner: 'ComposerBanner' }));
vi.mock('@oxy.so/bloom/composer', () => ({
  Composer: (props: Record<string, unknown>) => {
    panel.props = props;
    return null;
  },
}));
vi.mock('@oxy.so/bloom/composer-loader', () => ({
  ComposerLoader: ({ phase, children }: React.PropsWithChildren<{ phase?: string }>) => {
    loader.phase = phase ?? null;
    return children;
  },
}));
vi.mock('@oxy.so/bloom/typography', async () => {
  const ReactModule = await import('react');
  return {
    Text: ({ children, ...props }: React.PropsWithChildren<Record<string, unknown>>) =>
      ReactModule.createElement('Text', props, children),
  };
});
vi.mock('@oxy.so/bloom/chip', () => ({ Chip: () => null }));
vi.mock('@oxy.so/bloom/icons/RiChat3Line', () => ({ RiChat3Line: () => null }));
vi.mock('@oxy.so/bloom/list', () => ({ ListItem: () => null }));
vi.mock('@oxy.so/bloom/questionnaire', () => ({ Questionnaire: () => null }));
vi.mock('@oxy.so/bloom/toast', () => ({ toast: { error: toastError } }));
vi.mock('../../src/lib/keyboard', () => ({
  KeyboardAvoidingView: ({ children }: React.PropsWithChildren) => children,
}));
vi.mock('../../src/hooks/useDictation', () => ({
  useDictation: () => ({
    state: 'idle',
    isRecording: false,
    isTranscribing: false,
    error: null,
    errorCode: null,
    remainingMs: null,
    canRetry: false,
    start: vi.fn(),
    stop: vi.fn(async () => null),
    retry: vi.fn(async () => null),
    cancel: vi.fn(),
  }),
}));

import { ConversationInput } from '../../src/components/ConversationInput';
import * as attachmentReader from '../../src/lib/deferred/image-data-url';
import { buildMessageContent } from '../../src/runtime/attachment-utils';
import { QuestionCard } from '../../src/components/QuestionCard';
import { composerTiles } from '../../src/lib/attachment-tiles';
import type { IntakeItem } from '../../src/hooks/useAttachmentIntake';
import { DEFAULT_LABELS } from '../../src/lib/labels';
import type { GemieAttachment } from '../../src/types';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

type Listener = (event: unknown) => void;

/** The composer's host element, as `document.getElementById` hands it back. */
let listeners: Map<string, Set<Listener>>;
let lookedUp: string[];
let renderer: ReactTestRenderer | null = null;

/** Whether the next read fails or lands; a failed one exercises the retry. */
let readSucceeds = false;
class ScriptedReader {
  onprogress: unknown = null;
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  result: string | null = null;
  readAsDataURL() {
    if (readSucceeds) {
      this.result = 'data:image/png;base64,AA';
      this.onload?.();
    } else this.onerror?.();
  }
  abort() {}
}

beforeEach(() => {
  listeners = new Map();
  lookedUp = [];
  panel.props = null;
  loader.phase = null;
  toastError.mockClear();
  const element = {
    addEventListener: (type: string, listener: Listener) => {
      const set = listeners.get(type) ?? new Set<Listener>();
      set.add(listener);
      listeners.set(type, set);
    },
    removeEventListener: (type: string, listener: Listener) =>
      listeners.get(type)?.delete(listener),
  };
  vi.stubGlobal('document', {
    getElementById: (id: string) => {
      lookedUp.push(id);
      return element;
    },
    addEventListener: () => {},
    removeEventListener: () => {},
  });
  vi.stubGlobal('FileReader', ScriptedReader);
  readSucceeds = false;
  URL.createObjectURL = vi.fn(() => 'blob:http://app/dropped');
});

afterEach(() => {
  act(() => renderer?.unmount());
  renderer = null;
  vi.unstubAllGlobals();
});

function fire(type: string, files: File[] = []) {
  const event = {
    preventDefault: vi.fn(),
    dataTransfer: { types: ['Files'], files, dropEffect: '' },
  };
  act(() => {
    for (const listener of [...(listeners.get(type) ?? [])]) listener(event);
  });
  return event;
}

it('preserves the SDK’s original component and prop types for existing consumers', () => {
  type Public = typeof import('../../src/index');
  expectTypeOf<Public['GemieComposer']>().toEqualTypeOf<Public['ConversationInput']>();
  expectTypeOf<import('../../src/index').GemieComposerProps>().toEqualTypeOf<
    import('../../src/index').ConversationInputProps
  >();
  expectTypeOf<import('../../src/index').GemieComposerQuestions>().toEqualTypeOf<
    import('../../src/index').ConversationInputQuestions
  >();
  expectTypeOf<import('../../src/index').GemieComposerSuggestions>().toEqualTypeOf<
    import('../../src/index').ConversationInputSuggestions
  >();
});

function mount(props: Partial<React.ComponentProps<typeof ConversationInput>> = {}) {
  act(() => {
    renderer = create(
      <ConversationInput value="" onValueChange={() => {}} onSubmit={() => {}} {...props} />,
    );
  });
}

const overlay = () =>
  renderer!.root.findAll(
    (node) => node.type === ('View' as never) && node.props.accessibilityRole === 'alert',
  );

describe('the composer while a turn runs', () => {
  it('lights the loader around the pill, which hands it its surface and frosts its controls', () => {
    mount({ busy: true });
    expect(loader.phase).toBe('streaming');
    expect(panel.props).toMatchObject({ busy: true, surface: false, frosted: true });
  });

  it('lets Bloom place the emoji control and trace just the middle chat capsule', () => {
    const send = vi.fn();
    const stop = vi.fn();
    mount({ layout: 'chat', value: 'Un mensaje más', busy: true, onSubmit: send, onStop: stop });
    const props = panel.props as React.ComponentProps<typeof Composer>;
    expect(props).toMatchObject({ busy: false, disabled: false });
    expect(props.onStop).toBeUndefined();
    props.onSubmit?.('Un mensaje más');
    expect(send).toHaveBeenCalledOnce();
    expect(stop).not.toHaveBeenCalled();
    expect(loader.phase).toBeNull();
    const insert = vi.fn();
    const button = props.renderEmojiPicker!(insert) as React.ReactElement<{
      insertEmoji: typeof insert;
    }>;
    expect(button.props.insertEmoji).toBe(insert);
    const surface = props.renderChatSurface!('draft', 23) as React.ReactElement;
    expect(surface.props).toMatchObject({ phase: 'streaming', radius: 23, children: 'draft' });
  });

  it('gives a compact group prompt its own accessible name', () => {
    mount({ layout: 'chat', placeholder: 'Message', inputLabel: 'Message the group' });
    expect(panel.props).toMatchObject({
      placeholder: 'Message',
      compactPlaceholder: 'Message',
      labels: { message: 'Message the group' },
    });
  });

  it('keeps the Alia composer on its own prompt controls', () => {
    mount({ layout: 'pill' });
    expect(panel.props?.renderEmojiPicker).toBeUndefined();
    expect(panel.props?.renderChatSurface).toBeUndefined();
    expect(loader.phase).toBe('idle');
  });

  it('leaves the loader dark when idle', () => {
    mount();
    expect(loader.phase).toBe('idle');
    expect(panel.props).toMatchObject({ busy: false, surface: false, frosted: false });
  });

  it('passes the request phase to the loader without changing composer busy behavior', () => {
    mount({ busy: true, loaderPhase: 'error' });
    expect(loader.phase).toBe('error');
    expect(panel.props).toMatchObject({ busy: true, frosted: true });
  });
});

describe('a draft of diff comments alone', () => {
  const comment = {
    id: 'k1',
    path: 'src/a.ts',
    range: { from: { side: 'new', line: 1 }, to: { side: 'new', line: 1 } },
    lines: { side: 'new', start: 1, end: 1 },
    snippet: '+b',
    text: 'Why?',
  } as const;
  const emptyAction = 'voice';

  it('is something to send: send is live and takes the empty draft’s place', () => {
    mount({ emptyAction });
    expect(panel.props).toMatchObject({ disabled: true, emptyAction });

    act(() => renderer?.unmount());
    mount({ emptyAction, diffComments: [comment] });
    expect(panel.props).toMatchObject({ disabled: false, emptyAction: undefined });
  });
});

describe('media selected on the system keyboard', () => {
  const image = {
    uri: 'file:///cache/bloom/sticker.webp',
    name: 'sticker.webp',
    mimeType: 'image/webp',
    size: 352,
  };

  it('appends each selection to the draft and preserves the reply and text until Send', () => {
    const added: GemieAttachment[] = [];
    const change = vi.fn();
    const send = vi.fn();
    mount({
      layout: 'chat',
      value: 'See this',
      onValueChange: change,
      onSubmit: send,
      replyTo: { messageId: 'msg1', role: 'assistant', text: 'What do you think?' },
      onAddAttachment: (attachment) => added.push(attachment),
    });
    const reply = panel.props?.replyPreview;
    expect(reply).toBeTruthy();
    const pick = panel.props?.onKeyboardImage as (item: typeof image) => void;
    act(() => {
      pick(image);
      pick(image);
    });
    expect(added).toMatchObject([
      { ...image, type: 'image' },
      { ...image, type: 'image' },
    ]);
    expect(added[0]?.id).not.toBe(added[1]?.id);
    expect(panel.props).toMatchObject({ value: 'See this', replyPreview: reply });
    expect(change).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it('removes only the chosen image and reads the remaining bytes on explicit Send', async () => {
    const added: GemieAttachment[] = [];
    const remove = (id: string) => {
      added.splice(
        added.findIndex((a) => a.id === id),
        1,
      );
    };
    const reader = vi.fn(async () => 'data:image/webp;base64,QkM=');
    const readModule = vi
      .spyOn(attachmentReader, 'loadImageDataUrl')
      .mockResolvedValueOnce({ imageUriToDataUrl: reader });
    try {
      const send = vi.fn(() => buildMessageContent('caption', added));
      const props = {
        layout: 'chat' as const,
        value: 'caption',
        attachments: added,
        onValueChange: vi.fn(),
        onAddAttachment: (a: GemieAttachment) => added.push(a),
        onRemoveAttachment: remove,
        onSubmit: send,
      };
      mount(props);
      const pick = panel.props?.onKeyboardImage as (item: typeof image) => void;
      act(() => {
        pick(image);
        pick({ ...image, uri: 'file:///cache/bloom/second.webp' });
      });
      act(() => renderer?.update(<ConversationInput {...props} attachments={[...added]} />));
      const panelProps = panel.props as React.ComponentProps<typeof Composer>;
      expect(panelProps.attachments).toHaveLength(2);
      const first = added[0];
      if (!first) throw new Error('The first selected image is missing');
      act(() => panelProps.onRemoveAttachment?.(first.id));
      expect(readModule).not.toHaveBeenCalled();
      await act(async () => {
        await panelProps.onSubmit?.('caption');
      });
      expect(send).toHaveBeenCalledOnce();
      await expect(send.mock.results.at(0)?.value).resolves.toEqual({
        content: [
          { type: 'text', text: 'caption' },
          { type: 'image_url', image_url: { url: 'data:image/webp;base64,QkM=' } },
        ],
        dropped: [],
      });
      expect(reader).toHaveBeenCalledExactlyOnceWith(
        'file:///cache/bloom/second.webp',
        'image/webp',
      );
    } finally {
      readModule.mockRestore();
    }
  });

  it('only registers for media when the draft takes images', () => {
    for (const props of [
      {},
      { disabled: true, onAddAttachment: vi.fn() },
      { busy: true, onAddAttachment: vi.fn() },
      { attachmentKinds: ['document'] as const, onAddAttachment: vi.fn() },
    ]) {
      mount(props);
      expect(panel.props?.onKeyboardImage).toBeUndefined();
      act(() => renderer?.unmount());
    }
  });

  it('rejects unreadable or oversized content without altering the draft', () => {
    const add = vi.fn();
    mount({ onAddAttachment: add });
    const pick = panel.props?.onKeyboardImage as (item: typeof image) => void;
    act(() => pick({ ...image, uri: 'content://expired' }));
    act(() => pick({ ...image, size: 21 * 1024 * 1024 }));
    expect(toastError).toHaveBeenCalledTimes(2);
    expect(add).not.toHaveBeenCalled();
  });

  it('announces failure from the provider without adding an empty tile', () => {
    const add = vi.fn();
    mount({ onAddAttachment: add });
    const reject = panel.props?.onKeyboardImageError as (
      reason: 'unreadable' | 'too-large',
    ) => void;
    act(() => reject('too-large'));
    expect(toastError).toHaveBeenLastCalledWith(DEFAULT_LABELS.fileTooLarge('Photo', '20 MB'));
    act(() => reject('unreadable'));
    expect(toastError).toHaveBeenLastCalledWith(DEFAULT_LABELS.fileReadFailed('Photo'));
    expect(add).not.toHaveBeenCalled();
  });
});

describe('dropping files on the composer', () => {
  it('listens on its own element, the one the paste target uses', () => {
    mount();
    const host = renderer!.root.findAll((node) => typeof node.props.id === 'string')[0];

    expect(lookedUp).toContain(host.props.id);
    expect(listeners.get('drop')?.size).toBe(1);
  });

  it('draws the drop hint while a file is over it, and takes the file', () => {
    const added: GemieAttachment[] = [];
    mount({ attachments: [], onAddAttachment: (a) => added.push(a) });

    fire('dragenter');
    expect(overlay()).toHaveLength(1);

    const pdf = new File(['%PDF'], 'notes.pdf', { type: 'application/pdf' });
    const drop = fire('drop', [pdf]);

    expect(drop.preventDefault).toHaveBeenCalled();
    expect(overlay()).toHaveLength(0);
    expect(added).toMatchObject([
      { name: 'notes.pdf', type: 'document', uri: 'blob:http://app/dropped' },
    ]);
  });

  it('takes nothing while a turn is running, and says so', () => {
    const added: GemieAttachment[] = [];
    mount({ busy: true, attachments: [], onAddAttachment: (a) => added.push(a) });

    fire('dragenter');
    expect(overlay()[0]?.findByType('Text' as never).props.children).toBe(
      DEFAULT_LABELS.dropUnavailable,
    );
    fire('drop', [new File(['x'], 'a.pdf', { type: 'application/pdf' })]);

    expect(added).toEqual([]);
  });

  it('takes no file and draws no hint where the surface sends only text', () => {
    // No `onAddAttachment`: create-agent, create-skill, an agent's hire box.
    mount();

    fire('dragenter');
    expect(overlay()).toHaveLength(0);
    const drop = fire('drop', [new File(['x'], 'a.pdf', { type: 'application/pdf' })]);

    // The page is still saved from the browser opening the file in its place.
    expect(drop.preventDefault).toHaveBeenCalled();
    expect(panel.props?.attachments).toEqual([]);
  });

  it('stops listening when it goes away', () => {
    mount();
    act(() => renderer?.unmount());
    renderer = null;

    expect(listeners.get('drop')?.size ?? 0).toBe(0);
  });
});

describe('a message that is only a file', () => {
  it('can be sent with no text', () => {
    mount({
      attachments: [
        {
          id: 'a',
          uri: 'data:image/png;base64,AA',
          type: 'image',
          name: 'a.png',
          size: 2,
          mimeType: 'image/png',
        },
      ],
    });

    expect(panel.props?.disabled).toBe(false);
  });

  it('cannot be sent with neither', () => {
    mount({ attachments: [] });

    expect(panel.props?.disabled).toBe(true);
  });
});

describe('a file that could not be read', () => {
  it('stays as an error tile, not a toast, and is read again on retry', () => {
    const added: GemieAttachment[] = [];
    mount({ attachments: [], onAddAttachment: (a) => added.push(a) });

    fire('drop', [new File(['png'], 'cat.png', { type: 'image/png' })]);

    expect(added).toEqual([]);
    expect(toastError).not.toHaveBeenCalled();
    const tiles = panel.props?.attachments as Array<Record<string, unknown>>;
    expect(tiles).toHaveLength(1);
    expect(tiles[0]).toMatchObject({
      name: 'cat.png',
      error: DEFAULT_LABELS.fileReadFailed('cat.png'),
    });
    // Bloom's own tile type: the intake's flag stays on this side.
    expect('retryable' in tiles[0]!).toBe(false);
    // A failed read is not work in progress: it does not hold send back.
    expect(panel.props?.disabled).toBe(true);

    readSucceeds = true;
    act(() => (panel.props?.onAttachmentRetry as (id: string) => void)(tiles[0]!.id as string));

    // The same file, read again, and landed.
    expect(added).toMatchObject([{ name: 'cat.png', uri: 'data:image/png;base64,AA' }]);
  });

  it('clears the error and shows progress again while the retry reads', () => {
    let pendingLoad: (() => void) | null = null;
    class SlowReader extends ScriptedReader {
      readAsDataURL() {
        if (!readSucceeds) return this.onerror?.();
        pendingLoad = () => {
          this.result = 'data:image/png;base64,AA';
          this.onload?.();
        };
      }
    }
    vi.stubGlobal('FileReader', SlowReader);
    mount({ attachments: [], onAddAttachment: () => {} });
    fire('drop', [new File(['png'], 'cat.png', { type: 'image/png' })]);
    const failed = (panel.props?.attachments as Array<Record<string, unknown>>)[0]!;

    readSucceeds = true;
    act(() => (panel.props?.onAttachmentRetry as (id: string) => void)(failed.id as string));

    const retrying = (panel.props?.attachments as Array<Record<string, unknown>>)[0]!;
    expect(retrying.error).toBeUndefined();
    expect(retrying.progress).toBe(0);
    expect(pendingLoad).not.toBeNull();
  });

  it('says a refusal in a toast, and draws no tile it would offer to retry', () => {
    mount({ attachments: [], onAddAttachment: () => {} });

    fire('drop', [new File([], 'empty.png', { type: 'image/png' })]);

    expect(toastError).toHaveBeenCalledWith(DEFAULT_LABELS.fileEmpty('empty.png'));
    expect(panel.props?.attachments).toEqual([]);
  });

  it('names the retry button in the user’s language', () => {
    mount({ attachments: [], onAddAttachment: () => {} });

    expect((panel.props?.labels as Record<string, string>).retry).toBe(
      DEFAULT_LABELS.composerRetry,
    );
  });

  it('refuses, with a sentence, a kind of file the surface cannot send', () => {
    const added: GemieAttachment[] = [];
    mount({
      attachments: [],
      onAddAttachment: (a) => added.push(a),
      attachmentKinds: ['image'],
    });

    fire('drop', [new File(['%PDF'], 'notes.pdf', { type: 'application/pdf' })]);

    expect(added).toEqual([]);
    expect(toastError).toHaveBeenCalledWith(DEFAULT_LABELS.fileUnsupported('notes.pdf'));
  });

  it('says a refusal where the host asked, not in a toast', () => {
    const onError = vi.fn();
    mount({ attachments: [], onAddAttachment: () => {}, onError });

    fire('drop', [new File([], 'empty.png', { type: 'image/png' })]);

    expect(onError).toHaveBeenCalledWith(DEFAULT_LABELS.fileEmpty('empty.png'));
    expect(toastError).not.toHaveBeenCalled();
  });

  it('asks beside the loader, not through the pill, and nothing once there are none', () => {
    // The loader's light traces the box it wraps: a question inside it would be ringed too.
    mount({
      questions: {
        items: [{ question: 'Which?', options: [] } as never],
        onSubmit: () => {},
        onDismiss: () => {},
      },
    });
    expect(renderer!.root.findAllByType(QuestionCard)).toHaveLength(1);
    expect(panel.props?.question).toBeUndefined();

    act(() => renderer?.unmount());
    mount({ questions: { items: [], onSubmit: () => {}, onDismiss: () => {} } });
    expect(renderer!.root.findAllByType(QuestionCard)).toHaveLength(0);
  });

  it('becomes an error tile the user can retry, and a refusal one they cannot', () => {
    const items: IntakeItem[] = [
      {
        id: 'r',
        name: 'cat.png',
        size: 3,
        mimeType: 'image/png',
        kind: 'image',
        status: 'reading',
        fraction: 0.5,
      },
      {
        id: 'f',
        name: 'dog.png',
        size: 3,
        mimeType: 'image/png',
        kind: 'image',
        status: 'failed',
        fraction: null,
      },
      {
        id: 'x',
        name: 'huge.png',
        size: 9e9,
        mimeType: 'image/png',
        kind: 'document',
        status: 'refused',
        fraction: null,
        refusal: 'too-large',
      },
    ];

    expect(composerTiles([], items, DEFAULT_LABELS)).toEqual([
      { id: 'r', name: 'cat.png', kind: 'image', progress: 50 },
      {
        id: 'f',
        name: 'dog.png',
        kind: 'image',
        error: DEFAULT_LABELS.fileReadFailed('dog.png'),
        retryable: true,
      },
      {
        id: 'x',
        name: 'huge.png',
        kind: 'document',
        error: DEFAULT_LABELS.fileTooLarge('huge.png', '20 MB'),
        retryable: false,
      },
    ]);
  });
});

it.each(['chat', 'pill'] as const)(
  'uses Bloom’s reply banner and keeps the placement of the %s layout',
  (layout) => {
    const onCancel = vi.fn();
    mount({
      value: 'Already typing',
      layout,
      replyTo: { messageId: 'm1', role: 'assistant', authorName: 'Mira', text: '' },
      onCancelReply: onCancel,
    });
    const standalone = renderer?.root.findAllByType('ComposerBanner' as never) ?? [];
    expect(standalone).toHaveLength(layout === 'chat' ? 0 : 1);
    const banner =
      layout === 'chat'
        ? (panel.props?.replyPreview as React.ReactElement<{ onClose(): void }>)
        : standalone[0];
    expect(banner?.props).toMatchObject({
      kind: 'reply',
      title: 'Replying to Mira',
      preview: 'Attachment',
      closeLabel: 'Cancel reply',
    });
    expect(panel.props?.value).toBe('Already typing');
    act(() => banner?.props.onClose());
    expect(onCancel).toHaveBeenCalledOnce();
  },
);

describe('rich message menu', () => {
  const hostMenu = [{ label: 'Files', rows: [{ id: 'file', label: 'File', icon: () => null }] }];

  it.each(['chat', 'pill'] as const)(
    'preserves the host menu and draft while sharing cards in %s',
    (layout) => {
      const onSelect = vi.fn();
      const changeDraft = vi.fn();
      mount({
        layout,
        value: 'Working draft',
        onValueChange: changeDraft,
        onSendRichMessage: vi.fn(),
        addMenu: hostMenu,
        onAddMenuSelect: onSelect,
        richMessageScope: 'c1',
      });
      const props = panel.props as React.ComponentProps<typeof Composer>;
      expect(props.addMenu?.[0]).toBe(hostMenu[0]);
      expect(props.addMenu?.[1]?.rows.map((r) => r.label)).toEqual(['Poll', 'Contact', 'Location']);
      props.onAddMenuSelect?.('file');
      expect(onSelect).toHaveBeenCalledExactlyOnceWith('file');
      expect(changeDraft).not.toHaveBeenCalled();
      expect(props.value).toBe('Working draft');
    },
  );

  it('discards a cold form request when its chat closes before the import finishes', async () => {
    const props = {
      layout: 'chat' as const,
      value: 'Draft',
      onValueChange: vi.fn(),
      onSubmit: vi.fn(),
      onSendRichMessage: vi.fn(),
    };
    const started = Promise.withResolvers<void>();
    const loading = Promise.withResolvers<void>();
    richFormModule.started = started.resolve;
    richFormModule.loading = loading.promise;
    const choose = (id: string) =>
      (panel.props as React.ComponentProps<typeof Composer>).onAddMenuSelect?.(id);
    const forms = () => renderer!.root.findAllByType('RichMessageForm' as never);
    try {
      mount({ ...props, richMessageScope: 'old' });
      act(() => choose('gemies-share-poll'));
      await started.promise;
      expect(forms()).toHaveLength(0);
      act(() => renderer!.update(<ConversationInput {...props} richMessageScope="new" />));
    } finally {
      await act(async () => {
        loading.resolve();
        await vi.dynamicImportSettled();
      });
      richFormModule.loading = undefined;
      richFormModule.started = undefined;
    }
    expect(forms()).toHaveLength(0);
    await act(async () => choose('gemies-share-contact'));
    expect(forms().map((entry) => entry.props.kind)).toEqual(['contact']);
    expect(props.onValueChange).not.toHaveBeenCalled();
  });

  it('discards a form on navigation without an earlier completion dismissing the next form', async () => {
    const props = {
      layout: 'chat' as const,
      value: 'Keep this text',
      onValueChange: vi.fn(),
      onSubmit: vi.fn(),
      onSendRichMessage: vi.fn(),
    };
    mount({ ...props, richMessageScope: 'first' });
    const choose = async (id: string) => {
      await act(async () => {
        (panel.props as React.ComponentProps<typeof Composer>).onAddMenuSelect?.(id);
      });
    };
    const forms = () => renderer!.root.findAllByType('RichMessageForm' as never);
    await choose('gemies-share-poll');
    const closeFirst = forms()[0]!.props.onClose;
    act(() => renderer!.update(<ConversationInput {...props} richMessageScope="second" />));
    expect(forms()).toHaveLength(0);
    await choose('gemies-share-location');
    act(() => {
      closeFirst();
    });
    expect(forms()[0]?.props.kind).toBe('location');
    act(() => {
      forms()[0]!.props.onClose();
    });
    expect(forms()).toHaveLength(0);
    expect(props.onValueChange).not.toHaveBeenCalled();
  });

  it.each(['pill', 'chat'] as const)(
    'keeps the host menu alone for %s without an eligible handler',
    (layout) => {
      mount({
        layout,
        addMenu: hostMenu,
      });
      expect(panel.props?.addMenu).toBe(hostMenu);
    },
  );
});
