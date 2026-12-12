import { buildBloomViews } from '../../../scripts/build-bloom-views.mjs';

// The SDK ships each public symbol independently so views and shared logic can be
// loaded separately. This also tree-shakes the codecs used only by the Android bridge.
const entries = [
  [
    'ComposerPowerControl',
    'composer-power-control/ComposerPowerControl',
    'components/ComposerPowerDOM',
  ],
  [
    'AliaLauncher, aliaLauncherTitle, aliaLauncherHint, aliaCaptionInset, aliaHandoffWidth, aliaPhraseLimit',
    'alia-launcher/AliaLauncher',
    'components/AliaLauncherView',
    false,
    'react',
  ],
  [
    'AliaCaptionInk, aliaPromptTravel, aliaPromptHold',
    'alia-caption/AliaCaption',
    'components/AliaCaptionInkView',
    false,
    'react',
  ],
  [
    'aliaSheetPresentation',
    'alia-sheet-presentation/AliaSheetPresentation',
    'components/AliaSheetPresentation',
    false,
    'react',
  ],
  [
    'AliaSheetTopToolbar',
    'alia-sheet-top-toolbar/AliaSheetTopToolbar',
    'components/AliaSheetTopToolbarView',
    false,
    'react',
  ],
  [
    'AliaSheetToolbarActions',
    'alia-sheet-toolbar-actions/AliaSheetToolbarActions',
    'components/AliaSheetToolbarActionsView',
    false,
    'react',
  ],
  // BloomUI's conversation (`Conversation`), from the Bloom checkout beside this repository: the one day label and date breaks.
  ['ChatTranscript', 'bloomui:Conversation/ChatTranscript', 'components/thread/ChatDateDOM'],
  ['GroupWelcome', 'group-welcome/GroupWelcome', 'components/GroupWelcomeDOM', false],
  ['GroupWelcome', 'group-welcome/GroupWelcome', 'components/GroupWelcomeCompat', false, 'react'],
  [
    'ExchangeBubble, ExchangeActionsButton',
    'exchange-presentation/ExchangeBubble',
    'components/thread/ExchangeDOM',
  ],
  [
    'WelcomeHeading, WelcomeSummary, WelcomeDetail',
    'welcome-deck/WelcomeDeck',
    'components/WelcomeDeckDOM',
  ],
  ['CallStage', 'gemie-call-body/CallStage', 'components/voice/CallStageDOM'],
  ['visitDateBreaks', 'bloomui:Conversation/DateBreaks', 'runtime/thread/date-breaks'],
  [
    'ComposerSuggestions',
    'composer-suggestions/ComposerSuggestions',
    'components/ComposerSuggestionsDOM',
  ],
  [
    'MessageBubbleGroup',
    'message-bubble-group/MessageBubbleGroup',
    'components/thread/MessageBubbleGroupDOM',
  ],
  [
    'matchingMessages, stepMatch, threadTurnPreviews',
    'chat-timeline/ThreadFind',
    'runtime/thread/thread-find',
  ],
  [
    'ChatContact, ChatContactAction',
    'chat-attachments/ChatContact',
    'components/thread/ChatContactDOM',
    false,
  ],
  ['ChatPoll, ChatPollChoice', 'chat-attachments/ChatPoll', 'components/thread/ChatPollDOM', false],
  ['ChatLocation', 'chat-attachments/ChatLocation', 'components/thread/ChatLocationDOM'],
  ['orderedSelection', 'chat-timeline/MessageSelection', 'runtime/thread/ordered-selection'],
  ['deliveredBubbleTexts', 'message-bubble-group/BubbleDelivery', 'lib/bubble-delivery'],
  [
    'initialRows, pageRows, focusMargin, collapseAfter, windowStart, previousPageStart, foldedPageStart, arrivingMessages, indexThreadHistory, indexLiveTimeline',
    'chat-timeline/ChatTimeline',
    'runtime/thread/chat-timeline',
  ],
  ['AskedQuestionLines', 'questions/AskedQuestions', 'components/AskedQuestionLinesDOM'],
  ['questionnaireItems', 'questions/Questionnaire', 'lib/questionnaire-items'],
];

// `--module=GemieThread` builds one module's entries: the module is its folder's name in PascalCase (bloom.json, ADR 0012).
const pascal = (folder) =>
  folder.startsWith('bloomui:')
    ? folder.slice('bloomui:'.length)
    : folder.replace(/(^|-)([a-z])/g, (_, __, c) => c.toUpperCase());
const moduleName = process.argv.find((argument) => argument.startsWith('--module='))?.slice(9);
const selected = moduleName
  ? entries.filter(([, source]) => pascal(source.split('/')[0]) === moduleName)
  : entries;
if (!selected.length) throw new Error(`Unknown Bloom module: ${moduleName}`);
await buildBloomViews(import.meta.url, selected);
