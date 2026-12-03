/**
 * The frames `@gemies/cli` sends for an edit, read by the relay (ADR 0043 §5). The CLI mirrors this
 * contract by hand, so the two meet in one file: its suite proves each CLI's events become these
 * frames (`packages/cli/src/external/__tests__/activity.test.ts`), and this one that
 * `sanitizeActivity` turns them into the files the conversation shows.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { ExternalFileChange } from '../../../domain/external-agent.js';
import { sanitizeActivity } from '../relay.js';

type Shown = Pick<ExternalFileChange, 'path' | 'operation' | 'additions' | 'deletions'> & {
  patch: boolean;
};

const EDITS = JSON.parse(
  readFileSync(
    new URL(
      '../../../../../cli/src/external/__tests__/fixtures/edit-activities.json',
      import.meta.url,
    ),
    'utf8',
  ),
) as { name: string; frames: unknown[]; shown: Shown[] }[];

describe('sanitizeActivity, on the CLI’s edit frames', () => {
  it.each(EDITS)('$name', ({ frames, shown }) => {
    const [running, done] = frames.map((frame) => sanitizeActivity(frame, { cwd: '/work/app' }));
    expect(running).not.toHaveProperty('changes');
    expect(
      done?.changes?.map(({ path, operation, additions, deletions, patch }) => ({
        path,
        operation,
        additions,
        deletions,
        patch: patch !== undefined,
      })),
    ).toEqual(shown);
  });
});
