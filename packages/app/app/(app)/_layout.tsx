import { NotificationsBell } from '@/features/notifications/ui/notifications-bell';
import { ShellTopToolbar, type TopToolbarOptions } from '@/shared/ui/page-chrome';
import { CommandPalette } from '@/shell/command-palette';
import { AppErrorBoundary } from '@/shell/error-boundary';
import { KeyboardShortcutsDialog } from '@/shell/keyboard-shortcuts-dialog';
import { useWorkspacePanelChrome, WorkspacePanel } from '@/shell/workspace-panel';
import { AliaSettingsProvider } from '@/features/settings/ui/alia-settings';
import { ChatLabelsProvider } from '@/features/chat/ui/chat-labels-provider';
import { nativeNavigation } from '@/shell/native-navigation';
import { PrimaryNavigationProvider } from '@/shell/primary-pages';
import { Sidebar } from '@/shell/sidebar';
import { createSidebarSession } from '@/shell/sidebar-session';
import { ScheduledAgentWork } from '@/features/agents/runtime/use-my-agents';
import { GroupPickerDialog } from '@/features/agents/ui/group-picker-dialog';
import { useDeviceConnection } from '@/features/connections/runtime/use-device-connection';
import { useNotificationSetup } from '@/features/notifications/runtime/use-notification-setup';
import { useWelcomeSuggestions } from '@/features/chat/runtime/use-suggestions';
import i18n from '@/shared/i18n';
import { offlineConversations } from '@/features/chat/runtime/offline-conversations';
import { restoreOpenerFocus } from '@gemies/sdk';
import { useComposerDraftStore, useThoughtStore } from '@gemies/sdk/runtime';
import { AliaRuntimeProvider } from '@/features/chat/runtime/alia-runtime-provider';
import { AppRealtime } from '@/features/realtime/runtime/app-realtime';
import { useAccountLifecycle } from '@/shell/account-lifecycle';
import { AgentThemeScope } from '@/features/agents/ui/agent-theme-scope';
import { LazyAgentEditorLoader } from '@/features/agents/ui/edit/lazy-agent-editor';
import { usePreloadWhenIdle } from '@/shared/platform/preloadable';
import { useSpacesOpenStore } from '@/features/spaces/runtime/spaces-open-store';
import { usePinnedGemiesStore } from '@/features/agents/runtime/pinned-gemies-store';
import { useUIStore } from '@/features/chat/runtime/ui-store';
import { AiChatContainer, AiChatShell } from '@oxy.so/bloom/ai-chat';
import type { SidebarProps } from '@oxy.so/bloom/sidebar';
import { OverlayInertBoundary, PortalOutlet, PortalProvider } from '@oxy.so/bloom/portal';
import { useOxy } from '@oxy.so/services/ui/client';
import { Navigator, Stack, useRouter, type Href } from 'expo-router';
import type React from 'react';
import { useCallback, useEffect, useMemo } from 'react';
import { Platform } from 'react-native';

/**
 * Where a screen that draws its own frame lives: the `(own-toolbar)` route group. A chat composes
 * its own `AiChatContainer` (its top toolbar is the conversation's participants and the container holds
 * the composer), and the agent editor's screen draws the editor's own top toolbar (undo, title, close).
 * Either one under the shell's container would have two top toolbars, the shell's and its own.
 *
 * So which frame a screen has is where its FILE is, decided before it renders: the group adds
 * nothing to a URL, and a group with no `_layout` is flattened into this navigator, its screens
 * named `(own-toolbar)/…`. A route-option or a hook would only reach the layout after the screen's
 * first render, and moving it out of the shell's container then remounts it. There is no list of
 * routes here to forget a new screen in: `__tests__/one-toolbar.test.ts` fails when a screen that
 * draws a frame is outside the group, or one in it draws none.
 */
const OWN_TOOLBAR_GROUP = '(own-toolbar)';
const drawsOwnToolbar = (name: string) => name.split('/')[0] === OWN_TOOLBAR_GROUP;

/** The agent editor's panel width: Bloom's own multi-agent chat sets its editor at this order. */
const EDITOR_PANEL_WIDTH = 380;

/** The crumb each page's section gets. */
const PAGE_TITLES: Record<string, string> = {
  agents: 'sidebar.agents',
  connectors: 'sidebar.connectors',
  notifications: 'sidebar.notifications',
};

