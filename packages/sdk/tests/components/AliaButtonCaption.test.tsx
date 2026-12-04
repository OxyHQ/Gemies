import { createRef, type ReactElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  AliaButtonCaption,
  AliaCaptionLabel,
  type AliaCaptionSnapshot,
  type CaptionWidth,
} from '../../src/components/AliaButtonCaption.shared';
import {
  captionPhrase,
  completedWords,
  useCaptionHandoff,
  useVoicePhrases,
} from '../../src/components/AliaButtonCaption.shared';
import type { AliaVoiceCaption } from '../../src/hooks/useAliaVoicePresentation';

vi.mock('../../src/components/AliaCaptionInk', () => ({ CaptionInk: 'CaptionInk' }));
vi.mock('react-native', () => ({
  ScrollView: 'ScrollView',
  View: 'View',
  StyleSheet: { create: (styles: object) => styles },
}));
vi.mock('react-native-reanimated', () => {
  const effect = { duration: () => effect, delay: () => effect };
  return { default: { View: 'AnimatedView' }, FadeIn: effect, FadeOut: effect };
});

let renderer: ReactTestRenderer | undefined;
function show(element: ReactElement) {
  act(() => {
    if (renderer) renderer.update(element);
    else renderer = create(element);
  });
}
function advance(ms: number) {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}
beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  if (renderer) act(() => renderer?.unmount());
  renderer = undefined;
  vi.useRealTimers();
});

function captions(onCaptionWidth?: (width: CaptionWidth) => void) {
  const snapshot = createRef<(() => AliaCaptionSnapshot) | null>();
  const seen: string[] = [];
  function sample() {
    if (!renderer) throw new Error('Caption is not mounted');
    const naturalWidth = renderer.root.findByType('CaptionInk' as never).props.text.length * 8;
    const measurement = renderer.root.find(
      (node) => node.type === ('View' as never) && typeof node.props.onLayout === 'function',
    );
    act(() => measurement.props.onLayout({ nativeEvent: { layout: { width: naturalWidth } } }));
    const text = snapshot.current?.().text;
    if (text && seen.at(-1) !== text) seen.push(text);
  }
  return {
    show(caption: AliaVoiceCaption, reduced = true, width = 112, maxPhraseWidth?: number) {
      show(
        <AliaButtonCaption
          label="Ask Alia"
          caption={caption}
          onCaptionWidth={onCaptionWidth}
          maxPhraseWidth={maxPhraseWidth}
          userLabel="Tú"
          voice
          width={width}
          height={40}
          foreground="white"
          reduced={reduced}
          snapshotRef={snapshot}
        />,
      );
      sample();
    },
    read(ms: number) {
      for (let elapsed = 0; elapsed < ms; elapsed += 100) {
        advance(Math.min(100, ms - elapsed));
        sample();
      }
    },
    seen,
  };
}

it('keeps whole words together and releases a trailing partial only at its boundary or final', () => {
  const view = captions();
  const turn = { id: 'walk', role: 'user' } as const;
  view.show({ ...turn, text: 'Un pa', isFinal: false });
  view.read(3000);
  expect(view.seen.join(' ')).toMatch(/Un$/u);
  view.show({ ...turn, text: 'Un paseo ', isFinal: false });
  view.read(3000);
  expect(view.seen.join(' ')).toMatch(/Un paseo$/u);
  view.show({ ...turn, text: 'Un paseo por Constantinopla', isFinal: true });
  view.read(10000);
  expect(view.seen).toContain('Constantinopla');
  expect(view.seen.filter((t) => t !== 'Ask Alia').join(' ')).toMatch(
    /Un paseo por Constantinopla$/u,
  );
});

it('shows every complete word from both speakers before moving to the next turn', () => {
  const view = captions();
  view.show({ id: 'u', role: 'user', text: 'Uno dos tres cuatro cinco seis', isFinal: true });
  view.show({ id: 'a', role: 'assistant', text: 'Siete ocho nueve diez', isFinal: true });
  view.read(35_000);
  const spoken = view.seen
    .join(' ')
    .replace(/Tú\s*·\s*/g, '')
    .replace(/Ask Alia/g, '')
    .trim();
  expect(spoken).toBe('Uno dos tres cuatro cinco seis Siete ocho nueve diez');
});

it('does not replay confirmed words when a partial is corrected or a final arrives twice', () => {
  const view = captions();
  const partial = { id: 'p', role: 'user', text: 'Una idea nue', isFinal: false } as const;
  view.show(partial, true);
  view.read(9000);
  expect(view.seen.join(' ')).not.toContain('nue');
  view.show({ ...partial, text: 'Una idea nueva para tod' }, true);
  view.read(9000);
  expect(view.seen.join(' ')).not.toContain('tod');
  const final = { ...partial, text: 'Una idea nueva para todos', isFinal: true };
  view.show(final, true);
  view.read(9000);
  view.show({ ...final }, true);
  view.read(9000);
  const spoken = view.seen
    .join(' ')
    .replace(/Tú\s*·\s*/g, '')
    .replace(/Ask Alia/g, '')
    .trim();
  expect(spoken).toBe('Una idea nueva para todos');
  act(() => renderer?.unmount());
  renderer = undefined;
  expect(vi.getTimerCount()).toBe(0);
});

