import { useDemoConversationMedia } from './demo-conversation-media';
import { threadReadingColumn } from '../../sdk/src/components/thread/thread-reading-layout';
import {
  MessageSelectionHeader,
  useMessageSelection,
} from '../../sdk/src/components/thread/MessageSelection';
import { MessageSelectionContext } from '../../sdk/src/components/thread/message-selection-context';
import { useComposerFiles } from '@/features/chat/ui/composer/add-menu';
import { ChatLabelsProvider } from '@/features/chat/ui/chat-labels-provider';
import type { Agent } from '@/shared/contracts/agents';
import {
  ALIA_GEMIE_ID,
  GemieComposer,
  type GemieComposerProps,
  type GemieAttachment,
  type GemieParticipant,
  GemieVoiceButton,
  type VoiceSessionProps,
  gemieParticipantsTitle,
  readAgentCharacter,
  useLabels,
  useVoiceLauncher,
} from '@gemies/sdk';
import {
  isGemieCall,
  type ChatMessageMedia,
  type Message,
  type MessageReply,
  threadDateLabels,
} from '@gemies/sdk/model';
import type { ActorActivityEntry } from '@gemies/sdk/realtime';
import { AiChatContainer, AiChatThread, type AiChatThreadHandle } from '@oxy.so/bloom/ai-chat';
import { useFocusEffect } from 'expo-router';
import { useDemoHistory } from './demo-history';
import { DemoPlayback, type DemoMessage } from './demo-playback';
import { ThreadDateStamp } from '../../sdk/src/components/thread/ThreadDateStamp';
import { GemieCallScreen, VoiceControls } from '@gemies/sdk/voice';
import { FileMessage } from '@oxy.so/bloom/message-media';
import { RiAttachment2 } from '@oxy.so/bloom/icons/RiAttachment2';
import { PageHeader } from '@oxy.so/bloom/page-header';
import { useTheme } from '@oxy.so/bloom/theme';
import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { Linking, Platform, StyleSheet, View } from 'react-native';
import {
  cancelAnimation,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import { AmbientField } from '../../sdk/src/components/AmbientField';
import { GemieExchangeTranscript } from '../../sdk/src/components/GemieBetweenGemies';
import { GemieConversationFrame } from '../../sdk/src/components/GemieConversationFrame';
import { AT_BOTTOM_THRESHOLD } from '../../sdk/src/hooks/useAtBottom';
import { useAmbientWave } from '../../sdk/src/hooks/useAmbientWave';
import { useTimelineShape } from '../../sdk/src/hooks/useTimelineWindow';
import { GemieConversationLink } from '../../sdk/src/components/thread/GemieConversationCard';
import { GemieWorking, useStreamWriting } from '../../sdk/src/components/thread/GemieWorking';
import { finishComposerSend, type TextInputHandle } from '../../sdk/src/lib/text-input';
import {
  ThreadRow,
  continuesMessageAuthor,
  type ThreadActions,
} from '../../sdk/src/components/thread/ThreadRow';
import { useReplyTarget } from '../../sdk/src/components/thread/useReplyTarget';
import { BubblesProvider } from '../../sdk/src/lib/bubbles';
import { releaseAttachmentUri } from '../../sdk/src/runtime/composer-draft-store';
import { ALIA_LEAD, groupParticipants, participantOf } from '../../sdk/src/lib/participants';
import { demoLinkPreview, GEMIES_HOME } from './demo-link-preview';

function openLocalFile(file: GemieAttachment) {
  if (Platform.OS === 'web') {
    const link = document.createElement('a');
    link.href = file.uri;
    link.download = file.name;
    link.click();
  } else {
    void Linking.openURL(file.uri);
  }
}

const DEMO_PICKUP_MS = 6500;
const CONVERSATION_ID = 'demo-gemie-thread';
const EXCHANGE_ID = 'demo-gemie-exchange';
const EXCHANGE_ROW = 'review-summary';
const EMPTY_REACTIONS: readonly string[] = [];
export const GROUP_LAST_MESSAGE = 'He probado el flujo en móvil. Ya podemos enseñarlo.';
type Participant = NonNullable<Message['agentInfo']>;

function participant(agent: Agent): Participant {
  return {
    id: agent._id,
    name: agent.name ?? agent._id,
    character: readAgentCharacter(agent.character, agent.color),
    ...(agent.handle ? { handle: agent.handle } : {}),
    ...(agent.color ? { color: agent.color } : {}),
  };
}

function fixtureMessages(
  lead: Participant,
  peer: Participant,
  timestamp: string,
  group?: readonly Participant[],
) {
  const row = (
    id: string,
    content: Message['content'],
    author?: Participant,
    reactions?: string[],
  ): DemoMessage => ({
    id,
    content,
    role: author === undefined ? 'user' : 'assistant',
    createdAt: timestamp,
    ...(reactions ? { reactions } : {}),
    ...(author === undefined ? {} : { agentInfo: author }),
  });
  const sharedLink: DemoMessage[] =
    lead.id === ALIA_GEMIE_ID
      ? []
      : [
          {
            ...row('shared-homepage', GEMIES_HOME),
            linkPreview: demoLinkPreview(GEMIES_HOME),
          },
        ];
  return {
    messages: group
      ? [
          ...sharedLink,
          row('question', '¿Cómo va la revisión del nuevo chat?'),
          row(
            EXCHANGE_ROW,
            `La navegación ya está lista. ${peer.name}, ¿cómo ves las sugerencias?`,
            lead,
            ['👍'],
          ),
          row('review-design', 'Caben en una línea y se pueden recorrer con el teclado.', peer),
          row('review-latest', 'Os paso la última versión.', peer),
          row('review-detail', GROUP_LAST_MESSAGE, group[2] ?? lead),
        ]
      : [
          ...sharedLink,
          row('question', `¿Puedes revisar con ${peer.name} si la demo funciona sin conexión?`),
          row(
            EXCHANGE_ROW,
            'La demo está lista. El borrador se conserva y puedes reintentar el envío cuando vuelve la conexión.',
            lead,
            ['👍'],
          ),
          row(
            'review-detail',
            `${peer.name} me ha confirmado que en móvil también se puede escribir y reaccionar.`,
            lead,
          ),
          row('review-ready', 'Ya puedes probarlo.', lead),
        ],
    exchange: group
      ? [
          row(
            'exchange-question',
            '¿Podemos recorrer las sugerencias sin salir del compositor?',
            lead,
          ),
          row(
            'exchange-answer',
            'Sí. Las flechas cambian la sugerencia y con Intro se elige.',
            peer,
          ),
        ]
      : [
          row(
            'exchange-question',
            '¿Puedes probar el envío en modo avión y revisar cómo queda el chat en el móvil?',
            lead,
          ),
          row(
            'exchange-answer',
            'El borrador se conservó. Al recuperar la conexión pude reintentar el envío y el chat se veía bien en el móvil.',
            peer,
          ),
        ],
  };
}

export function DemoConversation(props: {
  agents: readonly Agent[];
  activeId: string;
  groupTitle?: string;
  group?: readonly Agent[];
  onOpenNavigation: () => void;
  onOpenProfile: (name: string) => void;
  onOpenDirectChat: NonNullable<ThreadActions['openDirectChat']>;
}) {
  const { sessions, attachmentUrls } = useDemoHistory();
  const [first, second] = props.agents;
  if (!first || !second) return null;
  const selected =
    props.group?.[0] ?? props.agents.find((agent) => agent._id === props.activeId) ?? first;
  const other = props.group?.[1] ?? (selected._id === first._id ? second : first);
  return (
    <ChatLabelsProvider>
      <DemoThread
        key={props.activeId}
        lead={
          props.activeId === ALIA_GEMIE_ID
            ? { ...ALIA_LEAD, id: ALIA_GEMIE_ID }
            : participant(selected)
        }
        peer={participant(other)}
        group={props.group?.map(participant)}
        groupTitle={props.groupTitle}
        onOpenProfile={props.onOpenProfile}
        onOpenDirectChat={props.onOpenDirectChat}
        sessionId={props.activeId}
        sessions={sessions}
        attachmentUrls={attachmentUrls}
        onOpenNavigation={props.onOpenNavigation}
      />
    </ChatLabelsProvider>
  );
}

/** Only the remote answer is simulated. The launcher owns the same ringback as a live call. */
function DemoVoiceSession({
  who,
  onAnswered,
  onEnd,
}: Pick<VoiceSessionProps, 'onAnswered' | 'onEnd'> & { who: GemieParticipant }) {
  const { locale, voiceControls } = useLabels();
  const isAlia = who.id === ALIA_GEMIE_ID;
  const [answered, setAnswered] = useState(isAlia);
  const [isMuted, setMuted] = useState(false);
  const [outputMuted, setOutputMuted] = useState(false);
  const demoVoiceLevel = useSharedValue(0);
  useEffect(() => {
    if (isAlia || !answered) return;
    // Simulate the audio level that the live session gets from the remote speaker.
    demoVoiceLevel.value = withRepeat(
      withSequence(
        withTiming(0.55, { duration: 240 }),
        withTiming(0.12, { duration: 380 }),
        withTiming(0.42, { duration: 260 }),
        withTiming(0.04, { duration: 900 }),
      ),
      -1,
    );
    return () => cancelAnimation(demoVoiceLevel);
  }, [isAlia, answered, demoVoiceLevel]);
  useEffect(() => {
    if (isAlia) return;
    const timer = setTimeout(() => {
      onAnswered?.();
      setAnswered(true);
    }, DEMO_PICKUP_MS);
    return () => clearTimeout(timer);
  }, [isAlia, onAnswered]);

  const notice = locale.startsWith('es') ? 'Llamada de prueba' : 'Demo call';
  const controls = { isMuted, onToggleMute: () => setMuted((value) => !value), onEnd };
  if (isAlia) {
    return (
      <VoiceControls
        {...controls}
        roomState="connected"
        agentState="listening"
        labels={voiceControls}
        notice={locale.startsWith('es') ? 'Modo voz de prueba' : 'Voice mode demo'}
      />
    );
  }
  return (
    <GemieCallScreen
      {...controls}
      participant={who}
      answered={answered}
      agentState={answered ? 'speaking' : 'idle'}
      waveAmplitude={demoVoiceLevel}
      outputMuted={outputMuted}
      onToggleOutput={() => setOutputMuted((value) => !value)}
      notice={answered ? notice : undefined}
    />
  );
}

function DemoDraftComposer({
  visible,
  onSendDraft,
  ...props
}: Omit<GemieComposerProps, 'value' | 'onValueChange' | 'onSubmit'> & {
  visible: boolean;
  onSendDraft: (text: string) => boolean;
}) {
  const [draft, setDraft] = useState('');
  if (!visible) return null;
  return (
    <GemieComposer
      {...props}
      value={draft}
      onValueChange={setDraft}
      onSubmit={() => {
        if (onSendDraft(draft)) setDraft('');
      }}
    />
  );
}

function DemoThread({
  lead,
  peer,
  group,
  groupTitle,
  onOpenProfile,
  onOpenDirectChat,
  sessionId,
  sessions,
  attachmentUrls,
  onOpenNavigation,
}: {
  lead: Participant;
  peer: Participant;
  group?: readonly Participant[];
  groupTitle?: string;
  onOpenProfile: (name: string) => void;
  onOpenDirectChat: NonNullable<ThreadActions['openDirectChat']>;
  sessionId: string;
  sessions: Map<string, DemoPlayback>;
  attachmentUrls: Map<string, string>;
  onOpenNavigation: () => void;
}) {
  const labels = useLabels();
  const { t, locale } = labels;
  const [openedAt] = useState(() => new Date().toISOString());
  const sample = useMemo(
    () => fixtureMessages(lead, peer, openedAt, group),
    [lead, peer, openedAt, group],
  );
  const pair = useMemo(
    () => groupParticipants([participantOf(lead), participantOf(peer)]),
    [lead, peer],
  );
  const participants = useMemo(
    () => groupParticipants((group ?? [lead]).map(participantOf)),
    [group, lead],
  );
  const [playback] = useState(() => {
    const existing = sessions.get(sessionId);
    if (existing) return existing;
    const created = new DemoPlayback(
      sample.messages,
      lead,
      !!group || lead.id !== ALIA_GEMIE_ID,
      group,
    );
    sessions.set(sessionId, created);
    return created;
  });
  const { messages, busy } = useSyncExternalStore(
    playback.subscribe,
    playback.getSnapshot,
    playback.getSnapshot,
  );
  const { setMessages, stop } = playback;
  useFocusEffect(playback.activate);
  const [attachments, setAttachments] = useState<GemieAttachment[]>([]);
  const addAttachment = useCallback(
    (file: GemieAttachment) => {
      if (file.uri.startsWith('blob:')) attachmentUrls.set(file.id, file.uri);
      setAttachments((current) => [
        ...current,
        file.mimeType.startsWith('image/') ? { ...file, type: 'image' } : file,
      ]);
    },
    [attachmentUrls],
  );
  const removeAttachment = useCallback(
    (id: string) => {
      releaseAttachmentUri(attachmentUrls.get(id));
      attachmentUrls.delete(id);
      setAttachments((current) => current.filter((file) => file.id !== id));
    },
    [attachmentUrls],
  );
  const chooseFiles = useComposerFiles(addAttachment);
  const attachmentMenu = useMemo(
    () => [
      {
        label: t('composer.addGroup'),
        rows: [{ id: 'files', label: t('composer.files'), icon: RiAttachment2 }],
      },
    ],
    [t],
  );
  const [replyTo, setReplyTo] = useState<MessageReply>();
  const inputRef = useRef<TextInputHandle>(null);
  const cancelReply = useCallback(() => setReplyTo(undefined), []);
  const [open, setOpen] = useState(false);
  const voice = useVoiceLauncher({
    conversationId: CONVERSATION_ID,
    agentId: lead.id,
    isFocused: !open && !group,
  });
  const showWorking = messages.length === sample.messages.length;
  const threadRef = useRef<AiChatThreadHandle | null>(null);
  const scrolledToLatest = useRef(false);
  const openAtLatest = useCallback(() => {
    if (scrolledToLatest.current || !threadRef.current) return;
    scrolledToLatest.current = true;
    threadRef.current.scrollToEnd({ animated: false });
  }, []);
  const { listRef, openReply, targetProps, navigating } = useReplyTarget(threadRef);
  const { isDark } = useTheme();
  const silent = useSharedValue(0);
  const ambientPaused = voice.isActive && lead.id !== ALIA_GEMIE_ID;
  const wave = useAmbientWave({
    synthesizeMotion: Platform.OS !== 'web',
    paused: ambientPaused,
    isGenerating: busy,
    isTTSPlaying: false,
    ttsWaveAmplitude: silent,
  });
  const presentedArrivals = useRef(new Set<string>()).current;

  const startTurn = useCallback(
    (input: string, replyTo?: MessageReply, files: readonly GemieAttachment[] = []) => {
      const text = input.trim();
      if (!text && !files.length) return false;
      return playback.send({
        content: files.length
          ? [
              { type: 'text', text },
              ...files
                .filter((file) => file.type === 'image')
                .map((file) => ({ type: 'image_url', image_url: { url: file.uri } })),
            ]
          : text,
        linkPreview: lead.id === ALIA_GEMIE_ID && !group ? undefined : demoLinkPreview(text),
        localFiles: files.filter((file) => file.type === 'document'),
        replyTo,
      });
    },
    [group, lead.id, playback],
  );

  const submit = (text: string) => {
    if (!startTurn(text, replyTo, attachments)) return false;
    finishComposerSend(inputRef.current);
    setAttachments([]);
    cancelReply();
    return true;
  };
  const sendCard = (media: ChatMessageMedia) => {
    const sent = playback.send({ content: [media], replyTo });
    if (sent) cancelReply();
    return sent;
  };
  const actions = useMemo<ThreadActions>(
    () => ({
      reactionsOf: (_message, stored) => stored ?? EMPTY_REACTIONS,
      onVotePoll: async (id, optionId) => playback.voteOnPoll(id, optionId),
      react: (id, emoji) =>
        setMessages((current) =>
          current.map((message) => {
            if (message.id !== id) return message;
            const old = message.reactions ?? [];
            const reactions = old.includes(emoji)
              ? old.filter((reaction) => reaction !== emoji)
              : [...old, emoji];
            return { ...message, reactions };
          }),
        ),
      reply: (target) => {
        setReplyTo(target);
        inputRef.current?.focus();
      },
      openReply,
      openDirectChat: onOpenDirectChat,
      copy: async (text) => {
        if (!globalThis.navigator?.clipboard) return false;
        try {
          await globalThis.navigator.clipboard.writeText(text);
          return true;
        } catch {
          return false;
        }
      },
      readAloud: () => undefined,
      vote: () => undefined,
    }),
    [openReply, onOpenDirectChat, playback, setMessages],
  );

  const working: ActorActivityEntry[] = showWorking
    ? [
        {
          conversationId: CONVERSATION_ID,
          sessionId: null,
          agentId: lead.id,
          name: lead.name,
          state: 'tool',
          tool: null,
        },
        ...(group
          ? [
              {
                conversationId: CONVERSATION_ID,
                sessionId: null,
                agentId: peer.id,
                name: peer.name,
                state: 'writing' as const,
                tool: null,
              },
            ]
          : []),
      ]
    : [];
  const messaging = group !== undefined || isGemieCall(lead.id);
  const artwork = useDemoConversationMedia(locale);
  const selection = useMessageSelection(CONVERSATION_ID, messages);
  const shape = useTimelineShape(messages);
  const dateLabels = useMemo(
    () => threadDateLabels(shape, new Date(), locale, t, messaging),
    [shape, locale, t, messaging],
  );
  const activeGemies = useStreamWriting(
    working,
    messages,
    participants,
    participants.lead,
    CONVERSATION_ID,
  );

  return (
    <View style={styles.frame} testID="demo-gemie-conversation">
      <GemieConversationFrame
        background={
          <AmbientField
            ambientMotion={wave.mode === 'thinking' ? 'thinking' : 'idle'}
            waveAmplitude={wave.waveAmplitude}
            agentState={wave.agentState}
            intensity={wave.intensity}
            isDarkMode={isDark}
            paused={ambientPaused}
          />
        }
        readOnlyContent={
          open ? (
            <GemieExchangeTranscript
              testID="demo-gemie-transcript"
              conversationId={EXCHANGE_ID}
              participants={pair}
              messages={sample.exchange}
              onBack={() => setOpen(false)}
              onOpenDirectChat={(author) => {
                setOpen(false);
                onOpenDirectChat(author);
              }}
            />
          ) : undefined
        }
      >
        <MessageSelectionContext.Provider value={messaging ? selection : null}>
          <AiChatContainer
            surface={false}
            floatingChrome
            composerScrimExtent={messaging ? 'edge' : undefined}
            header={
              selection.parts.size ? (
                <MessageSelectionHeader selection={selection} />
              ) : (
                <PageHeader
                  {...gemieParticipantsTitle(participants, {
                    title: groupTitle,
                    onPress: group ? undefined : () => onOpenProfile(lead.name),
                  })}
                  onBack={onOpenNavigation}
                  backLabel="Open navigation"
                  testID="demo-conversation-header"
                  actions={
                    group || !messaging ? undefined : (
                      <GemieVoiceButton
                        agentId={lead.id}
                        disabled={voice.isActive}
                        onPress={voice.start}
                        testID="demo-start-voice"
                      />
                    )
                  }
                />
              )
            }
            composer={
              <>
                {voice.isActive ? (
                  <DemoVoiceSession
                    who={participants.lead}
                    onAnswered={voice.sessionProps.onAnswered}
                    onEnd={voice.end}
                  />
                ) : null}
                <DemoDraftComposer
                  visible={!voice.isActive || lead.id !== ALIA_GEMIE_ID}
                  layout={messaging ? 'chat' : 'pill'}
                  placeholder={group ? labels.composerMessage : labels.placeholder(lead.name)}
                  inputLabel={group ? t('chat.groupPlaceholder') : undefined}
                  emptyAction={
                    messaging ? undefined : (
                      <GemieVoiceButton
                        agentId={lead.id}
                        placement="composer"
                        disabled={busy}
                        onPress={voice.start}
                        testID="demo-start-voice"
                      />
                    )
                  }
                  addMenu={messaging ? attachmentMenu : undefined}
                  onAddMenuSelect={messaging ? () => void chooseFiles() : undefined}
                  attachments={attachments}
                  onAddAttachment={messaging ? addAttachment : undefined}
                  onRemoveAttachment={removeAttachment}
                  inputRef={inputRef}
                  replyTo={replyTo}
                  onCancelReply={cancelReply}
                  onKeyPress={(event) => {
                    if (replyTo && event.nativeEvent.key === 'Escape') {
                      event.preventDefault();
                      cancelReply();
                    }
                  }}
                  onSendDraft={submit}
                  onSendRichMessage={messaging ? sendCard : undefined}
                  richMessageScope={sessionId}
                  busy={busy}
                  onStop={stop}
                  dictationDisabled={voice.isActive}
                  disableKeyboardAvoidance
                />
              </>
            }
          >
            <BubblesProvider value={messaging}>
              <AiChatThread
                contentLayout="full-width"
                ref={threadRef}
                autoFollow={!open && !navigating && selection.parts.size === 0}
                followAnimated={false}
                followThreshold={AT_BOTTOM_THRESHOLD}
              >
                <View ref={listRef} collapsable={false} onLayout={openAtLatest}>
                  {messages.map((message, index) => {
                    const dateLabel = dateLabels.get(message.id);
                    const showArtwork =
                      messaging && message.id === (group ? 'review-latest' : 'review-ready');
                    return (
                      <Fragment key={message.id}>
                        {dateLabel === undefined ? null : (
                          <View style={threadReadingColumn}>
                            <ThreadDateStamp label={dateLabel} />
                          </View>
                        )}
                        <ThreadRow
                          message={message}
                          linkPreview={message.linkPreview}
                          messageRail={showArtwork ? artwork.rail : undefined}
                          messageMedia={
                            showArtwork
                              ? artwork.cover
                              : message.localFiles?.length
                                ? message.localFiles?.map((file) => (
                                    <View key={file.id} style={styles.document}>
                                      <FileMessage
                                        name={file.name}
                                        mimeType={file.mimeType}
                                        sizeBytes={file.size}
                                        onDownload={() => openLocalFile(file)}
                                        onPress={() => openLocalFile(file)}
                                      />
                                    </View>
                                  ))
                                : undefined
                          }
                          {...targetProps(message.id)}
                          presentedArrivals={presentedArrivals}
                          continuesAuthor={
                            messaging &&
                            dateLabel === undefined &&
                            messages[index - 1]?.id !== EXCHANGE_ROW &&
                            continuesMessageAuthor(messages[index - 1], message)
                          }
                          isNew={index >= sample.messages.length}
                          isLastReply={index === messages.length - 1}
                          isLoading={message.isStreaming === true}
                          conversationId={CONVERSATION_ID}
                          actions={actions}
                          readAloudState="idle"
                          readAloudBlocked
                          workStartedAt={null}
                          workEndedAt={null}
                        />

                        {message.id === EXCHANGE_ROW ? (
                          <View style={threadReadingColumn}>
                            <GemieConversationLink
                              members={[peer]}
                              count={sample.exchange.length}
                              expanded={open}
                              onPress={() => setOpen(true)}
                            />
                          </View>
                        ) : null}
                      </Fragment>
                    );
                  })}
                  <View style={threadReadingColumn}>
                    <GemieWorking
                      activity={activeGemies}
                      participants={participants}
                      messages={messages}
                    />
                  </View>
                </View>
              </AiChatThread>
            </BubblesProvider>
          </AiChatContainer>
        </MessageSelectionContext.Provider>
      </GemieConversationFrame>
    </View>
  );
}

const styles = StyleSheet.create({
  frame: { flex: 1 },
  document: { alignSelf: 'flex-end', maxWidth: '80%', marginTop: 4 },
});
