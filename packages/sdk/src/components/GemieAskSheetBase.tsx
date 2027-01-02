/**
 * The sheet `GemieAskProvider` mounts, in its own module so the provider can load it lazily: an app
 * that mounts the provider at its root carries only the provider in its entry bundle, and the
 * chat — thread, composer, voice, renderers — arrives with the first `ask`.
 *
 * It presents the opening it is handed once it is mounted, which is the only moment a lazily
 * loaded sheet can be presented, and tells the provider the opening is spent.
 *
 * It brings no chart cards: `GemieAskSheet` adds Bloom's, and `@gemies/sdk/ask/lean`'s host its own.
 */

import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import type { GemieTurn } from '../hooks/useChatComposer';
import { selectGemieActivity, useGemieActivityStore } from '../lib/activity-store';
import { CALL_REQUEST_TTL_MS } from '../lib/voice-call-request';
import { isNewChatDraftEmpty, useComposerDraftStore } from '../runtime/composer-draft-store';
import type { AskLauncherOrigin } from './ask-launcher';
import { GemieChatSheet, type GemieChatSheetProps, type GemieChatSheetRef } from './GemieChatSheet';

/** An opening can prefill an editable draft, send a turn or resume a stored conversation. */
export interface GemieAskOpening {
  turn: GemieTurn | undefined;
  conversationId?: string;
  draft?: string;
  origin?: AskLauncherOrigin;
  voiceRequestedAt?: number;
  /** Changes on every `ask`, so asking the same agent twice opens twice. */
  serial: number;
}

export interface GemieAskSheetProps extends GemieChatSheetProps {
  account: string | undefined;
  /** Only mount the chat after the first request. */
  asked: boolean;
  /** Hand the launcher just the account eligible for a suggestion, never the draft. */
  onDraftReady: (account: string | null) => void;
  /** The opening to present once mounted; `null` when there is none waiting. */
  opening: GemieAskOpening | null;
  /** The opening was presented. */
  onOpened: () => void;
}

export const GemieAskSheet = forwardRef<GemieChatSheetRef, GemieAskSheetProps>(
  function GemieAskSheet({ account, asked, onDraftReady, opening, onOpened, ...sheet }, ref) {
    const sheetRef = useRef<GemieChatSheetRef>(null);
    // These two selectors stay in the sheet's chunk and never follow individual keystrokes.
    const empty = useComposerDraftStore(isNewChatDraftEmpty);
    const idle = useGemieActivityStore((state) => selectGemieActivity(state) === 'idle');
    useEffect(() => {
      if (account) useComposerDraftStore.getState().bindAccount(account);
    }, [account]);
    useEffect(() => {
      onDraftReady(account && empty && idle ? account : null);
    }, [account, empty, idle, onDraftReady]);
    useImperativeHandle(
      ref,
      () => ({
        present: (turn, origin) => sheetRef.current?.present(turn, origin),
        resume: (conversationId: string) => sheetRef.current?.resume(conversationId),
        dismiss: () => sheetRef.current?.dismiss(),
        startVoice: () => sheetRef.current?.startVoice?.(),
        endVoice: () => sheetRef.current?.endVoice?.(),
        toggleMute: () => sheetRef.current?.toggleMute?.(),
        minimize: () => sheetRef.current?.minimize?.(),
      }),
      [],
    );

    useEffect(() => {
      if (opening === null) return;
      // Check again at presentation. While the sheet loaded the person could have typed,
      // attached a file, or started a turn on another surface.
      if (opening.draft && account) {
        const store = useComposerDraftStore.getState();
        if (
          store.account === account &&
          isNewChatDraftEmpty(store) &&
          selectGemieActivity(useGemieActivityStore.getState()) === 'idle'
        ) {
          store.setText(store.address(null), opening.draft);
        }
      }
      if (
        opening.voiceRequestedAt !== undefined &&
        account &&
        Date.now() - opening.voiceRequestedAt <= CALL_REQUEST_TTL_MS
      )
        sheetRef.current?.startVoice?.();
      else if (opening.conversationId !== undefined)
        sheetRef.current?.resume(opening.conversationId);
      else sheetRef.current?.present(opening.turn, opening.origin);
      onOpened();
    }, [account, opening, onOpened]);

    return asked ? <GemieChatSheet ref={sheetRef} {...sheet} /> : null;
  },
);
