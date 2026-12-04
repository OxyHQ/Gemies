import { useMemo } from 'react';
import { useLabels } from '../lib/labels';
import { AliaTopToolbarSurface } from './AliaTopToolbarSurface';
import { RECENT_CONVERSATIONS_SHOWN } from './GemieRecentConversations';

type RecentChat = { id: string; title?: string | null };
const EMPTY: readonly RecentChat[] = [];
const NO_ROWS: readonly { id: string; title: string }[] = [];
const noop = () => undefined;

interface Props {
  inVoice?: boolean;
  recentChats?: readonly RecentChat[];
  onOpen?: (id: string) => void;
  onNewChat?: () => void;
  onDismiss: () => void;
}

/** Supplies the host's localized names and history to the same compiled view on all platforms. */
export function AliaSheetTopToolbar({
  inVoice = false,
  recentChats = EMPTY,
  onOpen,
  onNewChat,
  onDismiss,
}: Props) {
  const labels = useLabels();
  const rows = useMemo(
    () =>
      recentChats
        .slice(0, RECENT_CONVERSATIONS_SHOWN)
        .map(({ id, title }) => ({ id, title: title || labels.newChat })),
    [recentChats, labels.newChat],
  );
  return (
    <AliaTopToolbarSurface
      inVoice={inVoice}
      recentChats={onOpen ? rows : NO_ROWS}
      canStartChat={!!onNewChat}
      recentLabel={labels.recentConversations}
      newChatLabel={labels.t('chat.newChat')}
      closeLabel={labels.t('common.close')}
      minimizeLabel={labels.t('voice.mode.minimize')}
      onOpen={onOpen ?? noop}
      onNewChat={onNewChat ?? noop}
      onDismiss={onDismiss}
    />
  );
}
