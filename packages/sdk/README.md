# @gemies/sdk

The Gemies SDK for React Native and Expo apps built on Oxy, which talk to a gemie (Alia unless the
app opens another): the conversation (the chat sheet,
the screen, the thread, the thought panel and the composer), the streaming hook, speech in and
out, and the primitives they are made of. It renders inside the one `OxyProvider` your app already mounts and sends
the signed-in user's Oxy session with every request; it never holds a token of
its own.

The package ships **raw TypeScript source** — `main`, `types` and every
`exports` entry point at `src/`. Your bundler compiles it with the rest of your
app, which is why the section on endpoints below matters more than it would for
a prebuilt library.

It replaced `@alia.onl/sdk` (last version 25.0.1) with no bridge package: the components and
hooks are named `Gemie*` (`GemieChatContent`, `GemieChatSheet`, `GemieAvatar`, `useAskGemie`…),
the default API is `https://api.gemies.ai` and the shared web origin is `https://gemies.ai`. The
mapping is in [`CHANGELOG.md`](./CHANGELOG.md) under 1.0.0.

## Install

```sh
bun add @gemies/sdk
```

`react`, `react-native`, `@oxy.so/core`, `@oxy.so/services` (15 or later), `@oxy.so/bloom-data`
(the conversation runtime's data lives in the signed-in account's store, the one `OxyProvider`
opens with the session, so an account switch never shows the previous account's) and the Expo
modules listed under `peerDependencies` in
`package.json` — among them `expo-clipboard` and `expo-web-browser`, which the thread's copy
button and its sources use — are yours to install. Metro
must resolve package `exports` (`resolver.unstable_enablePackageExports = true`,
the default in Expo SDK 53+), because every icon import is a subpath.

The chat is built from Bloom (`@oxy.so/bloom` 23 or later, a peer dependency) and styled with
React Native styles over Bloom's tokens: the SDK needs no NativeWind, react-native-css or Tailwind,
and its components take `style`, never `className`. Mount Bloom's
`BloomProvider` above it, with the one `KeyboardProvider` your app already has.
The main and conversation sheets use Bloom's default content sizing: they grow and
shrink with the chat up to the shared viewport limit. Bloom coordinates the Screen
content, safe areas and keyboard clearance. Hosts should not add window-height calculations or a second
scroll container to make an embedded chat visible.

Alia's avatar is Bloom's character (`AgentAvatar`), drawn as SVG on web and native (Bloom
17.22 and later). There is nothing to host, fetch or configure: the chat components mount Bloom's
`AgentAvatarProvider` themselves, so the app mounts no avatar provider and passes no URL. The
`ALIA_CHARACTER_RUNTIME_URL` export, the `characterRuntimeUrl` prop and the optional
`@oxy.so/bloom-avatar-native` companion were removed in 23.0.0.

A web app with a Content-Security-Policy composes the SDK's into its own instead of listing
Alia's origins by hand: `@gemies/sdk/csp` exports `GEMIES_SDK_CSP` and `withGemiesSdkCsp(extensions)`
in the shape of `@oxy.so/core`'s `OxyCspExtensions` (a leaf entry). A backend or build script that
writes the headers imports the same declaration from `@gemies/server/csp` (the SDK's tests hold the
two equal), so it does not install this package and its React Native peers:

```ts
import { withGemiesSdkCsp } from '@gemies/server/csp';
app.use(createOxySecurityHeaders({ csp: withGemiesSdkCsp(APP_CSP_EXTENSIONS) }));
```

It declares the API and its WebSocket (`connect-src`), the avatar runtime and the voice call's
worklets on `https://gemies.ai` (`script-src`, with `'wasm-unsafe-eval'` for the runtime's
WebAssembly), attachments and read-aloud clips (`img-src`, `media-src`). No `blob:` script:
the worklets are a content-addressed file on `gemies.ai`, not a blob URL.

The empty chat greets the signed-in person by name ("Hi Nate, what's on your mind?"); pass
`welcomeGreeting` to say something else, or `labels.greeting` / `labels.greetingNamed` to translate it.

Failures (a voice call that cannot start, a dictation error) are shown with Bloom's `toast`,
so the app needs a `ToastOutlet` (`OxyProvider` mounts one), or pass `onError` to handle them.

`GemieAskProvider` follows the language Oxy Services resolves for the active account, including
language changes while its sheet is open. The SDK ships English and Spanish (regional Spanish tags
such as `es-ES` and `es-MX` use Spanish); other languages fall back to English. `GemieChatSheet` and
`GemieChatScreen` select their built-in copy from `labels.locale`. Pass `labels` to override any copy
(`GemieChatLabels`), or `labels.t` for another catalogue. Return the requested key unchanged
when your catalogue does not have a translation. The chat resolves it with its own locale and
parameters when it opens, so the host can leave the SDK catalogue out of the initial bundle.
Nested overrides preserve the surrounding
chat's translations. Bloom's own strings follow `BloomProvider`'s `locale`.

Entry points:

- `@gemies/sdk` — the conversation screen (`GemieChatScreen`, `GemieChatSheet`,
  `GemieChatContent`, the thread `GemieThread`, the work panel `ThoughtPanel`) with its voice call included: the button that opens it, the
  bar with its honest state, the notices (failure, moved to another device, time
  limit) and the transcript in the same thread. Also dictation, read-aloud,
  the conversation runtime, primitives. The call loads on the first call.
- `@gemies/sdk/runtime` — the conversation data layer alone (hooks, cache, stores,
  `GemieRuntimeProvider`), for a sidebar or a test that must not load the chat UI.
- `@gemies/sdk/model` — the conversation as pure data (the records, the timeline, the thought
  panel's steps and sources, tool cards, the markdown export): no React, no Oxy client.
- `@gemies/sdk/csp` — the CSP the SDK needs from a host page (above).
- `@gemies/sdk/voice` — the call's parts (`VoiceSession`, `useVoiceRoom`,
  the audio engine) for a host that builds its own screen.

Voice is on by default; `voice={false}` makes a chat text-only, and
`voice={{ canStartVoice, onVoiceBlocked, onCallEnded, onNotice, sounds }}` brings
what only the host knows (the plan and credits gate, what to refresh when a call
ends, where notices go, the cues it plays). Whether the screen holding the call is the one on
show is `isFocused` of the chat. The conversation a call lives in is the chat's own. Its words are `labels.voiceControls`,
`voiceError`, `voiceEnded`, `voiceEndingSoon` and `voiceBlocked`. A host with its
own screen uses `useVoiceLauncher` and `GemieVoiceCall`, the same pieces.

## Speech

Nothing is recognized on the device. Speech is recognized by Kaana, through
Alia (Alia ADR 0017):

- **Dictation** (`useDictation`, the composer's mic) records a clip — the
  browser's `MediaRecorder`, or the `expo-audio` recorder on iOS and Android —
  and, when the person stops, sends it to `POST /v1/audio/transcriptions`.
  The text arrives once, never partially. Five minutes per clip. Free on every
  Alia plan.
- **A voice call** (`useVoiceRoom`, `VoiceSession`) is a realtime
  speech-to-speech session: a WebSocket to Alia's `GET /v1/voice/session`
  carrying PCM16 24 kHz audio both ways. Turn detection and barge-in are the
  model's; tools run in Alia; the transcript is stored in the conversation.
  Voice calls need a paid Alia plan and use credits per minute.

Audio reaches Alia, Kaana and the model's provider; Alia logs no audio and no
transcript content.

On iOS and Android a call needs
[`react-native-audio-api`](https://github.com/software-mansion/react-native-audio-api)
(a peer of the SDK: the conversation screen includes the call)
and its config plugin, then a new native build:

```json
["react-native-audio-api", {
  "iosMicrophonePermission": "Allow $(PRODUCT_NAME) to hear what you dictate and say in voice calls.",
  "iosBackgroundMode": false,
  "androidForegroundService": false,
  "androidPermissions": ["android.permission.RECORD_AUDIO"]
}]
```

Dictation needs only `expo-audio` (already a peer). Pass `lang` to both hooks
(`speechLanguage` to `GemieComposer`) to follow your app's language.

## Use

```tsx
import { GemieChatScreen } from '@gemies/sdk';

export function Assistant() {
  return <GemieChatScreen />;
}
```

`GemieChatScreen` is a full-screen route: it pads itself by the top and bottom
safe-area insets, so render it where no tab bar or other bottom chrome is drawn.
On iOS and Android its composer rises with the keyboard through
`react-native-keyboard-controller`, which needs the app wrapped in its
`KeyboardProvider` (re-exported here).

The sheet, the screen and the Alia app are three frames around ONE conversation runtime
(see [The conversation runtime](#the-conversation-runtime)): they list, open, create, send,
stop, retry, edit and clear conversations through the same hooks, and a conversation started in
one is the same conversation in the others.

### Which entry to import

| You want | Import from | Bundles the voice call |
|---|---|---|
| The chat with the call (`GemieChatSheet`, `GemieChatScreen`, `GemieChatContent`) | `@gemies/sdk` | yes |
| The same chat, text only | `@gemies/sdk/text` | no |
| One "Ask" sheet at the app's root, loaded with the first `ask` | `@gemies/sdk/ask` | yes, in the sheet's chunk |
| The root's eager Ask provider and hook | `@gemies/sdk/ask/eager` | yes, loaded eagerly |
| The same, text only | `@gemies/sdk/ask/text` | no |
| `@gemies/sdk/ask` without Bloom's chart cards: you pass your own (`chartCards`) | `@gemies/sdk/ask/lean` | yes, in the sheet's chunk |
| Data only: conversations, the stream, the model | `@gemies/sdk/runtime`, `@gemies/sdk/model` | no |
| Her face on a button | `@gemies/sdk/avatar` | no |
| Character parser and runtime URL | `@gemies/sdk/character` | no |
| Voice error messages without the call | `@gemies/sdk/voice/messages` | no |

`voice={false}` hides the call, but the code still ships: the root entry and `@gemies/sdk/ask`
bundle the call (its socket, protocol and audio engine) because their chat can open one. A
text-only app imports from `@gemies/sdk/text` or `@gemies/sdk/ask/text`. Their chat never
reaches those modules and never offers a call, whatever `voice` says. Read-aloud and dictation
are still there, because they belong to the thread and the composer. Types can still come from
`@gemies/sdk`, since type imports are erased. A value imported from the root brings the call
along with it. In CrowdSource's reviewer, `@gemies/sdk/text` made its lazy sheet chunk 98 KB
smaller (raw; 39 KB gzip).

## Any agent, from any app

Every agent — Alia included — is the same agent (ADR 0020), and any Oxy app opens any agent the
person can reach. The wire contract is [`docs/agent-embedding.md`](../../docs/agent-embedding.md).

```tsx
import { GemieAskProvider, useAskGemie } from '@gemies/sdk/ask';

<GemieAskProvider
  agents={{ alia: {}, sindi: { id: SINDI_AGENT_ID } }}  // no id = Alia
  clientContext={`Homiio — viewing listing ${listing.id}`}   // the screen, built per turn
  hostTools={{
    app: 'homiio',
    definitions: [{ name: 'apply_search', description: '…', inputSchema: { type: 'object' } }],
    execute: async (action) => applySearch(action.input),  // → { outcome: 'applied' | … }
  }}
  toolRenderers={{ 'homiio:searchListings': (r) => <ListingCards data={r.output} /> }}
  onFeatureLocked={(key) => showHomiioPlus(key)}
  onShare={({ token }) => shareSheet(`https://homiio.com/shared/${token}`)}
>
  {children}
</GemieAskProvider>;

const { ask, resume, dismiss } = useAskGemie();
ask('sindi', { text: 'Is this flat a good price?' }); // signed out: Oxy's sign-in instead
resume('sindi', conversationId); // a stored conversation, where the person left it
dismiss(); // e.g. after a host tool changed the page under the sheet
```

For a launcher suggestion, use `askDraft` from the same hook, including on
`@gemies/sdk/ask/lean`. Keep the title bound to `ask()` and show the suggestion only while
`canSuggestDraft` is true. Give the suggestion its own accessible label describing the action.

```tsx
const { ask, askDraft, canSuggestDraft } = useAskGemie();
const onPress = canSuggestDraft && suggestion ? () => askDraft(suggestion.draft) : () => ask();
```

The suggestion opens Alia's normal focused composer for editing. The person chooses when to send.
An existing draft, including attachments and tool selections, stays intact. A visitor goes to
sign-in and can choose a suggestion again afterwards.

To offer the same proposals inside Alia's empty sheet, pass `welcomeCards` to the provider.
Use stable unique IDs and localize the titles, descriptions, action labels and prompts in the host.

```tsx
import { GemieAskProvider, type GemieWelcomeCard } from '@gemies/sdk/ask/lean';

const welcomeCards: readonly GemieWelcomeCard[] = proposals.map((proposal) => ({
  id: proposal.id,
  icon: proposal.icon,
  title: proposal.text,
  body: proposal.draft,
  actionLabel: t('alia.launcher.useSuggestion'),
  prompt: proposal.draft,
}));

<GemieAskProvider app={app} welcomeCards={welcomeCards} preload={false}>
  {children}
</GemieAskProvider>;
```

Reading a card leaves the composer alone. Its action fills an empty draft and focuses the
field for editing. It never sends a turn. Recent conversations follow the cards unless
`recentConversations={false}`. A nonempty list replaces the usual `welcomeSuggestions`
on Alia's main sheet. An empty list, other agents and open conversations keep their usual UI.

The lazy Ask entries keep the chat out of the app's entry bundle. They fetch the sheet in
the background once the person is signed in. Set `preload={false}` to wait until the first
press. A cold launcher can offer a suggestion before the draft store loads. The sheet checks
for existing work and active turns when it opens.

Pass the pressed button's live React Native view ref to `openLauncher(buttonRef, draft?)` to
animate the main sheet from that button on versions of Bloom supporting sheet origins. When a
session is minimized, this resumes it from the pressed button and ignores the suggestion. Each
press uses its own ref. The conversation and thought sheets keep their regular transitions.

### Continuing a reply or call

Use a visible launcher inside the app's single provider. Only the launcher needs to subscribe to
the current line. Pass the screen's actual visibility, including navigation focus and whether
the button is on screen. Provide a way to reopen the session and hang up without opening it.

```tsx
import { Button } from 'react-native';
import { GemieAskProvider, useAskGemie, useAskGemieLauncher } from '@gemies/sdk/ask/lean';

function Launcher({ visible }: { visible: boolean }) {
  const line = useAskGemieLauncher({ visible });
  const { ask, startVoice, resumeSession, toggleMute, endVoice } = useAskGemie();
  if (!visible) return null;
  if (!line) return (
    <>
      <Button title="Ask Alia" onPress={() => ask()} />
      <Button title="Start voice" onPress={startVoice} />
    </>
  );
  const title = line.mode === 'voice' ? 'Return to call' : 'Return to reply';
  return (
    <>
      <Button title={title} onPress={resumeSession} />
      {line.mode === 'voice' && <>
        {line.isMuted !== undefined && (
          <Button title={line.isMuted ? 'Unmute' : 'Mute'} onPress={toggleMute} />
        )}
        <Button title="End call" onPress={endVoice} />
      </>}
    </>
  );
}

<GemieAskProvider preload={false}>
  <Launcher visible={screenVisible} />
</GemieAskProvider>
```

Start voice from a deliberate press. The usual eligibility and microphone checks apply. The
sheet offers **Minimize** while a launcher is visible and a reply or call is active. A host
can bind its own button to `minimize()`. Use `line.text` with `line.phraseId` for the current
caption. A streaming phrase can change in place until `isFinal` becomes true. `role` names
the author of those words and `speaker` follows the person speaking now. A text reply shows
up to 140 characters of the current answer. Keep the control's accessible name stable.

`dismiss()`, Back and a regular sheet close end the call. A minimized call ends when its last
visible launcher disappears. Changing accounts or moving the app or tab into the background
also ends it. `toggleMute()` stops or restores outgoing microphone audio. `endVoice()` releases
the call. The text-only Ask entry never loads the voice engine.

The root entry exports the same hooks with the whole chat (its provider imports the sheet statically).
For hosts that need that exact eager behavior without the root barrel, import the provider and
hook from `@gemies/sdk/ask/eager`. The character entry exports `readAgentCharacter`
(a gemie's stored character painted in its account's `color`), `readAgentLook` (the stored
character without a colour, for an editor) and `DEFAULT_AGENT_CHARACTER` without the chat.

**On web, load the chat through ONE async boundary.** Expo's Metro serializer hoists every module
two async chunks share into `__common.js`, which loads at first paint. The SDK draws no async chunk
boundary of its own on web (the call, sounds and pickers import statically there), except the one
of `@gemies/sdk/ask`. So either mount the provider from `@gemies/sdk/ask`, or lazy-import your
own module that imports the root entry (or `@gemies/sdk/text`). Don't do both, or the chat they
share lands in `__common.js`. The text-only entries draw no extra boundary either.

The same goes for what the sheet shares with your own lazy screens. The sheet draws charts (a
market quote, a generated chart) with Bloom's `LineChartCard` and `BarListCard`; if your app also
draws them on a lazy screen of its own, the two chunks share them and Metro hoists them into
`__common.js`. Mount the provider from `@gemies/sdk/ask/lean` instead and pass `chartCards`, the
two cards loaded through the same `import()` your screen uses, so they load once, in their own
chunk:

```tsx
import { GemieAskProvider } from '@gemies/sdk/ask/lean';
import type { GemieChartCards } from '@gemies/sdk/ask/lean';

<GemieAskProvider chartCards={myLazyChartCards /* GemieChartCards */}>{children}</GemieAskProvider>;
```

Without `chartCards` the lean sheet says a quote's price in words and draws no generated chart.

The sheet offers the person's latest conversations with its lead under the greeting
(`recentConversations={false}` turns it off). The code that configures the sheet sits above it, so
`GemieAskProvider` forwards a ref to the same `GemieAsk` for it.

- **The lead.** `agent={{ id }}` (on `GemieChatSheet`, `GemieChatScreen` and `GemieChatContent`) makes
  that agent the conversation's lead: its greeting, name, character and starters
  (`GET /v1/agents/:id/profile`) and the header's first avatar. Omitted, Alia.
- **The participants.** `GemieChatState.participants` is `{ lead, joined }` — the lead, and a
  group's other members; draw it with `GemieParticipants` (or `GemieParticipantsHeader` inside
  Bloom's AI chat shell) wherever the chrome puts the conversation's title.
- **Gemies talking to each other** (Gemies ADR 0042). A gemie that writes to another
  (`sendMessage`) draws a card in the chat — "Pepe is talking to Lumen…", live over the
  conversation's room events, then "Pepe talked to Lumen" — that opens their whole conversation
  read-only over the chat (`GemieBetweenGemies`). An app can give that view a screen of its own and
  list the conversations with `useConversations({ kind: 'gemies' })`.
- **Host tools** are UI effects the app's own client performs. An `alia.host_action` is executed
  once, by `execute`, and its outcome is sent with the next request; an outcome whose request did
  not get through goes with the one after. They are never authority over data.
- **Tool renderers** are keyed `<app>:<tool>`, parsed only from `oxy_<app>__<tool>` /
  `self_<app>__<tool>`, and drawn before the generic tool card — for every gemie in the conversation.
- **Feature gates.** The attach menu offers photos and files as the lead offers them
  (`GET /v1/agents/:id/features`); a locked row, and a turn refused with
  `feature_entitlement_required`, call `onFeatureLocked(key)`. Documents are uploaded to the
  person's Oxy Files (`oxyServices.assets.upload`) and sent as a `file` part.
- **Sharing.** `onShare` receives `{ conversationId, token, expiresAt }` once the SDK has minted
  the link; `useShareConversation()` mints and revokes, and `<GemieSharedConversation token>` reads
  one, signed in or not. `useConversations({ agentId })` lists the person's conversations with one
  agent.

## An "Ask Alia" button with her avatar

```tsx
import { GemieAvatarIcon, useGemieActivity } from '@gemies/sdk';

<Button icon={GemieAvatarIcon} onPress={openGemie}>Ask Alia</Button>;
const state = useGemieActivity(); // 'idle' | 'thinking' | 'working' | 'writing'
```

`GemieAvatarIcon` is a Bloom icon component (`BloomIconComponent`): pass it as `icon` /
`leadingIcon`. Bloom draws her as SVG under its own `AgentAvatarProvider`, so a header that shows
her fetches nothing. While she thinks or works she plays her working turn; reduced motion keeps
her still.

`useGemieActivity()` is the busiest of two sources, so a button reacts even with the sheet closed:

- a turn running in this app: every `useConversationThread` publishes its lifecycle to a shared store;
- her runs for the signed-in person elsewhere (background work, another device): the API's
  `alia:activity` event on the person's `user:<id>` room, over ONE Socket.IO connection per
  API origin, opened with the Oxy session's token only while someone is signed in and a
  consumer is mounted, closed with the last one. A run that goes quiet for 90 s is treated as over.

`socket.io-client` is a regular dependency, not a peer: the SDK owns this connection and an
app should not have to install a transport to use a button.

## The thread

The sheet, the screen and the Alia app draw ONE thread, `GemieThread` (inside `GemieChatContent`),
and nothing else draws turns: Bloom's AI Chat turns with their reveal, the feedback row and the
long-press menu; the reply's Markdown with its rich blocks, its code card and its references;
the work log (`WebSearch`, `TaskList`) and the "Worked for…" line; tool cards; the questions Alia
asked; the plan an agent shows; the failed turn's toast with its Retry; day lines; the window over a long
history with the scroll that goes with it; and the card of an agent's run. What a frame adds is
around it, never in it (`tests/components/thread/one-thread.test.tsx` mounts it both ways and
holds the rows equal, and fails if anything else imports Bloom's thread).

Every chat can be moved around in: `state.openFind` finds words in the loaded messages (⌘F or
Ctrl+F on web, taken only while a chat offers it) and `state.openTurns` lists the turns to jump to.
A host draws the two where it draws its other chat actions.

An agent's permanent thread is `threadHandle`: the conversations behind the open one are paged in
above it, the thread can be searched (`state.openSearch`), and a hit opens the stretch around it.
Those routes (`/agents/thread/:handle/…`) answer Alia's own origins only, as `/conversations` did
before `/v1`: an embedding Oxy app has no agents of its own and passes no handle.

### The work panel, and where it goes

A turn that used tools has a "Worked for…" line; pressing it selects the turn (`useThoughtStore`)
and asks the host to show it (`runtime.showThought`). `ThoughtPanel` — steps, sources, activity —
draws the selection wherever the host puts it: the Alia app's right panel, the sheet's own sheet
over the conversation. A host without `showThought` has no panel, and the line is plain text. A
running turn's first tool opens the panel by itself (`showThought('automatic')`) unless the host
declines because something else is open. A file the turn generated opens where the host keeps its
files (`ThoughtPanel`'s `outputActions`).

### Cards: why weather, market and FairCoin are the SDK's

The weather, market quote and FairCoin price cards are the thread's. Their tools
(`getWeather`, `getMarketQuote`, `getFairCoin`) are in the pipeline every Alia surface calls, and
the card's numbers travel in the message itself (the whole of every range is in the snapshot, so a
thread reopened next month shows the figures it was answered with). So any surface that draws
Alia's reply draws them. The scheduled-task card is the same card with one difference: it points at
a screen of the host's, so it is a link only where `runtime.openAutomation` says where it goes.

## The composer

The sheet, the screen and the Alia app share one composer, `GemieComposer`: Bloom's
`ComposerPill` with files by paste and drop (read with real progress, retried, refused with a
sentence), dictation, suggestions over the field and Alia's questions docked above it.
`GemieChatSheet` and `GemieChatScreen` render it with photos, voice and suggestions, and
`GemieChatSheet` focuses it once the sheet has presented. The conversation also owns the draft
(per conversation and account), sending, rewriting a question already sent, the questions Alia
asked and the power-level selector: give `GemieChatContent` an `onModelChange` and the composer
offers the seven levels (`auto` … `ultra`) with `deviceModels` of the person's own after them;
give it an `addMenu` (rows and what pressing one does) and that menu replaces the photos one. To build your own surface, mount it and
pass what the surface has:

```tsx
import { GemieComposer } from '@gemies/sdk';

<GemieComposer
  value={draft}
  onValueChange={setDraft}
  onSubmit={send}
  busy={isStreaming}
  onStop={stop}
  modes={powerLevels} // the mode selector; omit to hide it
  mode={level}
  onModeChange={setLevel}
  addMenu={groups} // the add menu's rows, and what pressing one does
  onAddMenuSelect={onAdd}
  attachments={files} // omit `onAddAttachment` and the composer takes no paste or drop
  onAddAttachment={addFile}
  onRemoveAttachment={removeFile}
  attachmentKinds={['image']} // what your send carries; others are refused with a sentence
  labels={{ composerSend: 'Enviar' }} // anything omitted is English
/>;
```

## The conversation runtime

Everything that is a conversation lives in `src/runtime`, in layers that depend only downward:

| Layer | What | Public names |
| --- | --- | --- |
| Transport | Alia's REST API over the signed-in person's Oxy client (token, refresh and the single 401 replay are Oxy's); the turn's SSE stream | `useGemieApi`, `GemieApiError` |
| Model and state | the records and their lists in the account's `@oxy.so/bloom-data` store (entities, sources and actions); zustand stores for the composer drafts and the hand-off of a first message | `Message`, `Conversation`, `Conversations`, `ConversationList`, `conversationList`, `conversationCollections`, `useComposerDraftStore`, `useConversationStore` |
| Hooks | `useConversations` (the list, paginated), `useConversation` (one, with its history), `useCreateConversation`, `useRenameConversation`, `useDeleteConversation`, `useClearConversation`, and `useConversationThread`: the live thread of one conversation — messages, `sendMessage`, `createNewConversation`, `editMessage`, `regenerateMessage`, `retryFailedTurn`, `stopGeneration`, `clearConversation`, `startOver`, `ensureConversation` | `use…` |
| UI | `GemieChatContent` (the conversation screen), `GemieChatScreen`, `GemieChatSheet`, `GemieThread`, `ThoughtPanel` | components |

Between the hooks and the components are the hooks of what a person does with a conversation —
`useChatComposer` (the draft, send, edit, suggestions), `useChatVoice` (the call and its
transcript in the thread), `useThreadView` (the present or a moment of an agent's thread),
`useOpenThought`, `useReadAloud`, `useMessageVote` — each used by exactly one layer above it.

An agent's thread and runs (`useThreadHistory`, `useThreadSearch`, `useThreadWindow`,
`useAgentActivity`) read the agent routes through the same API and cache.

### Realtime: one socket, kept by the provider

`GemieRuntimeProvider` holds the signed-in account's ONE Socket.IO connection to `apiUrl`
(`@gemies/sdk/realtime`, [Realtime](../../docs/realtime.mdx)). It keeps the runtime live by itself:
the conversation lists (a new message moves its row to the top with its unread count), an open
conversation's messages (merged by id, so nothing is doubled), reactions, group rooms, an agent
run's panel and "Pepe is typing…" (`GemieParticipants`, `GemieActivityLine`,
`useConversationActivity`). After a reconnect it catches up from its cursor; nothing polls.

A host listens for what is its own on the same connection:

```tsx
import { useRealtimeEvent, useRealtimeReset } from '@gemies/sdk/runtime';

useRealtimeEvent('credits', (frame) => setBalance(frame.data.credits));
useRealtimeEvent('notification', () => refetchNotifications());
useRealtimeReset(() => refetchEverythingYouShow()); // too far behind to catch up
```

A turn goes to `POST {apiUrl}/v1/chat/completions`; conversations to `{apiUrl}/v1/conversations`.
`apiUrl` defaults to `EXPO_PUBLIC_GEMIES_API_URL`, then `https://api.gemies.ai`. A failure to
answer is a typed error that keeps the person's turn in the thread with a retry (`FailedTurn`),
never a filler message; running out of credits or hitting a rate limit is a `UsageLimitError`.

### One gemie as a support desk: `support`

`GemieChatSheet` opens locked to one gemie, with nothing but the conversation, for a signed-in
person and for a visitor with no account. Oxy's website opens Oxana, Oxy's support gemie, this way.
The server's half is [`docs/customer-support.md`](../../docs/customer-support.md).

```tsx
import { useMemo, useRef } from 'react';
import { GemieChatSheet, type GemieChatSheetRef, type GemieSupport } from '@gemies/sdk/text';

const OXANA_GEMIE_ID = '01a2d51f-01f7-759f-9ca5-06c6d1582b0d';

// Signed out, with no OxyProvider. `session` is the host's: it runs the challenge, calls
// `POST /support/session` and keeps the token.
function VisitorSupport({ session, onRequestHuman, onHandoff }: Props) {
  const sheet = useRef<GemieChatSheetRef>(null);
  const support = useMemo<GemieSupport>(
    () => ({
      agentId: OXANA_GEMIE_ID,
      name: 'Oxana',
      credential: {
        getAccessToken: () => session.token(), // Promise<string | null>; the same one while it is valid
        extraHeaders: { 'X-Support-Tenant': 'oxy' },
        onSessionExpired: () => session.renew(), // settles once `token()` gives the new one
      },
      footer: <a href="mailto:support@oxy.so">support@oxy.so</a>,
      onRequestHuman, // "Talk to a person": open the host's form
      onHandoff, // Oxana opened a ticket: { ticketId, ticketToken, conversationId }
    }),
    [session, onRequestHuman, onHandoff],
  );
  return (
    <>
      <button onClick={() => sheet.current?.present()}>Ask Oxana</button>
      <GemieChatSheet ref={sheet} support={support} clientContext="oxy.so/pricing" />
    </>
  );
}

// Signed in: the same option without `credential`, under the page's OxyProvider.
<GemieChatSheet ref={sheet} support={{ agentId: OXANA_GEMIE_ID, name: 'Oxana', footer, onRequestHuman }} />;
```

- **What it has.** The gemie's own avatar, name, greeting and starters, its conversations with this
  person or visitor, and a composer with words, send and stop. `agent`, `model`, `voice`,
  `hostTools`, `onShare` and the host's other controls do nothing beside `support`. It is the option
  that restricts the chat, so any gemie can be given one.
- **What it asks for.** Opening: `GET /v1/agents/:id/profile` and
  `GET /v1/conversations?limit=20&agentId=:id`. The first message: `POST /v1/conversations/new`,
  `GET /v1/conversations/:id` and `POST /v1/chat/completions`. Each later one: only
  `POST /v1/chat/completions`. An earlier conversation: `GET /v1/conversations/:id`, and
  `POST …/read` when it has something unread. Stop: `POST /v1/chat/turns/:id/cancel`. A dropped
  answer: `GET /v1/chat/turns/:id/stream`. Never `/ws`.
- **Its language** is the host's page's: pass `labels={{ locale }}`, a BCP 47 tag (`pt-BR` reads as
  `pt`). The whole dialog speaks it, Bloom's own words included: ar, bn, ca, de, en, es, fr, hi, id,
  it, ja, ko, pt, ru, zh; English for any other. Without `labels.locale` it follows `BloomProvider`'s
  `locale`. Anything else in `labels` (a `greeting`, a `placeholder`) wins over the translation, and
  `welcomeGreeting` over both. The words are in `lib/support-locales/`; an ordinary chat ships
  English and Spanish only. Bloom has no Korean, so its avatar's alt text stays English there.
- **Words already written** in the host's own box go in `support.draft`. They are in the composer when
  the dialog opens, never sent, and never over something the person left there. Clear it when the
  dialog closes (`onDismiss`), or the next opening offers them again.
- **The notice** under the composer names the gemie as an AI and is always there, with "Talk to a
  person", in 15 languages (`lib/support-notice.ts`). `name` is required because that line may not
  wait for the profile.
- **A token is a visitor.** When one is refused (401 `support_session_required`), `onSessionExpired`
  is called once for the requests refused together. The next token has no history: what the page was
  reading is read again, and a message sent to the old conversation starts a new one, which replaces
  it on screen. With no new token the message stays in the thread with Retry.
- **Limits** (`alia.support`) read as the gemie's answer. For a spent day, a full conversation or too
  many messages, the `footer` and "Talk to a person" stand out. A failed turn is told in the
  dialog's language and never in the server's words.
- **A person.** `onRequestHuman` gets `{ agentId, conversationId, locale, aiNoticeVersion, transcript }`.
  The host sends the ticket itself, never with the visitor's token:

```ts
const onRequestHuman = ({ agentId: _agent, ...request }: GemieSupportHumanRequest) =>
  openForm(async ({ email, reason }) => {
    const response = await fetch('https://api.gemies.ai/support/handoff', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' }, // signed in: the person's Oxy bearer too
      body: JSON.stringify({ tenantId: 'oxy', sessionId, email, reason, ...request }),
    });
    const { ticketId, ticketToken } = await response.json(); // keep both, as from `onHandoff`
  });
```

### Configure it once: `GemieRuntimeProvider`

Providers nest and merge, so the sheet works with no provider at all and the Alia app mounts
one above its routes. Everything is optional.

```tsx
import { GemieRuntimeProvider, type GemieRuntimeHost } from '@gemies/sdk';

const host: GemieRuntimeHost = {
  // navigation: the runtime created or chose a conversation / the open one is gone
  openConversation: (id) => router.push(`/c/${id}`),
  closeConversation: () => router.replace('/'),
  // what only the host can show: credits, an artifact panel, a haptic tick
  onUsage: (frame) => updateCredits(frame.credits_remaining),
  onArtifact: (artifact) => rightPanel.show(artifact), // a generated file or a canvas: deck, dashboard, chart…
  turnRequest: () => ({ webSearch: composerMenu.webSearch, deepResearch: composerMenu.deepResearch }),
  // where the work of a turn is read; return false to decline an automatic opening
  showThought: (opening) => (opening === 'automatic' && panel.isOpen ? false : panel.show('thought')),
  openAutomation: (id) => router.push(`/automations/${id}`), // a scheduled-task card is a link
  faviconUrl: (url) => favicons.of(url), // the work log's source icons
  // the edges of a turn this runtime sends
  onTurnStart: () => executor.beginTurn(),
  onTurnEnd: () => executor.runHeldBack(), // finished, stopped or failed: once per turn
};

<GemieRuntimeProvider
  apiUrl="https://api.gemies.ai"
  offline={accountScopedStore}  // optional: where a 401-ed session keeps its conversations
  streamFetch={expoFetch}       // optional: a fetch that can stream a body on native
  speech={{ voice: 'female', tone: 'brief', language: 'es-ES' }} // read-aloud, dictation, calls
  host={host}                   // memoise it
>
  {children}
</GemieRuntimeProvider>;
```

`onTurnStart` is called just before each turn the runtime sends — from the composer, a retry,
an edit or a regenerate — so a host can take what the turn will be judged against at that send.
`onTurnEnd` is called exactly once for each turn the runtime sends, when it stops streaming —
the answer was written, the person pressed Stop, or the turn failed — and only while the
conversation that sent it is still mounted. A host that holds back what would take the chat off
the screen (a host tool that navigates away) runs it there; a surface that left mid-turn is never
called back, so what it held back goes with it.

The sheet and the Alia app differ ONLY in what they put there:

```tsx
// The sheet: nothing to configure; the chat keeps its own conversation.
<GemieChatSheet ref={sheet} />

// The Alia app: its route owns the conversation, its sidebar reads the same list.
<GemieChatContent
  surface                       // the container draws the page's card
  conversationId={id}
  threadHandle={handle}         // an agent's thread: history above, search
  model={powerLevel}
  onModelChange={setPowerLevel} // the composer offers the levels
  addMenu={{ groups, onSelect }} // the host's rows
  chrome={(chat) => ({ header, title, project, actions: <Actions chat={chat} /> })}
  renderUsageLimit={({ error, dismiss }) => <UsageLimitDialog error={error} onDismiss={dismiss} />}
/>
function Sidebar() {
  const { conversations, more } = useConversations(); // the very list the thread keeps up to date
  …
}
```

### Voice lives in the conversation

A call always has a home. With a conversation open the call lives in it; on a new-chat screen
the conversation is created when the call starts (after the plan/credits gate) and the call
opens on the screen that shows it. That is one code path for the sheet, `GemieChatScreen` and the
Alia app (`useVoiceLauncher`'s `resolveConversation` and `useVoiceCallRequests`):

- the sheet has no routes, so the chat itself switches to the new conversation and the call opens
  in place;
- the Alia app's new-chat route is replaced by the conversation's (`host.openConversation`), and
  the call opens on that screen, which takes the pending request.

**Who decides which conversation is open:** the host, when it navigates (it passes
`runtime.openConversation`, or an outer `GemieRuntimeProvider` has one); otherwise the chat.

## Which API the SDK calls

The SDK is Alia's product client and speaks **only to `/v1`**, the Gemies product API: a bearer of
the signed-in person's Oxy session, no cookies, and public CORS — so it works in the browser of
every Oxy app, on that app's own origin, with nothing to configure and no backend in between.

- A turn: `POST {apiUrl}/v1/chat/completions` — the same handler `/alia/chat` mounts, with every
  `alia.*` stream event, `conversationId` and the stored history.
- Conversations: `{apiUrl}/v1/conversations` (list, open, create, save, rename, delete, clear,
  vote). A person's session only: an application key or a bot secret is refused, because a
  conversation is somebody's private history.
- Dictation, read-aloud and the voice call: `/v1/audio/*` and `/v1/voice/session`.

`apiUrl` defaults to `EXPO_PUBLIC_GEMIES_API_URL`, then `https://api.gemies.ai`. `routes.ts` holds
the paths, and `tests/runtime/v1-only.test.ts` fails if the transport builds a URL outside `/v1`.
The one exception is the agent routes (`AGENT_ROUTES`: an agent's thread and its runs), which only
Alia's own clients use.

`model` is a power level (`auto`, `instant`, `medium`, `high`, `xhigh`, `pro`, `ultra`) or an
exact `publisher/model`; it is sent as given, and omitted the server's default answers. The SDK
ships no model identifier of its own.

## Scripts

```sh
bun run typecheck       # tsc --noEmit
bun run test            # vitest
bun run check:entries   # entry isolation; on web, no async chunk boundary but the ask entry's; no retired modules
```

## Licence

Apache-2.0. See `LICENSE` and `NOTICE`.
