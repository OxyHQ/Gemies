import {
  useState,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  type ReactNode,
  type RefObject,
} from 'react';
import { Keyboard, View, type TextInputKeyPressEvent } from 'react-native';
import type { ComposerLoaderPhase } from '@oxy.so/bloom/composer-loader';
import { Composer } from '@oxy.so/bloom/composer';
import { getComposerPowerControl } from './composer-power-control';
import type {
  ComposerPanelAddMenuGroup,
  ComposerPanelAttachment,
  ComposerPanelPermissionOption,
} from '@oxy.so/bloom/composer-panel';
import { ComposerBanner } from '@oxy.so/bloom/chat-composer';
import { ComposerLoader } from '@oxy.so/bloom/composer-loader';
import { toast } from '@oxy.so/bloom/toast';
import { Text } from '@oxy.so/bloom/typography';
import { useAttachmentIntake } from '../hooks/useAttachmentIntake';
import { useDictation } from '../hooks/useDictation';
import type { Completion } from '../lib/suggestions';
import { composerTiles, intakeError } from '../lib/attachment-tiles';
import { MAX_ATTACHMENT_BYTES, type IntakeKind } from '../lib/attachment-intake';
import { KeyboardAvoidingView } from '../lib/keyboard';
import type { TextInputHandle } from '../lib/text-input';
import { type GemieChatLabels, GemieChatLabelsProvider, useLabels } from '../lib/labels';
import type { AskedQuestion } from '../lib/questions';
import type { VoiceErrorCode } from '../lib/speech-messages';
import { replyPreview, replySenderName } from '../lib/message-reply';
import type { ChatMessageMedia, MessageReply } from '../runtime/types';
import type RichMessageFormView from './RichMessageForm';
import type { SendRichMessage } from './RichMessageForm';
import { loadRichMessageForm } from '../lib/deferred/rich-message-form';
import { RiBarChartLine } from '@oxy.so/bloom/icons/RiBarChartLine';
import { RiContactsBookLine } from '@oxy.so/bloom/icons/RiContactsBookLine';
import { RiMapPinFill } from '@oxy.so/bloom/icons/RiMapPinFill';
import type { DiffComment } from '../runtime/thread/diff-comments';
import type { GemieAttachment, GemieSuggestion } from '../types';
import {
  ComposerDropOverlay,
  useComposerDropTarget,
  useComposerPasteTarget,
} from './ComposerDropZone';
import { ComposerEmojiPicker } from './ComposerEmojiPicker';
import { DiffCommentChips } from './diff/DiffCommentChips';
import { ComposerSuggestions } from './ComposerSuggestions';
import { QuestionCard } from './QuestionCard';
import type { ShortcutKeyEvent } from '../hooks/useApprovalShortcuts';
import type { QuestionCardHandle } from '../hooks/useQuestionKeyboard';
import { createTokenStyles } from '@oxy.so/bloom/theme';

/**
 * Shared draft, attachments and dictation for the SDK sheet and the app. Bloom renders
 * Alia's prompt pill or a Gemie's messaging bar according to the conversation identity.
 *
 * Everything the pill draws is Bloom's: the prompt, the add menu, the mode selector (the
 * pill's permission picker, which is the host's power-level selector), the mic, send / stop, the
 * attachment tiles and the status tab. What this adds is what every Alia surface needs the same
 * way: files arriving by paste and drop (read with real progress, retried, refused with a
 * sentence), dictation, the suggestions over the field, the questions Alia asked docked
 * above it, and the diff comments the next message carries. What differs per surface is a prop: the add menu and the modes are the host's,
 * and a host that offers no way to attach files gets no paste or drop either.
 *
 * A running turn is the stop control and the container's thinking line; the panel takes no
 * loader (Bloom's loader traces the pill, and would light the status tab too).
 */
type RichMessageFormComponent = typeof RichMessageFormView;
const richCommands = [
  { kind: 'poll', id: 'gemies-share-poll', icon: RiBarChartLine },
  { kind: 'contact', id: 'gemies-share-contact', icon: RiContactsBookLine },
  { kind: 'location', id: 'gemies-share-location', icon: RiMapPinFill },
] as const;

const EMPTY_ADD_MENU: readonly ComposerPanelAddMenuGroup[] = [];
/** `[]` hides the selector; Bloom's own four modes are not Alia's. */
const NO_MODES: readonly ComposerPanelPermissionOption[] = [];
const NO_ATTACHMENTS: readonly GemieAttachment[] = [];
const NO_DIFF_COMMENTS: readonly DiffComment[] = [];

