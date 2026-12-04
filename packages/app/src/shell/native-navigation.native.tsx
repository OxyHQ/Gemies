import { useTranslation } from '@/shared/i18n/use-translation';
import { conversationDestination } from '@/shared/routing/ConversationDestination.bloom';
import { conversationPath } from '@/shared/routing/agent-address';
import { type Conversation, isGemieCall } from '@gemies/sdk/model';
import { Conversations } from '@gemies/sdk/runtime';
import { useEntity } from '@oxy.so/bloom-data';
import { toElement } from '@oxy.so/bloom-language/core';
import { useGlobalSearchParams, usePathname, useRouter } from 'expo-router';
import { useEffect, useRef } from 'react';
import { AppNavigation } from './AppNavigationView.generated';

const destinations = {
  alia: '/',
  gemies: '/agents',
  notifications: '/notifications',
} as const;

function isDestination(value: string): value is keyof typeof destinations {
  return Object.hasOwn(destinations, value);
}

type ChatTab = 'alia' | 'gemies';

function chatTab(row: Conversation | undefined): ChatTab | undefined {
  if (!row) return undefined;
  return conversationDestination(row) === 'direct' &&
    !row.spaceId &&
    !isGemieCall(row.agentId ?? undefined)
    ? 'alia'
    : 'gemies';
}

function NativeNavigation() {
  const { t } = useTranslation();
  const router = useRouter();
  const pathname = usePathname();
  const { agentId } = useGlobalSearchParams<{ agentId?: string }>();
  const path = conversationPath(pathname);
  const saved = path.kind === 'conversation';
  const cachedTab = useEntity(Conversations, saved ? path.segment : undefined, chatTab);
  const previousChatTab = useRef<ChatTab>('alia');
  let selected: keyof typeof destinations | '' = '';
  if (path.kind === 'home') selected = 'alia';
  else if (saved) {
    selected =
      cachedTab ?? (agentId ? (isGemieCall(agentId) ? 'gemies' : 'alia') : previousChatTab.current);
  } else if (path.kind === 'handle' || path.kind === 'agent') {
    selected = isGemieCall(path.segment) ? 'gemies' : 'alia';
  } else if (path.primaryItem === 'agents') selected = 'gemies';
  else if (path.primaryItem === 'notifications') selected = 'notifications';
  useEffect(() => {
    if (selected === 'alia' || selected === 'gemies') previousChatTab.current = selected;
  }, [selected]);
  return toElement(
    AppNavigation({
      notificationsLabel: t('sidebar.notifications'),
      selected: [
        selected,
        (value) => {
          if (isDestination(value) && destinations[value] !== pathname)
            router.navigate(destinations[value]);
        },
      ],
    }),
  );
}

export const nativeNavigation = <NativeNavigation />;
