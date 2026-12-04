import { buildBloomViews } from '../../../scripts/build-bloom-views.mjs';

// The SDK ships each public symbol independently so views and shared logic can be
// loaded separately. This also tree-shakes the codecs used only by the Android bridge.
const entries = [
  [
    'ComposerPowerControl',
    'ComposerPowerControl/ComposerPowerControl',
    'components/ComposerPowerDOM',
  ],
  [
    'AliaLauncher, aliaLauncherTitle, aliaLauncherHint, aliaCaptionInset, aliaHandoffWidth, aliaPhraseLimit',
    'AliaLauncher/AliaLauncher',
    'components/AliaLauncherView',
    false,
    'react',
  ],
  [
    'AliaCaptionInk, aliaPromptTravel, aliaPromptHold',
    'AliaCaption/AliaCaption',
    'components/AliaCaptionInkView',
    false,
    'react',
  ],
  [
    'aliaSheetPresentation',
    'AliaSheetPresentation/AliaSheetPresentation',
    'components/AliaSheetPresentation',
    false,
    'react',
  ],
  [
    'AliaSheetTopToolbar',
    'AliaSheetTopToolbar/AliaSheetTopToolbar',
    'components/AliaSheetTopToolbarView',
    false,
    'react',
  ],
  [
    'AliaSheetToolbarActions',
    'AliaSheetToolbarActions/AliaSheetToolbarActions',
    'components/AliaSheetToolbarActionsView',
    false,
    'react',
  ],
  ['ChatTranscript', 'ChatTranscript/ChatTranscript', 'components/thread/ChatDateDOM'],
  ['GroupWelcome', 'GroupWelcome/GroupWelcome', 'components/GroupWelcomeDOM', false],
  ['GroupWelcome', 'GroupWelcome/GroupWelcome', 'components/GroupWelcomeCompat', false, 'react'],
  [
    'ExchangeBubble, ExchangeActionsButton',
    'ExchangePresentation/ExchangeBubble',
    'components/thread/ExchangeDOM',
  ],
  [
    'WelcomeHeading, WelcomeSummary, WelcomeDetail',
    'WelcomeDeck/WelcomeDeck',
    'components/WelcomeDeckDOM',
  ],
  ['CallStage', 'GemieCallBody/CallStage', 'components/voice/CallStageDOM'],
  ['visitDateBreaks', 'ChatTimeline/DateBreaks', 'runtime/thread/date-breaks'],
  [
    'ComposerSuggestions',
    'ComposerSuggestions/ComposerSuggestions',
    'components/ComposerSuggestionsDOM',
  ],
  [
    'MessageBubbleGroup',
    'MessageBubbleGroup/MessageBubbleGroup',
    'components/thread/MessageBubbleGroupDOM',
  ],
  [
    'matchingMessages, stepMatch, threadTurnPreviews',
    'ChatTimeline/ThreadFind',
    'runtime/thread/thread-find',
  ],
  [
    'ChatContact, ChatContactAction',
    'ChatAttachments/ChatContact',
    'components/thread/ChatContactDOM',
    false,
  ],
  ['ChatPoll, ChatPollChoice', 'ChatAttachments/ChatPoll', 'components/thread/ChatPollDOM', false],
  ['ChatLocation', 'ChatAttachments/ChatLocation', 'components/thread/ChatLocationDOM'],
  ['orderedSelection', 'ChatTimeline/MessageSelection', 'runtime/thread/ordered-selection'],
  ['deliveredBubbleTexts', 'MessageBubbleGroup/BubbleDelivery', 'lib/bubble-delivery'],
  [
    'initialRows, pageRows, focusMargin, collapseAfter, windowStart, previousPageStart, foldedPageStart, arrivingMessages, indexThreadHistory, indexLiveTimeline',
    'ChatTimeline/ChatTimeline',
    'runtime/thread/chat-timeline',
  ],
  ['AskedQuestionLines', 'Questions/AskedQuestions', 'components/AskedQuestionLinesDOM'],
  ['questionnaireItems', 'Questions/Questionnaire', 'lib/questionnaire-items'],
];

const moduleName = process.argv.find((argument) => argument.startsWith('--module='))?.slice(9);
const selected = moduleName
  ? entries.filter(([, source]) => source.split('/')[0] === moduleName)
  : entries;
if (!selected.length) throw new Error(`Unknown Bloom module: ${moduleName}`);
await buildBloomViews(import.meta.url, selected);