export default function AppLayout() {
  const router = useRouter();
  const loadSpacesOpen = useSpacesOpenStore((state) => state.loadSpacesOpen);
  const loadPinnedGemies = usePinnedGemiesStore((state) => state.loadPinnedGemies);
  const rightPanel = useUIStore((state) => state.rightPanel);
  const setRightPanel = useUIStore((state) => state.setRightPanel);
  const rightPanelWidth = useUIStore((state) => state.rightPanelWidth);
  // A closed panel has no turn selected: the thread selects, the panel only shows (the SDK's
  // `useThoughtStore`), and this is where closing it by any door ends the selection.
  useEffect(() => {
    if (rightPanel === null) useThoughtStore.getState().close();
  }, [rightPanel]);
  const panelChrome = useWorkspacePanelChrome();

  // Prefetch welcome suggestions so they're ready before any chat screen mounts
  useWelcomeSuggestions();

  // Push notification registration and tap handling
  useNotificationSetup();

  // The device-local state of the signed-in account, rebound whenever it changes, so switching
  // profiles never shows one account's state under another (#547). Conversation folders, projects,
  // pins and favourites come from the server (`useAccountCollections`).
  const { user, activeSessionId } = useOxy();
  const userId = user?.id ?? null;
  useDeviceConnection(userId);
  // The agent editor is its own chunk; fetched once the page is idle, it opens without waiting.
  usePreloadWhenIdle(LazyAgentEditorLoader, userId !== null);
  useEffect(() => {
    void loadSpacesOpen(userId);
    void loadPinnedGemies(userId);
    // Composer drafts too: another account's half-written message and files
    // are not this one's (the SDK's `composer-draft-store`).
    useComposerDraftStore.getState().bindAccount(userId);
    // And the offline copy of the conversations (`offline-conversations.ts`).
    offlineConversations.bind(userId);
  }, [userId, loadSpacesOpen, loadPinnedGemies]);

  // Everything else the previous account left in memory, on a sign-out or a
  // switch (`src/shell/account-lifecycle.ts`).
  useAccountLifecycle(userId, activeSessionId ?? null);

  /**
   * The template's two sidebars: the in-flow panel from `lg` up, and the drawer
   * copy (`mobile`, plain surface) below it. The shell keeps the closed drawer
   * out of the tab order and the screen-reader tree (#532).
   */
  // A function, so the shell hands the sidebar what it resolved and owns the collapse.
  const sidebar = useCallback(
    (shellProps: SidebarProps) => <Sidebar key={userId} shell={shellProps} />,
    [userId],
  );
  const mobileSidebar = useMemo(
    () => <Sidebar key={userId} mobile session={createSidebarSession()} />,
    [userId],
  );

  /** Names the veil that closes the nav drawer, and the shell's own controls. */
  const shellLabels = useMemo(
    () => ({
      openNavigation: i18n.t('nav.openNavigation'),
      closeNavigation: i18n.t('nav.closeNavigation'),
    }),
    [],
  );

  // The router owns routes; Bloom owns the frame. The status bar's inset is
  // taken once, around the whole shell (below), so no page adds its own.
  const screenOptions = {
    headerShown: false,
    contentStyle: { backgroundColor: 'transparent' },
  };

  /**
   * Every page stands on the layout's surface: Bloom's `AiChatContainer`, with
   * Bloom's `TopToolbar` as its top toolbar and no breadcrumb. A page draws no
   * background and no corner of its own. The screens in `(own-toolbar)` draw
   * their frame themselves (above), so they are let through bare.
   *
   * The top toolbar is the PAGE's: it declares its title, its back and its actions
   * with `<Stack.Screen options={…} />` (see `src/shared/ui/page-chrome.tsx`),
   * and this reads them back. A page that declares nothing gets its section's
   * name.
   */
  const screenLayout = ({ route, options, children }: ScreenLayoutProps) => {
    if (drawsOwnToolbar(route.name)) return children;
    const section = route.name.split('/')[0];
    const title =
      options.title ?? (PAGE_TITLES[section] ? i18n.t(PAGE_TITLES[section]) : undefined);
    const onBack = options.headerBackVisible
      ? () => {
          // Straight into a detail page there is nothing behind it; its
          // section is the way back rather than a press that does nothing.
          if (router.canGoBack()) router.back();
          else router.replace(`/${section}` as Href);
        }
      : undefined;
    return (
      <AiChatContainer
        topToolbar={
          <ShellTopToolbar
            title={title}
            onBack={onBack}
            actions={
              <>
                {options.headerRight?.({ canGoBack: onBack !== undefined })}
                {/* The bell is every page's, after the page's own actions. */}
                <NotificationsBell />
              </>
            }
          />
        }
      >
        {children}
      </AiChatContainer>
    );
  };

  const shell = (
    <AiChatShell
      safeArea="topToolbar"
      // Bounded (the default), as the AI chat template declares it: every panel fills the height
      // and scrolls its own content, so the editor beside a chat stretches.
      sidebar={sidebar}
      // The sidebar is plain, with no panel at its edge: its scrollbar sits at its start edge, away
      // from the conversation.
      sidebarScrollbarSide="start"
      mobileSidebar={mobileSidebar}
      bottomBar={nativeNavigation}
      labels={shellLabels}
      defaultPanelWidth={rightPanel === 'editor' ? EDITOR_PANEL_WIDTH : rightPanelWidth}
      // The editor has a width of its own; every other panel is dragged.
      panelResizable={rightPanel !== 'editor'}
      // The editor is worked in beside the agent it edits: it stays a panel wherever the sidebar,
      // the conversation and its 380px fit (from `lg`) rather than becoming a modal at `xl`.
      panelFloatingBelow={rightPanel === 'editor' ? 'lg' : 'xl'}
      // The panel exists only while something has opened it: the agent at
      // work (its tools, the files it writes, a run) or the chat's menu.
      // Closed, the conversation has the whole width.
      panelOpen={rightPanel !== null}
      onPanelOpenChange={(open) => {
        if (open || rightPanel === null) return;
        setRightPanel(null);
        if (rightPanel === 'thought') restoreOpenerFocus();
      }}
      panelLabel={panelChrome.label}
      panelIcon={panelChrome.icon}
      panel={rightPanel === null ? undefined : (width) => <WorkspacePanel width={width} />}
    >
      {Platform.OS === 'web' ? (
        // Only the focused page is mounted: native-stack's web scene would keep every
        // visited page under it.
        <Navigator screenOptions={screenOptions}>
          <Navigator.Screen
            name="(own-toolbar)/c/[id]/index"
            options={{ title: i18n.t('nav.chat') }}
          />
          <FocusedPage layout={screenLayout} />
        </Navigator>
      ) : (
        <Stack screenOptions={screenOptions} screenLayout={screenLayout}>
          <Stack.Screen name="(own-toolbar)/c/[id]/index" options={{ title: i18n.t('nav.chat') }} />
        </Stack>
      )}
    </AiChatShell>
  );

  return (
    <AppErrorBoundary>
      {/* The conversation runtime is the SDK's; this is what the app tells it. Everything below
          — the sidebar's list and the open thread — reads the same conversations through it. */}
      <AliaRuntimeProvider>
        {/* The account's realtime connection, inside the provider that holds it. */}
        <AppRealtime />
        <ScheduledAgentWork />
        {/* Bloom's native portal: the settings modal, a tooltip and the media
          gallery draw themselves through it, and without a provider and an
          outlet they draw nothing at all — Settings did not open on Android
          (docs/native-validation.mdx). The outlet sits INSIDE the settings
          provider, because what it renders reads its context from there: the
          settings pages call `useAliaSettings()`. On web both are no-ops and
          the portal goes to the document. Gate: native-portal-host.test.ts */}
        <PortalProvider>
          {/* The agent you are with themes the whole app, dialogs included: the scope is inside the
              portal, so what the portal draws reads it too. */}
          <AgentThemeScope>
            <AliaSettingsProvider>
              <ChatLabelsProvider>
                {/* Hides the app from a screen reader while a portaled modal is up
              (TalkBack otherwise walks the chat behind Settings). */}
                <OverlayInertBoundary>
                  <PrimaryNavigationProvider
                    scope={JSON.stringify([userId, activeSessionId ?? null])}
                    guest={userId === null}
                  >
                    {shell}
                  </PrimaryNavigationProvider>
                </OverlayInertBoundary>
                <GroupPickerDialog />
                {Platform.OS === 'web' && (
                  <>
                    <CommandPalette />
                    <KeyboardShortcutsDialog />
                  </>
                )}
                <PortalOutlet />
              </ChatLabelsProvider>
            </AliaSettingsProvider>
          </AgentThemeScope>
        </PortalProvider>
      </AliaRuntimeProvider>
    </AppErrorBoundary>
  );
}

interface ScreenLayoutProps {
  route: { name: string };
  options: TopToolbarOptions;
  children: React.ReactElement;
}

/**
 * Web: the focused page, through the same `screenLayout` the native stack
 * wraps each screen in, so a page's top toolbar and surface do not depend on which
 * navigator shows it.
 *
 * Only the focused page is mounted, so a page opens at the top rather than at whatever offset
 * the last page left; each one scrolls inside its own container (the shell is bounded). A chat
 * opens at its newest turn, which its thread does itself.
 */
function FocusedPage({ layout }: { layout: (props: ScreenLayoutProps) => React.ReactNode }) {
  const { state, descriptors } = Navigator.useContext();
  const descriptor = descriptors[state.routes[state.index].key];
  const page = descriptor.render();
  if (page === null) return null;
  return layout({
    route: descriptor.route,
    options: descriptor.options as TopToolbarOptions,
    children: page,
  });
}
