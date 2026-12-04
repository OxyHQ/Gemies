import { useTranslation } from '@/shared/i18n/use-translation';
import { conversationDestination } from '@/shared/routing/ConversationDestination.bloom';
import { conversationPath } from '@/shared/routing/agent-address';
import { type Conversation, isGemieCall } from '@gemies/sdk/model';
import { Conversations } from '@gemies/sdk/runtime';
import { useEntity } from '@oxy.so/bloom-data';
import { BottomBarBackdropProvider } from '@oxy.so/bloom/bottom-bar';
import { useTabPagerActions } from '@oxy.so/bloom/tab-pager';
import { useTheme } from '@oxy.so/bloom/theme';
import { toElement } from '@oxy.so/bloom-language/core';
import { useOxy } from '@oxy.so/services/ui/client';
import { type Href, useGlobalSearchParams, usePathname, useRouter } from 'expo-router';
import { useEffect, useRef } from 'react';
import { AppNavigation, AppNavigationBackdrop } from './AppNavigationView.generated';
import { primaryDestinations as destinations } from './primary-destinations';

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
  const { isDark } = useTheme();
  const { t } = useTranslation();
  const router = useRouter();
  const { selectTab } = useTabPagerActions();
  const pathname = usePathname();
  const { agentId, threadId } = useGlobalSearchParams<{ agentId?: string; threadId?: string }>();
  const { activeSessionId, user } = useOxy();
  const scope = JSON.stringify([user?.id ?? null, activeSessionId ?? null]);
  const history = useRef<{
    scope: string;
    alia?: string;
  }>({ scope });
  const path = conversationPath(pathname);
  const saved = path.kind === 'conversation';
  const cachedTab = useEntity(Conversations, saved ? path.segment : undefined, chatTab);
  const previousChatTab = useRef<ChatTab>('alia');
  const sameSession = history.current.scope === scope;
  let selected: keyof typeof destinations | '' = '';
  if (path.kind === 'home') selected = 'alia';
  else if (saved) {
    selected =
      cachedTab ??
      (agentId
        ? isGemieCall(agentId)
          ? 'gemies'
          : 'alia'
        : sameSession
          ? previousChatTab.current
          : 'alia');
  } else if (path.kind === 'handle' || path.kind === 'agent') {
    selected = isGemieCall(path.segment) ? 'gemies' : 'alia';
  } else if (pathname === destinations.gemies.href || path.primaryItem === 'agents')
    selected = 'gemies';
  else if (path.primaryItem === 'notifications') selected = 'notifications';
  useEffect(() => {
    if (history.current.scope !== scope) {
      history.current = { scope };
      previousChatTab.current = 'alia';
    }
    if (selected !== 'alia' && selected !== 'gemies') return;
    previousChatTab.current = selected;
    if (selected !== 'alia') return;
    if (
      path.kind === 'home' ||
      path.kind === 'agent' ||
      path.kind === 'handle' ||
      (saved && (cachedTab || agentId))
    ) {
      const params = new URLSearchParams();
      if (saved && agentId) params.set('agentId', agentId);
      if ((path.kind === 'handle' || path.kind === 'agent') && threadId)
        params.set('threadId', threadId);
      const query = params.toString();
      history.current.alia = query ? `${pathname}?${query}` : pathname;
    }
  }, [scope, pathname, path.kind, selected, saved, cachedTab, agentId, threadId]);
  const bar = toElement(
    AppNavigation({
      notificationsLabel: t('sidebar.notifications'),
      selected: [
        selected,
        (value) => {
          if (!isDestination(value)) return;
          const remembered =
            value === 'alia' && value !== selected && sameSession
              ? history.current.alia
              : undefined;
          const page = destinations[value];
          if (remembered && remembered !== page.href) {
            // A saved chat lives in the detail stack. Open it directly so its root never flashes.
            router.navigate(remembered as Href);
          } else if (pathname !== page.href) {
            selectTab(page.name);
          }
        },
      ],
    }),
  );
  return (
    <BottomBarBackdropProvider value={toElement(AppNavigationBackdrop({ dark: isDark }))}>
      {bar}
    </BottomBarBackdropProvider>
  );
}

export const nativeNavigation = <NativeNavigation />;
