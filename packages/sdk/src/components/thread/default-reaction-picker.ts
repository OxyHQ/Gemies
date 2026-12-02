/**
 * Bloom's emoji bar as the conversation's default, imported for its effect by every entry that
 * draws the chat except `@gemies/sdk/ask/lean`, next to `../charts/default-chart-cards`. The only
 * SDK module that imports `@oxy.so/bloom/chat-composer`; `scripts/check-entry-isolation.mjs` holds
 * both.
 */

import { ReactionPicker } from '@oxy.so/bloom/chat-composer';
import { provideDefaultReactionPicker } from './reaction-picker';

provideDefaultReactionPicker(ReactionPicker);
