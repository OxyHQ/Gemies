import { describe, expect, it } from 'vitest';
import {
  accessLines,
  canWrite,
  changesAccess,
  conflictingFlags,
  pairedRecord,
  reconnectHint,
  resolveWrite,
} from '../pairing.js';
import type { PairedAgent } from '../state.js';

/**
 * A coding CLI starts read-only; `--write` is the only way to let it edit files, and an agent that is
 * already paired keeps what it had unless a flag says otherwise.
 */
const redeemed: PairedAgent = {
  agentId: 'a1',
  name: 'Codex · desk',
  cli: 'codex',
  apiBaseUrl: 'https://api.gemies.ai',
  credential: 'gxa_new',
};

describe('access of a pairing', () => {
  it('a fresh pairing without --write is read-only', () => {
    const record = pairedRecord({ agent: redeemed, flags: {}, cwd: '/work' });
    expect(record.write).toBe(false);
    expect(record.cwd).toBe('/work');
    expect(canWrite(record)).toBe(false);
  });

  it('--write on a fresh pairing lets it edit', () => {
    expect(pairedRecord({ agent: redeemed, flags: { write: true }, cwd: '/work' }).write).toBe(
      true,
    );
  });

  it('--read-only is still accepted and is read-only', () => {
    expect(pairedRecord({ agent: redeemed, flags: { readOnly: true }, cwd: '/w' }).write).toBe(
      false,
    );
  });

  it('an agent already paired keeps its stored value when no flag is given', () => {
    const writable: PairedAgent = { ...redeemed, credential: 'gxa_old', write: true, cwd: '/old' };
    const readOnly: PairedAgent = { ...writable, write: false };
    expect(
      pairedRecord({ agent: redeemed, existing: writable, flags: {}, cwd: '/new' }),
    ).toMatchObject({
      credential: 'gxa_new',
      write: true,
      cwd: '/new',
    });
    expect(pairedRecord({ agent: redeemed, existing: readOnly, flags: {} }).write).toBe(false);
    // Paired by an older version that never stored it: it could edit, and still can.
    const { write: _unset, ...legacy } = writable;
    const kept = pairedRecord({ agent: redeemed, existing: legacy, flags: {} });
    expect(kept.write).toBeUndefined();
    expect(canWrite(kept)).toBe(true);
  });

  it('a flag changes an agent already paired, and only the one asked', () => {
    const existing: PairedAgent = { ...redeemed, write: false, cwd: '/old' };
    expect(pairedRecord({ agent: existing, existing, flags: { write: true } })).toMatchObject({
      write: true,
      cwd: '/old',
    });
    const writable: PairedAgent = { ...existing, write: true };
    expect(
      pairedRecord({ agent: writable, existing: writable, flags: { readOnly: true } }).write,
    ).toBe(false);
    expect(changesAccess({})).toBe(false);
    expect(changesAccess({ write: true })).toBe(true);
    expect(changesAccess({ readOnly: true })).toBe(true);
    expect(resolveWrite({}, undefined)).toBe(false);
  });

  it('the two flags together contradict each other', () => {
    expect(conflictingFlags({ write: true, readOnly: true })).toBe(true);
    expect(conflictingFlags({ write: true })).toBe(false);
  });

  it('the chatgpt kind has no folder or write concept', () => {
    const chatgpt = { ...redeemed, cli: 'chatgpt' } as unknown as PairedAgent;
    expect(pairedRecord({ agent: chatgpt, flags: { write: true }, cwd: '/work' })).toEqual(chatgpt);
    expect(accessLines(chatgpt)).toEqual([]);
  });
});

describe('what the person is told', () => {
  it('states the access level', () => {
    expect(accessLines({ ...redeemed, cwd: '/work', write: false })).toEqual([
      'Works in: /work',
      'Access: read-only — pass --write to let it edit files',
    ]);
    expect(accessLines({ ...redeemed, cwd: '/work', write: true })).toEqual([
      'Works in: /work',
      'Access: can edit files in /work',
    ]);
  });

  it('gives the one-line fix for an agent paired by Codea 3.x', () => {
    const hint = reconnectHint({ name: 'Codex · desk', cli: 'codex' });
    expect(hint).toContain('Settings → Connect external Gemie');
    expect(hint).toContain('`gemies connect <code> --cli codex`');
  });
});
