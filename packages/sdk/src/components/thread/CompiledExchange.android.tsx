import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@oxy.so/bloom/dropdown-menu';
import {
  loadNativeAvatarRest,
  type NativeAvatarRest,
  type NativeVectorLoop,
} from '@oxy.so/bloom/agent-avatar';
import { Screen, useScreenContext } from '@oxy.so/bloom/screen';
import { usePrefersReducedMotion } from '@oxy.so/bloom/hooks';
import { useColorTokens, useTheme } from '@oxy.so/bloom/theme';
import {
  type ComponentRef,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  findNodeHandle,
  type NativeSyntheticEvent,
  requireNativeComponent,
  UIManager,
  View,
  type ViewProps,
} from 'react-native';
import { copyText } from '../../lib/clipboard';
import { useLabels } from '../../lib/labels';
import { agentCharacterOf } from '../../lib/participants';
import { useGemieRuntime } from '../../runtime/config';
import { threadDateLabels } from '../../runtime/thread/message-days';
import { textExchange, type ExchangeRowData } from './exchange-rows';
import { GemieThread, type GemieThreadProps } from './GemieThread';
import { useMessageSelectionContext } from './message-selection-context';

interface Position {
  id: string;
  offset: number;
  atEnd: boolean;
}
interface Anchor {
  x: number;
  y: number;
  width: number;
  height: number;
  above?: number;
  below?: number;
}
type Intent = { name: string; id: string; anchor?: Anchor } & Partial<Position>;
interface HostProps extends ViewProps {
  rows: readonly ExchangeRowData[];
  portraits: Record<string, Omit<NativeAvatarRest, 'loadLoop'>>;
  labels: Record<'actions' | 'copy' | 'select' | 'preview', string>;
  selectedIds: string[];
  handlesMessageMenu?: boolean;
  canOpenAuthor: boolean;
  reducedMotion: boolean;
  dark: boolean;
  themeColors: string;
  initialPosition?: Position;
  oldestPageKey?: string;
  onExchangeIntent: (event: NativeSyntheticEvent<Intent>) => void;
}

type ExchangeHostComponent = ReturnType<typeof requireNativeComponent<HostProps>>;
const Viewport = UIManager.hasViewManagerConfig('GemiesExchangeViewport')
  ? requireNativeComponent<HostProps>('GemiesExchangeViewport')
  : null;
const viewportConfig = Viewport
  ? (UIManager.getViewManagerConfig('GemiesExchangeViewport') as {
      Constants?: { anchoredMenuVersion?: number };
    })
  : undefined;
const supportsAnchoredMenu = viewportConfig?.Constants?.anchoredMenuVersion === 1;

export function NativeExchangeThread(props: GemieThreadProps) {
  if (
    !Viewport ||
    typeof loadNativeAvatarRest !== 'function' ||
    !props.readOnly ||
    props.history?.messages.length ||
    props.focusCursor ||
    props.jumpTo ||
    props.highlightedId
  )
    return <GemieThread {...props} />;
  return <CompiledExchange key={props.conversationId} {...props} Viewport={Viewport} />;
}

