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

import { useOxy } from '@oxy.so/services/ui/client';
import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useRef } from 'react';
import { useComposerDraftStore } from '../runtime/composer-draft-store';
import type { GemieTurn } from '../hooks/useChatComposer';
import {
  GemieChatSheet,
  type GemieChatSheetProps,
  type GemieChatSheetRef,
  type GemieSheetOrigin,
} from './GemieChatSheet';

/** What the person asked for: a turn to send, or a stored conversation to pick up again. */
export interface GemieAskOpening {
  turn: GemieTurn | undefined;
  /** Text to prepare in the empty composer, separately from a submitted turn. */
  draft?: string;
  conversationId?: string;
  origin?: GemieSheetOrigin;
  /** Changes on every `ask`, so asking the same agent twice opens twice. */
  serial: number;
}

export interface GemieAskSheetProps extends GemieChatSheetProps {
  /** The opening to present once mounted; `null` when there is none waiting. */
  opening: GemieAskOpening | null;
  /** The opening was presented. */
  onOpened: () => void;
}

export const GemieAskSheet = forwardRef<GemieChatSheetRef, GemieAskSheetProps>(
  function GemieAskSheet({ opening, onOpened, ...sheet }, ref) {
    const sheetRef = useRef<GemieChatSheetRef>(null);
    const presented = useRef<GemieAskOpening | null>(null);
    const { user } = useOxy();
    const accountId = user?.id;
    useLayoutEffect(() => {
      if (accountId) useComposerDraftStore.getState().bindAccount(accountId);
    }, [accountId]);
    useImperativeHandle(
      ref,
      () => ({
        present: (turn, origin, draft) => sheetRef.current?.present(turn, origin, draft),
        resume: (conversationId: string) => sheetRef.current?.resume(conversationId),
        dismiss: () => sheetRef.current?.dismiss(),
      }),
      [],
    );

    useEffect(() => {
      if (opening === null || opening === presented.current || !sheetRef.current) return;
      presented.current = opening;
      if (opening.conversationId !== undefined) sheetRef.current.resume(opening.conversationId);
      else sheetRef.current.present(opening.turn, opening.origin, opening.draft);
      onOpened();
    }, [opening, onOpened]);

    return <GemieChatSheet ref={sheetRef} {...sheet} />;
  },
);