/** The rows over the field, as `useComposerSuggestions` hands them back. */
export interface ConversationInputSuggestions<T extends GemieSuggestion = GemieSuggestion> {
  completions: readonly Completion<T>[];
  /** The row the keyboard is on, or -1. */
  selected: number;
  onPick: (suggestion: T) => void;
}

/** The questions Alia asked and the person has not answered (`usePendingQuestions`). */
export interface ConversationInputQuestions {
  items: AskedQuestion[];
  /** Sends the answers as the next message. */
  onSubmit: (message: string) => void;
  onDismiss: () => void;
  /**
   * The composer's chat is on screen, so the card may take the focus when nothing else holds it.
   * Default `false`: on web, ↑ in an empty composer moves into the card either way.
   */
  autoFocus?: boolean;
}

export interface ConversationInputProps<T extends GemieSuggestion = GemieSuggestion> {
  /** Alia's prompt pill or the messaging bar used in direct and group Gemie chats. */
  layout?: 'pill' | 'chat';
  /** Expand Alia’s prompt while its editor is focused. */
  expandOnFocus?: boolean;
  replyTo?: MessageReply;
  onCancelReply?: () => void;
  value: string;
  onValueChange: (value: string) => void;
  /** Sends the draft. */
  onSubmit: () => void;
  /** A turn is streaming. The assistant prompt offers Stop; chat keeps accepting messages. */
  busy?: boolean;
  /** Request lifecycle sent to Bloom's decorative loader; request behavior remains controlled by `busy`. */
  loaderPhase?: ComposerLoaderPhase;
  /** The composer is closed (usage limit). Never reaches stop. */
  disabled?: boolean;
  onStop?: () => void;
  placeholder?: string;
  /** Accessible name of the text field when its visible prompt is abbreviated. */
  inputLabel?: string;
  /** Available power levels for Alia's composer. Omit when the account uses Auto. */
  modes?: readonly ComposerPanelPermissionOption[];
  mode?: string;
  onModeChange?: (mode: string) => void;
  addMenu?: readonly ComposerPanelAddMenuGroup[];
  onAddMenuSelect?: (rowId: string) => void;
  /** Sends the card as its own message, preserving the person's text draft. */
  onSendRichMessage?: SendRichMessage;
  /** The active conversation owns share forms and pending images from its keyboard. */
  richMessageScope?: string;
  /**
   * The draft's files. A composer given no `onAddAttachment` takes none: its surface sends
   * nothing but the text, so no paste, drop or tile may say otherwise.
   */
  attachments?: readonly GemieAttachment[];
  onAddAttachment?: (attachment: GemieAttachment) => void;
  onRemoveAttachment?: (id: string) => void;
  /** The kinds of file the host's send carries; others are refused with a sentence. Default both. */
  attachmentKinds?: readonly IntakeKind[];
  /**
   * The comments on diff lines the draft holds, drawn as chips over the field. A draft with one has
   * something to send, with or without words.
   */
  diffComments?: readonly DiffComment[];
  onRemoveDiffComment?: (id: string) => void;
  /** The suggestions drawn over the field. Their keys are the host's `onKeyPress`. */
  suggestions?: ConversationInputSuggestions<T>;
  /** What Alia is waiting on, docked above the composer. */
  questions?: ConversationInputQuestions;
  /**
   * A coding CLI's permission question (`ApprovalBar`), docked above the composer beside the
   * questions: where the person is about to type the reply that declines it.
   */
  approval?: ReactNode;
  /** Where a message that is not in a running turn yet is (`FollowUpStatus`), over the field. */
  followUp?: ReactNode;
  /** The tab on the card's top edge (`ComposerPanelStatusTab`). */
  status?: ReactNode;
  /** Drawn where send would be while there is nothing to send (voice mode). */
  emptyAction?: ReactNode;
  /**
   * Drawn over the conversation at the composer's top-right corner, and so pinned with it —
   * the jump to the newest turn.
   */
  accessory?: ReactNode;
  /** The field's keys, before the panel's own Enter rule (suggestions over it). */
  onKeyPress?: (event: TextInputKeyPressEvent) => void;
  /** The host already avoids the keyboard. */
  disableKeyboardAvoidance?: boolean;
  /** The field itself, for a host that moves focus into it. */
  inputRef?: RefObject<TextInputHandle | null>;
  /** A live Gemie call is using the microphone. The text field stays available. */
  dictationDisabled?: boolean;
  /** Dictation's language, a BCP-47 tag; omitted, the platform's own. */
  speechLanguage?: string;
  /** The Gemies API, which transcribes dictation; omitted, `EXPO_PUBLIC_GEMIES_API_URL` or production. */
  apiUrl?: string;
  /** Where a refused file or a failed dictation is said; omitted, Bloom's toast. */
  onError?: (message: string) => void;
  /** The composer's copy, over whatever labels are already in reach. */
  labels?: Partial<GemieChatLabels>;
}