it('does not treat an interrupted streaming word as final when the next speaker starts', () => {
  const view = captions();
  view.show({ id: 'first', role: 'user', text: 'Hasta mañ', isFinal: false });
  view.show({ id: 'next', role: 'assistant', text: 'Claro', isFinal: true });
  view.read(10000);
  expect(view.seen.join(' ')).toContain('Claro');
  expect(view.seen.join(' ')).not.toContain('mañ');
});

it('fits a long intact word into the host and shares its exact scale with the sheet transition', () => {
  const snapshot = createRef<(() => AliaCaptionSnapshot) | null>();
  const text = 'Constantinopla';
  show(
    <AliaCaptionLabel
      text={text}
      width={112}
      height={40}
      foreground="white"
      reduced
      snapshotRef={snapshot}
    />,
  );
  if (!renderer) throw new Error('Caption is not mounted');
  const measurement = renderer.root.find(
    (node) => node.type === ('View' as never) && typeof node.props.onLayout === 'function',
  );
  act(() => measurement.props.onLayout({ nativeEvent: { layout: { width: 210 } } }));
  const fitted = snapshot.current?.();
  expect(fitted?.text).toBe(text);
  expect(fitted?.scale).toBeGreaterThan(0);
  expect(fitted?.scale).toBeLessThan(1);
  expect(renderer.root.findByType('AnimatedView' as never).props.entering).toBeUndefined();
  expect(renderer.root.findByType('CaptionInk' as never).props.text).toBe(text);
  act(() => renderer?.unmount());
  renderer = undefined;
  expect(snapshot.current).toBeNull();
});

it('breaks both languages at punctuation and bounds unpunctuated speech without changing words', () => {
  const words = completedWords(
    '«Sí, claro». ¿Y mañana? Very well. one two three four five six seven',
    { isFinal: true },
  );
  const phrases: string[] = [];
  for (let start = 0; start < words.length; ) {
    const phrase = captionPhrase(words, start, 100, 'Tú');
    phrases.push(phrase.text);
    start = phrase.end;
  }
  expect(phrases).toEqual([
    'Tú · «Sí,',
    'claro».',
    '¿Y mañana?',
    'Very well.',
    'one two three four five',
    'six seven',
  ]);
  expect(completedWords('Dijo «ven.»', { isFinal: false })).toEqual(['Dijo', '«ven.»']);
});

it('reads the corrected suffix of a finished partial without repeating its confirmed prefix', () => {
  const view = captions();
  const turn = { id: 'place', role: 'user' } as const;
  view.show({ ...turn, text: 'Nos vemos el martes ', isFinal: false }, true, 450);
  view.read(4000);
  const before = view.seen.length;
  view.show({ ...turn, text: 'Nos vemos el jueves por la tarde.', isFinal: true }, true, 450);
  view.read(8000);
  expect(
    view.seen
      .slice(before)
      .filter((t) => t !== 'Ask Alia')
      .join(' '),
  ).toBe('jueves por la tarde.');
});

it('shrinks an unread phrase to the new width and keeps every remaining word in order', () => {
  const view = captions();
  const turn = {
    id: 'width',
    role: 'assistant',
    text: 'uno dos tres cuatro cinco seis siete ocho nueve.',
    isFinal: true,
  } as const;
  view.show(turn, true, 480);
  expect(view.seen[0]).toBe('uno dos tres cuatro cinco');
  view.show(turn, true, 90);
  view.read(20000);
  expect(view.seen[1]).toBe('uno dos');
  expect(
    view.seen
      .slice(1)
      .filter((t) => t !== 'Ask Alia')
      .join(' '),
  ).toBe(`${turn.text}`);
});

it('updates a queued speaker turn in place when a late correction arrives before it is read', () => {
  const view = captions();
  const first = {
    id: 'a',
    role: 'assistant',
    text: 'Un paso. Otro paso. ',
    isFinal: false,
  } as const;
  const second = { id: 'u', role: 'user', text: 'De acuerdo.', isFinal: true } as const;
  view.show(first, true, 320);
  view.show(second, true, 320);
  view.show({ ...first, text: 'Un paso. El último.', isFinal: true }, true, 320);
  view.read(15000);
  expect(view.seen).toEqual(['Un paso.', 'El último.', 'Tú · De acuerdo.', 'Ask Alia']);
});

it('reports the measured width of each visible fragment, keeps the next turn queued and releases the width in silence', () => {
  const reports = vi.fn<(width: CaptionWidth) => void>();
  const view = captions(reports);
  view.show(
    { id: 'a', role: 'assistant', text: 'Primera frase. Segunda frase.', isFinal: true },
    true,
    75,
    350,
  );
  view.show({ id: 'b', role: 'user', text: 'Perfecto.', isFinal: true }, true, 75, 350);
  expect(reports.mock.calls.flat()).toEqual(['Primera frase.'.length * 8]);
  view.read(3200);
  expect(view.seen).toEqual(['Primera frase.', 'Segunda frase.', 'Tú · Perfecto.']);
  expect(reports.mock.calls.at(-1)).toEqual(['Tú · Perfecto.'.length * 8]);
  view.read(2200);
  expect(view.seen.at(-1)).toBe('Ask Alia');
  expect(reports.mock.calls.flat()).toEqual(['Primera frase.'.length * 8, undefined]);
});

