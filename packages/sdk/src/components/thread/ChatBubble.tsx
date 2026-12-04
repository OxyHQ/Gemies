import { Checkbox } from '@oxy.so/bloom/checkbox';
import { AgentReplyBubble } from '@oxy.so/bloom/agent-reply';
import type { AiChatTurnAction } from '@oxy.so/bloom/ai-chat';
import { MessageContextMenu, ReactionPicker } from '@oxy.so/bloom/chat-composer';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@oxy.so/bloom/dropdown-menu';
import { useInteractionState, useTouchInput } from '@oxy.so/bloom/hooks';
import {
  MessageBubble,
  ReactionDock,
  standaloneEmojiText,
  type MessageReplyPreview,
} from '@oxy.so/bloom/message-bubble';
import { useTheme } from '@oxy.so/bloom/theme';
import {
  type ComponentProps,
  type ComponentRef,
  type ReactNode,
  type Ref,
  useCallback,
  useMemo,
  useState,
} from 'react';
import { type LayoutChangeEvent, Platform, Pressable, StyleSheet, View } from 'react-native';
import { useLabels } from '../../lib/labels';
import { RiEmojiPicker } from '../icons/RiEmojiPicker';
import { RiMoreDots } from '../icons/RiMoreDots';
import { RiReplyLine } from '../icons/RiReplyLine';
import { RiCheckboxCircleFill } from '@oxy.so/bloom/icons/RiCheckboxCircleFill';
import { RiCheckboxBlankCircleLine } from '@oxy.so/bloom/icons/RiCheckboxBlankCircleLine';
import {
  type BubblePart,
  isPartSelected,
  useMessageSelectionContext,
} from './message-selection-context';
import { TurnMenu } from './TurnMenu';
import { ReplyTargetMarker } from './ReplyTargetMarker';

type Glyph = (props: { width?: number; height?: number; fill?: string }) => ReactNode;
const TOUCH_ACTION_SIZE = 44;

/**
 * One turn as a chat bubble, built after the bubbles of the agent chat this thread is modelled on.
 *
 * The row is a line with an 8px gap: the person's bubble hugs the end with its icons on the side
 * facing the thread, a reply hugs the start with its icons after it. Both fit within 80% of the
 * column. The person's bubble takes the theme's primary and the reply uses Bloom's surface.
 * The icons are 24px round
 * buttons holding a 16px glyph: react (a reply's only: it is a vote), reply (quotes the turn into
 * the composer) and more (the rest of the turn's actions). They show while the row is hovered or a
 * menu of theirs is open. A touch screen offers them together in Bloom's message menu.
 */
