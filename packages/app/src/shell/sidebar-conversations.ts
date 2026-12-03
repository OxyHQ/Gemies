import { indexSidebarConversations } from '@/shared/routing/ConversationDestination.bloom';
import type { Conversation } from '@gemies/sdk/model';

/** Keep message bodies in the SDK store. Bloom orders the sidebar by position in its list. */
export function sidebarConversations(
  listed: readonly Conversation[],
  spaces: readonly { conversationId: string }[],
) {
  const index = indexSidebarConversations(
    listed.map((chat) => {
      const timestamp = Date.parse(chat.updatedAt);
      return {
        id: chat.id,
        address: chat,
        inSpace: Boolean(chat.spaceId),
        updatedAt: Number.isNaN(timestamp) ? Number.NEGATIVE_INFINITY : timestamp,
      };
    }),
    spaces.map((space) => space.conversationId),
  );
  const conversationsAt = (positions: readonly number[]) => positions.map((i) => listed[i]!);
  return {
    chats: conversationsAt(index.chats),
    groups: conversationsAt(index.groups),
    rooms: conversationsAt(index.rooms),
  };
}