function ConversationInputBody<T extends GemieSuggestion>({
  layout = 'pill',
  expandOnFocus,
  replyTo,
  onCancelReply,
  value,
  onValueChange,
  onSubmit,
  busy = false,
  loaderPhase,
  disabled = false,
  onStop,
  placeholder,
  inputLabel,
  modes,
  mode,
  onModeChange,
  addMenu,
  onAddMenuSelect,
  onSendRichMessage,
  richMessageScope,
  attachments = NO_ATTACHMENTS,
  onAddAttachment,
  onRemoveAttachment,
  attachmentKinds,
  diffComments = NO_DIFF_COMMENTS,
  onRemoveDiffComment,
  suggestions,
  questions,
  approval,
  followUp,
  status,
  emptyAction,
  accessory,
  onKeyPress,
  disableKeyboardAvoidance = false,
  inputRef,
  speechLanguage,
  dictationDisabled = false,
  apiUrl,
  onError,
}: Omit<ConversationInputProps<T>, 'labels'>) {
  const styles = useStyles();
  const labels = useLabels();
  const [form, setForm] = useState<{ kind: ChatMessageMedia['type']; scope?: string } | null>(null);
  const [RichMessageForm, setRichMessageForm] = useState<RichMessageFormComponent | null>(null);
  const canShare = onSendRichMessage !== undefined;
  const shareMenu = useMemo(() => {
    if (!canShare) return addMenu ?? EMPTY_ADD_MENU;
    return [
      ...(addMenu ?? EMPTY_ADD_MENU),
      {
        label: labels.share,
        rows: richCommands.map(({ kind, id, icon }) => ({
          id,
          icon,
          label: labels.t(`composer.rich.${kind}`),
          disabled,
        })),
      },
    ];
  }, [canShare, addMenu, disabled, labels]);
  const selectCommand = useCallback(
    (id: string) => {
      const rich = canShare ? richCommands.find((command) => command.id === id) : undefined;
      if (!rich) onAddMenuSelect?.(id);
      else if (!disabled) setForm({ kind: rich.kind, scope: richMessageScope });
    },
    [canShare, disabled, onAddMenuSelect, richMessageScope],
  );
  const report = useCallback(
    (message: string) => (onError ? onError(message) : toast.error(message)),
    [onError],
  );
  const formLoadFailed = labels.t('composer.rich.openFailed');
  useEffect(() => {
    if (!form) return;
    if (!canShare || form.scope !== richMessageScope) {
      setForm(null);
      return;
    }
    if (RichMessageForm) return;

    // Opening the dialog is a discrete menu action, including when its code arrives later.
    // Commit the form as soon as the first import resolves, even on an otherwise idle chat.
    let current = true;
    void loadRichMessageForm().then(
      ({ default: Form }) => {
        if (current) setRichMessageForm(() => Form);
      },
      () => {
        if (current) {
          setForm(null);
          report(formLoadFailed);
        }
      },
    );
    return () => {
      current = false;
    };
  }, [form, canShare, richMessageScope, RichMessageForm, formLoadFailed, report]);
  const ownFieldRef = useRef<TextInputHandle | null>(null);
  const fieldRef = inputRef ?? ownFieldRef;
  const [emojiHint, setEmojiHint] = useState(false);
  const showEmojiHint = useCallback(() => setEmojiHint(true), []);
  const renderEmojiPicker = useCallback(
    (insertEmoji: (emoji: string) => void) => (
      <ComposerEmojiPicker
        inputRef={fieldRef}
        insertEmoji={insertEmoji}
        onKeyboardHint={showEmojiHint}
      />
    ),
    [fieldRef, showEmojiHint],
  );
  useEffect(() => {
    if (!emojiHint) return;
    const hide = () => setEmojiHint(false);
    const timeout = setTimeout(hide, 3000);
    const subscription = Keyboard.addListener('keyboardDidHide', hide);
    return () => {
      clearTimeout(timeout);
      subscription.remove();
    };
  }, [emojiHint]);
  const questionRef = useRef<QuestionCardHandle>(null);
  const returnToField = useCallback(() => fieldRef.current?.focus(), [fieldRef]);
  // ↑ in an empty field moves into the question above it, once the host has had the key.
  const handleKeyPress = useCallback(
    (event: TextInputKeyPressEvent) => {
      onKeyPress?.(event);
      if (event.defaultPrevented || value !== '') return;
      const { key, shiftKey, altKey, ctrlKey, metaKey } = event.nativeEvent as ShortcutKeyEvent;
      if (key !== 'ArrowUp' || shiftKey || altKey || ctrlKey || metaKey) return;
      if (questionRef.current?.focus()) event.preventDefault();
    },
    [onKeyPress, value],
  );
  // Paste is a DOM gesture on a DOM node; the panel publishes no ref to one.
  const hostId = `composer-${useId().replace(/[^a-zA-Z0-9]/g, '')}`;

  // The list's owner releases what a removed tile held (the draft store does).
  const takesFiles = onAddAttachment !== undefined;
  const promptBusy = busy && layout !== 'chat';
  const addAttachment = useCallback(
    (attachment: GemieAttachment) => onAddAttachment?.(attachment),
    [onAddAttachment],
  );
  const removeAttachment = useCallback(
    (id: string) => onRemoveAttachment?.(id),
    [onRemoveAttachment],
  );
  const intake = useAttachmentIntake({ addAttachment, kinds: attachmentKinds });
  // A surface that takes no files still catches a drop or a pasted file, so
  // the browser does not open it in place of the page — and then does nothing.
  const acceptsFiles = takesFiles && !disabled && !promptBusy;
  const reportKeyboardImageError = useCallback(
    (reason: 'too-large' | 'unreadable') => {
      const name = labels.t('chat.attachment.photo');
      report(
        reason === 'too-large'
          ? labels.fileTooLarge(name, `${MAX_ATTACHMENT_BYTES / (1024 * 1024)} MB`)
          : labels.fileReadFailed(name),
      );
    },
    [labels, report],
  );
  useComposerPasteTarget({ elementId: hostId, enabled: acceptsFiles, onFiles: intake.accept });
  // Web only; on native there is no drag, and the hook attaches nothing.
  const isDragOver = useComposerDropTarget({
    elementId: hostId,
    enabled: acceptsFiles,
    onFiles: intake.accept,
  });

  /**
   * A refused file — too large, or empty — is said once, in a toast, and
   * leaves the queue.
   *
   * It is not a tile because Bloom's retry is the PANEL's: with
   * `onAttachmentRetry` set, every error tile draws a retry button, and a
   * refusal has nothing to retry — the same file reaches the same verdict.
   * A tile whose button does nothing is worse than a sentence.
   * A failed READ stays, as an error tile whose retry re-reads its file.
   */
  useEffect(() => {
    for (const item of intake.items) {
      if (item.status !== 'refused') continue;
      const error = intakeError(item, labels);
      if (error !== undefined) report(error);
      intake.dismiss(item.id);
    }
  }, [intake, labels, report]);

  // Landed files, then the ones being read with their real progress, then the
  // ones whose read failed, with why.
  const tiles = useMemo<ComposerPanelAttachment[]>(
    () =>
      composerTiles(attachments, intake.items, labels)
        .filter((tile) => tile.error === undefined || tile.retryable === true)
        .map(({ retryable: _retryable, ...tile }) => tile),
    [attachments, intake.items, labels],
  );
  const removeTile = useCallback(
    (id: string) => {
      if (intake.items.some((item) => item.id === id)) intake.cancel(id);
      else removeAttachment(id);
    },
    [intake, removeAttachment],
  );

  // The draft at the moment the transcription lands, not when the mic was pressed.
  const draftRef = useRef(value);
  draftRef.current = value;
  const insertDictation = useCallback(
    (text: string) => {
      const draft = draftRef.current;
      onValueChange(draft === '' ? text : `${draft} ${text}`);
    },
    [onValueChange],
  );
  const dictation = useDictation({
    lang: speechLanguage,
    ...(apiUrl === undefined ? {} : { apiUrl }),
    onText: insertDictation,
  });
  const { state: dictationState, cancel: cancelDictation } = dictation;
  useEffect(() => {
    if (
      dictationDisabled &&
      (dictationState === 'requesting-permission' || dictationState === 'recording')
    ) {
      cancelDictation();
    }
  }, [dictationDisabled, dictationState, cancelDictation]);

  // Said once per failure: a host re-rendering with new labels is not a new failure.
  const sayVoiceError = useRef<(code: VoiceErrorCode, retry: (() => void) | null) => void>(
    () => undefined,
  );
  sayVoiceError.current = (code, retry) => {
    const message = labels.voiceError(code);
    if (onError || retry === null) report(message);
    else toast.error(message, { action: { label: labels.composerRetry, onClick: retry } });
  };
  const {
    errorCode: dictationError,
    canRetry: dictationCanRetry,
    retry: retryDictation,
  } = dictation;
  useEffect(() => {
    if (dictationError !== null)
      sayVoiceError.current(dictationError, dictationCanRetry ? () => void retryDictation() : null);
  }, [dictationError, dictationCanRetry, retryDictation]);

  const handleListeningChange = useCallback(
    async (next: boolean) => {
      if (next) {
        if (!disabled && !promptBusy && !dictation.isTranscribing) void dictation.start();
        return;
      }
      await dictation.stop();
    },
    [disabled, promptBusy, dictation],
  );
  const remainingSeconds =
    dictation.remainingMs === null ? null : Math.ceil(dictation.remainingMs / 1000);

  const hasContent = value.trim() !== '' || attachments.length > 0 || diffComments.length > 0;
  const removeComment = useCallback(
    (id: string) => onRemoveDiffComment?.(id),
    [onRemoveDiffComment],
  );
  const panelLabels = useMemo(
    () => ({
      message: inputLabel ?? labels.composerMessage,
      addMenu: labels.composerAddMenu,
      permissions: labels.composerModes,
      permissionMode: labels.composerModes,
      voice: labels.composerVoice,
      send: labels.composerSend,
      stop: labels.composerStop,
      remove: labels.composerRemove,
      // Bloom names the button "<retry> <file name>".
      retry: labels.composerRetry,
    }),
    [inputLabel, labels],
  );

  const replyBanner = replyTo ? (
    <ComposerBanner
      kind="reply"
      title={
        replyTo.role === 'user'
          ? labels.t('composer.replyingToSelf')
          : labels.t('composer.replyingTo', { name: replySenderName(replyTo, labels.t) })
      }
      preview={replyPreview(replyTo, labels.t)}
      onClose={onCancelReply}
      closeLabel={labels.t('composer.cancelReply')}
      testID="gemie-composer-reply"
    />
  ) : null;

  const phase = loaderPhase ?? (busy ? 'streaming' : 'idle');
  const renderChatSurface = useCallback(
    (content: ReactNode, radius: number) => (
      <ComposerLoader phase={phase} radius={radius}>
        {content}
      </ComposerLoader>
    ),
    [phase],
  );
  const PowerControl =
    layout === 'pill' && modes?.length && onModeChange ? getComposerPowerControl() : null;
  const powerLabels = useMemo(() => modes?.map((option) => option.label) ?? [], [modes]);
  const selectPower = useCallback(
    (index: number) => {
      const option = modes?.[index];
      if (option) onModeChange?.(option.id);
    },
    [modes, onModeChange],
  );
  const pill = (
    <Composer
      layout={layout}
      expandOnFocus={expandOnFocus}
      renderEmojiPicker={layout === 'chat' ? renderEmojiPicker : undefined}
      renderChatSurface={layout === 'chat' ? renderChatSurface : undefined}
      replyPreview={layout === 'chat' ? replyBanner : undefined}
      value={value}
      onValueChange={onValueChange}
      onSubmit={() => onSubmit()}
      inputRef={fieldRef}
      onKeyboardImage={
        acceptsFiles && (attachmentKinds?.includes('image') ?? true)
          ? intake.acceptKeyboardImage
          : undefined
      }
      keyboardImageScope={richMessageScope}
      onKeyboardImageError={reportKeyboardImageError}
      busy={promptBusy}
      onStop={layout === 'chat' ? undefined : onStop}
      disabled={disabled || intake.isBusy || !hasContent}
      placeholder={placeholder ?? labels.placeholder('Alia')}
      compactPlaceholder={layout === 'chat' ? placeholder : undefined}
      addMenu={shareMenu}
      onAddMenuSelect={canShare ? selectCommand : onAddMenuSelect}
      modeControl={
        PowerControl && modes ? (
          <PowerControl
            title={labels.t('composer.thinkingLevel')}
            labels={powerLabels}
            selected={Math.max(
              0,
              modes.findIndex((option) => option.id === mode),
            )}
            onSelect={selectPower}
          />
        ) : undefined
      }
      permissions={modes ?? NO_MODES}
      permission={mode}
      onPermissionChange={onModeChange}
      showVoice={dictationDisabled ? false : undefined}
      voiceState={
        dictation.isTranscribing
          ? 'transcribing'
          : dictation.isRecording || dictation.state === 'requesting-permission'
            ? 'recording'
            : 'idle'
      }
      onVoiceStateChange={
        dictationDisabled ? undefined : (next) => void handleListeningChange(next === 'recording')
      }
      attachments={tiles}
      onRemoveAttachment={removeTile}
      // Clears the tile's error and starts its progress again: `intake.retry`
      // puts the item back to `reading` over the same `File`.
      onAttachmentRetry={intake.retry}
      status={status}
      emptyAction={diffComments.length === 0 ? emptyAction : undefined}
      onKeyPress={handleKeyPress}
      labels={panelLabels}
      // The loader paints the pill's surface behind its light; the controls go frosted over it.
      surface={false}
      frosted={busy}
    />
  );

  const host = (
    // The transcript's column (Bloom's `AgentChat`: 768 at most, centred), so
    // the composer and the conversation share one edge.
    <View id={hostId} style={styles.composer}>
      {remainingSeconds !== null ? (
        <Text style={styles.countdown} accessibilityLiveRegion="polite" aria-live="polite">
          {labels.dictationRemaining(remainingSeconds)}
        </Text>
      ) : null}
      {approval}
      {questions && questions.items.length > 0 ? (
        // Beside the loader, not through the pill's `question` slot: the light traces the box it
        // wraps, so a question inside it would be ringed too.
        <QuestionCard
          ref={questionRef}
          questions={questions.items}
          onSubmit={questions.onSubmit}
          onDismiss={questions.onDismiss}
          autoFocus={questions.autoFocus}
          onReturnFocus={returnToField}
        />
      ) : null}
      {followUp}
      <DiffCommentChips comments={diffComments} onRemove={removeComment} />
      {layout === 'pill' ? replyBanner : null}
      {layout === 'chat' && emojiHint ? (
        <Text
          variant="caption-1-regular"
          style={styles.keyboardHint}
          accessibilityLiveRegion="polite"
        >
          {labels.t('composer.keyboardEmojiHint')}
        </Text>
      ) : null}
      {layout === 'chat' ? pill : <ComposerLoader phase={phase}>{pill}</ComposerLoader>}
      <ComposerDropOverlay visible={takesFiles && isDragOver} enabled={acceptsFiles} />
      {accessory ? (
        <View pointerEvents="box-none" style={styles.accessory}>
          {accessory}
        </View>
      ) : null}
    </View>
  );

  return (
    <>
      {canShare &&
      form &&
      form.scope === richMessageScope &&
      RichMessageForm &&
      onSendRichMessage ? (
        <RichMessageForm
          key={form.kind}
          kind={form.kind}
          disabled={disabled}
          onSend={onSendRichMessage}
          onClose={() => setForm((current) => (current === form ? null : current))}
        />
      ) : null}
      {suggestions ? (
        <ComposerSuggestions
          completions={suggestions.completions}
          selected={suggestions.selected}
          onPick={suggestions.onPick}
        />
      ) : null}
      {disableKeyboardAvoidance ? (
        host
      ) : (
        <KeyboardAvoidingView behavior="padding">{host}</KeyboardAvoidingView>
      )}
    </>
  );
}

export function ConversationInput<T extends GemieSuggestion = GemieSuggestion>({
  labels,
  ...props
}: ConversationInputProps<T>) {
  return (
    <GemieChatLabelsProvider labels={labels}>
      <ConversationInputBody {...props} />
    </GemieChatLabelsProvider>
  );
}

const useStyles = createTokenStyles((t) => ({
  composer: { width: '100%', maxWidth: 768, alignSelf: 'center' },
  keyboardHint: { alignSelf: 'center', color: t.mutedForeground, marginBottom: 4 },
  countdown: {
    marginBottom: 4,
    alignSelf: 'center',
    fontSize: 14,
    color: t.mutedForeground,
    lineHeight: 20,
  },
  accessory: { position: 'absolute', right: 0, bottom: '100%', marginBottom: 8 },
}));