function CompiledExchange({
  Viewport,
  ...props
}: GemieThreadProps & { Viewport: ExchangeHostComponent }) {
  const { messages, onOpenDirectChat, history } = props;
  const boundary = history?.loadMore && !history.loading ? history.before : undefined;
  const screen = useScreenContext();
  const { t, locale } = useLabels();
  const { isDark } = useTheme();
  const colors = useColorTokens();
  const motion = usePrefersReducedMotion();
  const { host } = useGemieRuntime();
  const openAuthor = onOpenDirectChat ?? host.openDirectChat;
  const selection = useMessageSelectionContext();
  const [fallback, setFallback] = useState(false);
  const [menu, setMenu] = useState<{ id: string; anchor: Anchor; sequence: number }>();
  const [openSequence, setOpenSequence] = useState<number>();
  const request = useRef(0);
  const view = useRef<ComponentRef<typeof Viewport>>(null);
  const position = useRef<(Position & { messageId: string }) | undefined>(undefined);
  const jobs = useRef(new Map<string, AbortController>()).current;
  const data = useMemo(
    () =>
      fallback
        ? null
        : textExchange(messages, threadDateLabels(messages, new Date(), locale, t, true)),
    [fallback, messages, locale, t],
  );
  // A descriptor belongs to a recipe, independent of how many segments its author sent.
  const empty = messages.length === 0;
  const eligible = data !== null;
  useEffect(() => {
    if (!eligible) setFallback(true);
  }, [eligible]);
  const recipes = useMemo(
    () =>
      JSON.stringify(
        data ? Array.from(data.authors, ([id, agent]) => [id, agentCharacterOf(agent)]) : [],
      ),
    [data],
  );
  const [descriptors, setDescriptors] = useState<{
    recipes: string;
    byId: Map<string, NativeAvatarRest>;
  }>();
  useEffect(() => {
    if (fallback || empty) return;
    if (!eligible) {
      setFallback(true);
      return;
    }
    let current = true;
    const agents: Array<[string, ReturnType<typeof agentCharacterOf>]> = JSON.parse(recipes);
    void Promise.all(
      agents.map(async ([id, recipe]) => [id, await loadNativeAvatarRest(recipe)] as const),
    ).then(
      (entries) => {
        if (!current) return;
        if (!motion && entries.some(([, value]) => !value.canLoop)) setFallback(true);
        else setDescriptors({ recipes, byId: new Map(entries) });
      },
      () => {
        if (current) setFallback(true);
      },
    );
    return () => {
      current = false;
    };
  }, [recipes, motion, fallback, eligible, empty]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: pending loads belong to the current recipes, renderer and motion setting.
  useEffect(
    () => () => {
      for (const job of jobs.values()) job.abort();
      jobs.clear();
    },
    [jobs, recipes, motion, fallback],
  );
  const portraits = useMemo(
    () =>
      Object.fromEntries(
        Array.from(descriptors?.byId ?? [], ([id, { key, firstFrame, canLoop }]) => [
          id,
          { key, firstFrame, canLoop },
        ]),
      ),
    [descriptors],
  );
  const ready = descriptors?.recipes === recipes && data !== null;
  const lastReadyRows = useRef<readonly ExchangeRowData[]>([]);
  useLayoutEffect(() => {
    if (ready) lastReadyRows.current = data.rows;
  }, [data, ready]);
  const labels = useMemo(
    () => ({
      actions: t('chat.moreActions'),
      copy: t('chat.copy'),
      select: t('chat.selectMessage'),
      preview: t('chat.selectMessagePreview', { text: '{text}' }),
    }),
    [t],
  );
  const selectedIds = useMemo(() => Array.from(selection?.parts.keys() ?? []), [selection?.parts]);
  const themeColors = useMemo(
    () =>
      JSON.stringify({
        foreground: colors.foreground,
        onPrimary: colors.primaryForeground,
        primary: colors.primary,
        mutedForeground: colors.mutedForeground,
        popover: colors.popover,
        card: colors.card,
      }),
    [colors],
  );
  const intent = useCallback(
    ({ nativeEvent: event }: NativeSyntheticEvent<Intent>) => {
      const { id, name } = event;
      if (name === 'older') {
        if (boundary && id === boundary) history?.loadMore?.();
        return;
      }
      const part = data?.parts.get(id);
      if (part && name === 'actions' && event.anchor) {
        const { x, y, width, height } = event.anchor;
        if ([x, y, width, height].every(Number.isFinite) && width > 0 && height > 0) {
          setMenu({ id, anchor: event.anchor, sequence: ++request.current });
        }
        return;
      }
      if (
        part &&
        name === 'position' &&
        typeof event.offset === 'number' &&
        typeof event.atEnd === 'boolean'
      )
        position.current = {
          id,
          offset: event.offset,
          atEnd: event.atEnd,
          messageId: part.messageId,
        };
      if (name === 'unsupported') {
        setFallback(true);
        return;
      }
      if (name === 'copy') {
        const wholeTurn = data?.copyByRow.get(id);
        if (wholeTurn) void copyText(wholeTurn, t);
      }
      if (name === 'select' && part) selection?.toggle(part);
      const author = data?.authors.get(id);
      if (name === 'author' && author) openAuthor?.({ id, handle: author.handle });
      if (name === 'cancelLoop') {
        jobs.get(id)?.abort();
        jobs.delete(id);
        return;
      }
      if (name !== 'needLoop' || jobs.has(id) || motion) return;
      const descriptor = Array.from(descriptors?.byId.values() ?? []).find(
        (entry) => entry.key === id,
      );
      if (!descriptor) return;
      const job = new AbortController();
      jobs.set(id, job);
      const deliver = (tracks: NativeVectorLoop | null) => {
        if (job.signal.aborted) return;
        jobs.delete(id);
        const tag = findNodeHandle(view.current);
        if (tag != null)
          UIManager.dispatchViewManagerCommand(
            tag,
            (
              UIManager.getViewManagerConfig('GemiesExchangeViewport') as {
                Commands: { registerAvatarLoop: number };
              }
            ).Commands.registerAvatarLoop,
            [{ key: id, tracks }],
          );
      };
      void descriptor.loadLoop(job.signal).then(deliver, () => deliver(null));
    },
    [boundary, data, descriptors, history, jobs, motion, openAuthor, selection, t],
  );

  if (!selection || fallback || data === null) {
    const saved = position.current;
    return (
      <GemieThread
        {...props}
        jumpTo={saved && !saved.atEnd ? { id: saved.messageId, request: 1 } : props.jumpTo}
      />
    );
  }
  if (!data.rows.length) return <GemieThread {...props} />;
  // A newly paged author may still be loading their genuine first frame. The
  // prior viewport stays mounted and keeps its scroll state until that author is ready.
  const visibleRows = ready ? data.rows : lastReadyRows.current;
  if (!visibleRows.length) return <GemieThread {...props} messages={[]} conversationLoading />;
  const menuPart = menu && data.parts.get(menu.id);
  const menuCopy = menu && data.copyByRow.get(menu.id);
  const viewport = (
    <View style={{ flex: 1 }}>
      <Viewport
        ref={view}
        style={{ flex: 1 }}
        rows={visibleRows}
        portraits={portraits}
        selectedIds={selectedIds}
        labels={labels}
        {...(supportsAnchoredMenu ? { handlesMessageMenu: true } : {})}
        reducedMotion={motion}
        canOpenAuthor={!!openAuthor}
        dark={isDark}
        themeColors={themeColors}
        initialPosition={position.current}
        oldestPageKey={boundary}
        onExchangeIntent={intent}
      />
      {menu && menuPart ? (
        <DropdownMenu
          open={openSequence === menu.sequence}
          onOpenChange={(open) => setOpenSequence(open ? menu.sequence : undefined)}
        >
          <View
            key={menu.sequence}
            collapsable={false}
            pointerEvents="none"
            importantForAccessibility="no-hide-descendants"
            style={{
              position: 'absolute',
              left: menu.anchor.x,
              top: menu.anchor.y,
              width: menu.anchor.width,
              height: menu.anchor.height,
            }}
            onLayout={() => {
              if (request.current === menu.sequence) setOpenSequence(menu.sequence);
            }}
          >
            <DropdownMenuTrigger restoreFocus={false} label={labels.actions} asChild>
              <View style={{ width: menu.anchor.width, height: menu.anchor.height }} />
            </DropdownMenuTrigger>
          </View>
          <DropdownMenuContent
            nativeFallback="anchored"
            anchorClearance={{ above: menu.anchor.above ?? 0, below: menu.anchor.below ?? 0 }}
          >
            {menuCopy ? (
              <DropdownMenuItem onPress={() => void copyText(menuCopy, t)}>
                {labels.copy}
              </DropdownMenuItem>
            ) : null}
            <DropdownMenuItem onPress={() => selection.toggle(menuPart)}>
              {labels.select}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
    </View>
  );
  // Match AiChatThread's surface ownership when embedded in an app panel or opened standalone.
  return screen ? (
    viewport
  ) : (
    <Screen scroll="auto" contentClearance={0}>
      {viewport}
    </Screen>
  );
}
