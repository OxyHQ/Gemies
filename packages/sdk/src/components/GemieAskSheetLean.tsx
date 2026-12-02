/**
 * The ask sheet with the voice call and without Bloom's chart cards: what `@gemies/sdk/ask/lean`
 * loads with the first `ask`. Its charts are drawn with the host's `chartCards`; with none, a quote
 * says its price in words and a generated chart is not drawn.
 */

import { GemieAskSheet as TextAskSheet } from './GemieAskSheetBase';
import { withVoiceCall } from './voice/withVoiceCall';

export const GemieAskSheet = withVoiceCall(TextAskSheet, 'GemieAskSheet');
