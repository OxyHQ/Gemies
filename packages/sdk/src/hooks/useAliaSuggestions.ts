import { useEffect, useMemo, useState } from 'react';

/** A short request or invitation the user can act on. An optional draft expands the same intent. */
export interface AliaButtonSuggestion {
  text: string;
  draft?: string;
  /** Include for a Gemie. Alia speaks in the launcher’s own voice. */
  gemieName?: string;
}

type Envelope = { contextKey: string; id: string };
export type AliaSuggestionEvent = Envelope &
  (
    | { type: 'delta'; delta: string; gemieName?: string }
    | { type: 'done'; draft?: string }
    | { type: 'cancel' }
  );

/** A host supplies an ordered stream for the visible screen and detaches it on cleanup. */
export type SubscribeAliaSuggestions = (
  contextKey: string,
  receive: (event: AliaSuggestionEvent) => void,
) => () => void;

const LABEL_REST_MS = 5500;
const MAX_PENDING = 6;
const MAX_CAPTION_LENGTH = 512;

interface Options {
  contextKey?: string;
  prompts?: readonly (string | AliaButtonSuggestion)[];
  subscribe?: SubscribeAliaSuggestions;
  enabled: boolean;
}

/** A lightweight reading queue for one launcher. Incoming tokens stay off the
 * React render path until a complete, tappable suggestion is available. */
export function useAliaSuggestions({ contextKey, prompts, subscribe, enabled }: Options) {
  const fixedKey = useMemo(
    () =>
      JSON.stringify(
        (prompts ?? [])
          .map((value) => {
            const p = typeof value === 'string' ? { text: value } : value;
            return {
              text: p.text.trim(),
              gemieName: p.gemieName?.trim(),
              draft: p.draft?.trim() || undefined,
            };
          })
          .filter((p) => p.text),
      ),
    [prompts],
  );
  const scope = useMemo(
    () => ({ contextKey, fixed: JSON.parse(fixedKey) as AliaButtonSuggestion[] }),
    [contextKey, fixedKey],
  );
  const [shown, setShown] = useState<{
    scope: typeof scope;
    suggestion: AliaButtonSuggestion;
    done: () => void;
  }>();
  useEffect(() => {
    setShown(undefined);
    if (!enabled) return;
    const { fixed } = scope;
    if (!fixed.length && (!subscribe || !scope.contextKey)) return;
    const assembling = new Map<string, AliaButtonSuggestion>();
    const finished = new Set<string>();
    const pending: AliaButtonSuggestion[] = [];
    let index = 0;
    let reading: (() => void) | undefined;
    let stopped = false;
    let resting = true;
    let timer: ReturnType<typeof setTimeout>;

    function showNext() {
      if (stopped || resting || reading) return;
      let suggestion = pending.shift();
      if (!suggestion && fixed.length) {
        suggestion = fixed[index];
        index = (index + 1) % fixed.length;
      }
      if (!suggestion) return;
      function done() {
        if (stopped || reading !== done) return;
        reading = undefined;
        setShown(undefined);
        rest(pending.length ? 1000 : LABEL_REST_MS);
      }
      reading = done;
      setShown({ scope, suggestion, done });
    }

    function rest(duration: number) {
      resting = true;
      timer = setTimeout(() => {
        resting = false;
        showNext();
      }, duration);
    }

    function finish(id: string) {
      assembling.delete(id);
      finished.add(id);
      if (finished.size > 64) {
        const oldest = finished.values().next().value;
        if (oldest !== undefined) finished.delete(oldest);
      }
    }

    rest(LABEL_REST_MS);
    const off =
      scope.contextKey &&
      subscribe?.(scope.contextKey, (event) => {
        if (stopped || event.contextKey !== scope.contextKey || !event.id || finished.has(event.id))
          return;
        const line = assembling.get(event.id);
        if (event.type === 'delta') {
          if (line && line.text.length + event.delta.length <= MAX_CAPTION_LENGTH) {
            line.text += event.delta;
            if (event.gemieName) line.gemieName = event.gemieName;
          } else if (
            !line &&
            assembling.size < MAX_PENDING &&
            event.delta.length <= MAX_CAPTION_LENGTH
          ) {
            assembling.set(event.id, { text: event.delta, gemieName: event.gemieName });
          } else finish(event.id);
          return;
        }
        finish(event.id);
        if (event.type === 'done' && line?.text.trim()) {
          if (pending.length === MAX_PENDING) pending.shift();
          pending.push({
            ...line,
            text: line.text.trim(),
            draft: event.draft?.trim() || undefined,
          });
          showNext();
        }
      });
    return () => {
      stopped = true;
      clearTimeout(timer);
      if (off) off();
    };
  }, [enabled, scope, subscribe]);
  const current = enabled && shown?.scope === scope ? shown : undefined;
  return { scope, suggestion: current?.suggestion, done: current?.done };
}