export function ChatBubble({
  side,
  replyAppearance,
  reactions = [],
  onReact,
  menu = [],
  onReply,
  followsAuthor = false,
  continuesAuthor = false,
  replyTo,
  onPressReply,
  bubbleRef,
  highlightTarget = false,
  plainText,
  selectionPart,
  media,
  children,
}: {
  /** The complete body when it contains text alone, including an individual delivered segment. */
  plainText?: string;
  selectionPart?: BubblePart;
  media?: ReactNode;
  side: 'user' | 'reply';
  replyAppearance?: 'surface' | 'plain';
  /** The emoji left on this turn: drawn as pills under the bubble. */
  reactions?: readonly string[];
  /** Leave an emoji on this turn, or take it back (a pill pressed, or a pick of the picker). Absent: no react button. */
  onReact?: (emoji: string) => void;
  /** What "more" offers: every other action of the turn. */
  menu?: ReadonlyArray<AiChatTurnAction>;
  /** Quote this turn into the composer. */
  onReply?: () => void;
  /** An author directly above this reply already gives the bubble its top spacing. */
  followsAuthor?: boolean;
  /** A new bubble in the same speaker’s run. */
  continuesAuthor?: boolean;
  replyTo?: MessageReplyPreview;
  onPressReply?: () => void;
  bubbleRef?: Ref<ComponentRef<typeof View>>;
  highlightTarget?: boolean;
  /** The words. A function is handed the colour text takes on the person's bubble (the theme's). */
  children: ReactNode | ((foreground: string | undefined) => ReactNode);
}) {
  const { t } = useLabels();
  const theme = useTheme();
  const selection = useMessageSelectionContext();
  const selecting = selection !== null && selection.parts.size > 0;
  const checked = !!selection && !!selectionPart && isPartSelected(selection, selectionPart);
  const toggle = selection && selectionPart ? () => selection.toggle(selectionPart) : undefined;
  const actions: ReadonlyArray<AiChatTurnAction> = toggle
    ? [
        ...menu,
        {
          key: 'select',
          label: t('chat.selectMessage'),
          icon: RiCheckboxCircleFill,
          onPress: toggle,
        },
      ]
    : menu;
  const CheckIcon = checked ? RiCheckboxCircleFill : RiCheckboxBlankCircleLine;
  const { state: hovered, onIn, onOut } = useInteractionState();
  const [pinned, setPinned] = useState(false);
  const [rowSize, setRowSize] = useState({ width: 0, clearance: 0 });
  const measureTurn = useCallback((event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    const clearance =
      Platform.OS === 'web' ? 0 : Math.max(0, ((height ?? 0) - TOUCH_ACTION_SIZE) / 2);
    setRowSize((previous) =>
      previous.width === width && previous.clearance === clearance
        ? previous
        : { width, clearance },
    );
  }, []);
  const lineFitWidth = rowSize.width;
  const mine = side === 'user';
  const mediaOnly = mine && media != null && plainText === '';
  const touch = useTouchInput();
  const touchActions =
    touch && onReply
      ? [
          {
            key: 'reply',
            label: t('chat.replyToMessage'),
            icon: RiReplyLine,
            onPress: onReply,
            disabled: false,
          },
          ...actions,
        ]
      : actions;
  const [focused, setFocused] = useState(false);
  const shown = touch || focused || Platform.OS !== 'web' || hovered || pinned;
  const hasIcons = onReact !== undefined || onReply !== undefined || actions.length > 0;
  const emojiText = standaloneEmojiText(plainText);
  const content =
    typeof children === 'function'
      ? children(mine ? theme.colors.primaryForeground : undefined)
      : children;
  const messageReactions = useMemo(
    () =>
      reactions.map((emoji) => ({
        emoji,
        count: 1,
        showCount: false,
        mine: true,
        label: t('chat.reaction', { emoji }),
      })),
    [reactions, t],
  );
  const icons =
    selecting || !hasIcons ? null : (
      <View
        style={[styles.icons, { opacity: shown ? 1 : 0 }]}
        pointerEvents={shown ? 'auto' : 'none'}
      >
        {touch ? (
          <MessageContextMenu
            anchorClearance={{ above: rowSize.clearance, below: rowSize.clearance }}
            label={t('chat.turnActions')}
            open={pinned}
            onOpenChange={setPinned}
            items={touchActions.map(({ key, label, icon: Icon, disabled }) => ({
              id: key,
              label,
              icon: (props) => <Icon {...props} />,
              disabled,
            }))}
            onSelect={(id) => touchActions.find((action) => action.key === id)?.onPress()}
            reactions={onReact ? undefined : false}
            selectedReaction={reactions.length === 1 ? reactions[0] : undefined}
            onSelectReaction={(emoji) => {
              setPinned(false);
              onReact?.(emoji);
            }}
          >
            <IconButton label={t('chat.moreActions')} icon={RiMoreDots} touchTarget />
          </MessageContextMenu>
        ) : (
          <>
            {onReact === undefined ? null : (
              <ReactMenu
                label={t('chat.reactToMessage')}
                held={reactions}
                onReact={onReact}
                onOpenChange={setPinned}
              />
            )}
            {onReply === undefined ? null : (
              <IconButton label={t('chat.replyToMessage')} icon={RiReplyLine} onPress={onReply} />
            )}
            {actions.length === 0 ? null : (
              <ActionMenu
                label={t('chat.moreActions')}
                icon={RiMoreDots}
                actions={actions}
                onOpenChange={setPinned}
              />
            )}
          </>
        )}
      </View>
    );
  const check =
    selecting && toggle && selectionPart ? (
      <Checkbox
        checked={checked}
        onCheckedChange={toggle}
        renderIndicator={() => (
          <CheckIcon
            width={22}
            height={22}
            fill={checked ? theme.colors.primary : theme.colors.textSecondary}
          />
        )}
        accessibilityLabel={t('chat.selectMessagePreview', {
          text: selectionPart.text.slice(0, 120) || t('chat.attachment.file'),
        })}
        style={styles.selectionCheck}
        testID={`gemie-select-${selectionPart.messageId}-${selectionPart.index}`}
      />
    ) : null;
  const readOnlyContent = selecting
    ? {
        pointerEvents: 'none' as const,
        'aria-hidden': true,
        importantForAccessibility: 'no-hide-descendants' as const,
        accessibilityElementsHidden: true,
        ...(Platform.OS === 'web' ? { inert: true } : {}),
      }
    : undefined;
  return (
    <View
      ref={bubbleRef}
      collapsable={bubbleRef ? false : undefined}
      style={[
        styles.turn,
        continuesAuthor ? styles.continuation : !followsAuthor && styles.separated,
      ]}
      {...(Platform.OS === 'web'
        ? {
            onPointerEnter: onIn,
            onPointerLeave: onOut,
            onFocus: () => setFocused(true),
            onBlur: () => setFocused(false),
          }
        : {})}
    >
      {selecting && toggle ? (
        <Pressable
          onPress={toggle}
          accessible={false}
          focusable={false}
          tabIndex={-1}
          aria-hidden
          importantForAccessibility="no"
          style={StyleSheet.absoluteFill}
        />
      ) : null}
      <TurnMenu actions={selecting ? [] : actions} touchWeb={touch} label={t('chat.turnActions')}>
        <View style={styles.selectionRow} pointerEvents={selecting ? 'box-none' : undefined}>
          {mine ? null : check}
          <View style={styles.messageColumn} onLayout={measureTurn} {...readOnlyContent}>
            <View style={[styles.bubbleRow, mine && styles.mineBubbleRow]}>
              {mine ? icons : null}
              {mediaOnly ? (
                <View style={styles.bubble}>{media}</View>
              ) : mine || emojiText !== undefined ? (
                <MessageBubble
                  material
                  direction={mine ? 'outgoing' : 'incoming'}
                  text={emojiText}
                  reactions={messageReactions}
                  onToggleReaction={onReact}
                  shape="rounded"
                  rowInsets={false}
                  lineFitWidth={lineFitWidth}
                  maxWidth="100%"
                  replyTo={replyTo}
                  onPressReply={onPressReply}
                  onSwipeReply={onReply}
                  style={styles.bubble}
                >
                  {emojiText === undefined ? content : undefined}
                </MessageBubble>
              ) : messageReactions.length ? (
                <ReactionDock
                  direction="incoming"
                  reactions={messageReactions}
                  onToggle={onReact}
                  style={styles.bubble}
                >
                  <AgentReplyBubble appearance={replyAppearance} lineFitWidth={lineFitWidth}>
                    {content}
                  </AgentReplyBubble>
                </ReactionDock>
              ) : (
                <AgentReplyBubble
                  appearance={replyAppearance}
                  lineFitWidth={lineFitWidth}
                  style={styles.bubble}
                >
                  {content}
                </AgentReplyBubble>
              )}
              {mine ? null : icons}
              {highlightTarget ? <ReplyTargetMarker outgoing={mine} /> : null}
            </View>
          </View>
          {mine ? check : null}
        </View>
        {!mediaOnly && media ? <View {...readOnlyContent}>{media}</View> : null}
      </TurnMenu>
    </View>
  );
}

