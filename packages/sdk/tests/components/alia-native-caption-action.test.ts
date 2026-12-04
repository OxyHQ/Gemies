import { expect, it } from 'vitest';
import {
  pressedSuggestion,
  suggestionPageID,
} from '../../src/components/alia-native-caption-action';

it('opens the draft of the painted caption after the suggestion advances', () => {
  const first = { text: 'Show me my notes', draft: 'Open my meeting notes', gemieName: 'Mira' };
  const id = suggestionPageID('notes', first, 2);
  expect(id).not.toBe(suggestionPageID('notes', { ...first, draft: 'Open a new note' }, 2));
  expect(pressedSuggestion(id, 'notes')).toEqual(first);
  expect(pressedSuggestion(id, 'profile')).toBeUndefined();
  expect(pressedSuggestion('title', 'notes')).toBeUndefined();
  expect(pressedSuggestion(JSON.stringify(['turn', 2]), 'notes')).toBeUndefined();
});