it('waits for a few complete words in motion, extends the same clause, and reads it fully before advancing', () => {
  let current!: ReturnType<typeof useVoicePhrases>;
  function Host({ caption, voice = true }: { caption: AliaVoiceCaption; voice?: boolean }) {
    current = useVoicePhrases({
      caption,
      voice,
      userLabel: 'Tú',
      label: 'Ask Alia',
      width: 85,
      height: 40,
      maxPhraseWidth: 190,
      foreground: 'white',
      reduced: false,
    });
    return null;
  }
  const turn = { id: 'c', role: 'assistant' } as const;
  show(<Host caption={{ ...turn, text: 'Walk', isFinal: false }} />);
  expect(current.phrase).toBeUndefined();
  show(<Host caption={{ ...turn, text: 'Walk along the covered', isFinal: false }} />);
  expect(current.phrase?.text).toBe('Walk along the');
  const firstAnchor = current.phrase?.start;
  show(
    <Host
      caption={{
        ...turn,
        text: 'Walk along the covered market path this afternoon. Then rest.',
        isFinal: true,
      }}
    />,
  );
  expect(current.phrase?.text).toBe('Walk along the covered market path this afternoon.');
  expect(current.phrase?.start).toBe(firstAnchor);
  advance(15000);
  expect(current.phrase?.start).toBe(firstAnchor);
  act(() => current.markRead?.());
  expect(current.phrase?.text).toBe('Then rest.');
  act(() => current.markRead?.());
  advance(800);
  expect(current.phrase?.text).toBe('Then rest.');
  show(<Host caption={{ id: 'next', role: 'user', text: 'Yes.', isFinal: true }} />);
  expect(current.phrase?.text).toBe('Tú · Yes.');
  advance(1200);
  expect(current.phrase?.text).toBe('Tú · Yes.');
  act(() => current.markRead?.());
  advance(1000);
  expect(current.phrase).toBeUndefined();
  // Native hosts keep the same control mounted when the voice session ends.
  show(<Host voice={false} caption={{ ...turn, text: 'Unread words.', isFinal: true }} />);
  expect(current.phrase).toBeUndefined();
  show(<Host caption={{ id: 'fresh', role: 'assistant', text: 'New session.', isFinal: true }} />);
  expect(current.phrase?.text).toBe('New session.');
});

it('keeps a short final noun phrase together when a sentence crosses the word budget', () => {
  for (const [sentence, opening, ending] of [
    ['We could walk along the river.', 'We could walk', 'along the river.'],
    ['Then let’s try the covered market.', 'Then let’s try', 'the covered market.'],
    [
      'Entonces podemos visitar el mercado cubierto.',
      'Entonces podemos visitar',
      'el mercado cubierto.',
    ],
  ]) {
    const words = sentence.split(' ');
    const first = captionPhrase(words, 0, 100, '');
    expect(first.text).toBe(`${opening}`);
    expect(captionPhrase(words, first.end, 100, '').text).toBe(ending);
  }
});

it('keeps the speaking color and last visible text until the previous actor is offscreen', () => {
  type Phrase = NonNullable<ReturnType<typeof useVoicePhrases>['phrase']>;
  const speaker = vi.fn();
  let state!: ReturnType<typeof useCaptionHandoff>;
  function Host({ phrase }: { phrase?: Phrase }) {
    state = useCaptionHandoff(phrase, speaker);
    return null;
  }
  const first = {
    turn: 'a',
    role: 'assistant',
    start: 0,
    end: 2,
    text: '¿Cuándo?',
    read: true,
  } as const;
  const same = { ...first, start: 2, end: 3, text: '¿Mañana?' };
  const reply = { ...first, turn: 'u', role: 'user', text: 'Tú · El sábado.' } as const;
  show(<Host phrase={first} />);
  show(<Host phrase={same} />);
  expect(state.visible).toBe(same);
  expect(state.departing).toBe(false);
  show(<Host phrase={reply} />);
  const updated = { ...reply, text: 'Tú · El sábado por la tarde.' };
  show(<Host phrase={updated} />);
  expect(state.visible).toBe(same);
  expect(state.departing).toBe(true);
  expect(speaker.mock.calls.flat()).toEqual(['assistant']);
  act(() => state.finishDeparture());
  expect(state.visible).toBe(updated);
  expect(state.departing).toBe(false);
  expect(speaker.mock.calls.flat()).toEqual(['assistant', 'user']);
  show(<Host />);
  expect(state.visible).toBeUndefined();
  expect(speaker.mock.calls.flat()).toEqual(['assistant', 'user', null]);
});