/** The react button: it opens Bloom's emoji bar, and a pick leaves the emoji (or takes it back). */
function ReactMenu({
  label,
  held,
  onReact,
  onOpenChange,
}: {
  label: string;
  held: readonly string[];
  onReact: (emoji: string) => void;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <ReactionPicker
      trigger={<IconButton label={label} icon={RiEmojiPicker} />}
      triggerLabel={label}
      size="sm"
      selected={held.length === 1 ? held[0] : undefined}
      onOpenChange={onOpenChange}
      onSelectEmoji={onReact}
    />
  );
}

/** A button of the icon group that opens a menu of the turn's actions. */
function ActionMenu({
  label,
  icon,
  actions,
  onOpenChange,
}: {
  label: string;
  icon: Glyph;
  actions: ReadonlyArray<AiChatTurnAction>;
  onOpenChange: (open: boolean) => void;
}) {
  const theme = useTheme();
  return (
    <DropdownMenu onOpenChange={onOpenChange}>
      <DropdownMenuTrigger asChild label={label}>
        <IconButton label={label} icon={icon} />
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        {actions.map((action) => {
          const Item = action.icon;
          return (
            <DropdownMenuItem
              key={action.key}
              disabled={action.disabled}
              onPress={action.onPress}
              leading={<Item width={16} height={16} fill={theme.colors.textSecondary} />}
            >
              {action.label}
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** A 24px round button holding a 16px glyph, washed on hover. It forwards what a trigger hands it. */
function IconButton({
  label,
  icon: Icon,
  onPress,
  touchTarget,
  ...rest
}: { label: string; icon: Glyph; touchTarget?: boolean } & Omit<
  ComponentProps<typeof Pressable>,
  'children'
>) {
  const theme = useTheme();
  const { state: hovered, onIn, onOut } = useInteractionState();
  return (
    <Pressable
      {...rest}
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      onHoverIn={onIn}
      onHoverOut={onOut}
      style={[
        styles.iconButton,
        touchTarget && styles.touchTarget,
        { backgroundColor: hovered ? theme.colors.backgroundSecondary : undefined },
      ]}
    >
      <Icon
        width={16}
        height={16}
        fill={hovered ? theme.colors.text : theme.colors.textSecondary}
      />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  selectionRow: { flexDirection: 'row', alignItems: 'center', columnGap: 6 },
  selectionCheck: { flexShrink: 0, alignItems: 'center', justifyContent: 'center' },
  messageColumn: { flex: 1, minWidth: 0 },
  icons: { flexShrink: 0, flexDirection: 'row', alignItems: 'center', gap: 2 },
  touchTarget: { width: TOUCH_ACTION_SIZE, height: TOUCH_ACTION_SIZE },
  turn: { width: '100%' },
  separated: { paddingTop: 16 },
  continuation: { paddingTop: 4 },
  iconButton: {
    width: 24,
    height: 24,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 9999,
  },
  bubbleRow: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-start',
    gap: 8,
  },
  mineBubbleRow: { justifyContent: 'flex-end' },
  bubble: { minWidth: 0, maxWidth: '80%', flexShrink: 1 },
});
