import { buildBloomViews } from '../../../scripts/build-bloom-views.mjs';

// The SDK ships each public symbol independently so views and shared logic can be
// loaded separately. This also tree-shakes the codecs used only by the Android bridge.
const entries = [
  ['CallStage', 'GemieCallBody/CallStage', 'components/voice/CallStageDOM'],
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
  ['deliveredBubbleTexts', 'MessageBubbleGroup/BubbleDelivery', 'lib/bubble-delivery'],
  [
    'initialRows, pageRows, focusMargin, collapseAfter, windowStart, previousPageStart, foldedPageStart, arrivingMessages, indexThreadHistory',
    'ChatTimeline/ChatTimeline',
    'runtime/thread/chat-timeline',
  ],
];

await buildBloomViews(import.meta.url, entries);
