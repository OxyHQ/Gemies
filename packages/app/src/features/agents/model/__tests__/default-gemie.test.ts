import { describe, expect, it } from 'vitest';
import { ALIA_GEMIE_ID } from '@gemies/sdk/model';
import { defaultGemie } from '../default-gemie';

describe('the account’s default Gemie', () => {
  const first = { _id: 'a', createdAt: '2026-01-01T00:00:00.000Z' };
  const later = { _id: 'c', createdAt: '2026-02-01T00:00:00.000Z' };
  const tied = { ...first, _id: 'b' };

  it('keeps the same implicit default as recent chats reorder the owner’s list', () => {
    expect(defaultGemie([later, first, tied], null)).toBe(first);
    expect(defaultGemie([tied, later, first], undefined)).toBe(first);
    expect(defaultGemie([later, tied, first], 'removed')).toBe(first);
  });
  it('honors an explicit choice, excludes Alia, and handles an empty account', () => {
    expect(defaultGemie([first, later], later._id)).toBe(later);
    expect(defaultGemie([{ ...first, _id: ALIA_GEMIE_ID }, later], ALIA_GEMIE_ID)).toBe(later);
    expect(defaultGemie([], 'inaccessible')).toBeUndefined();
    expect(defaultGemie(undefined, null)).toBeUndefined();
  });
});
