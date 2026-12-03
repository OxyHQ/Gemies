import { describe, expect, it } from 'vitest';

import { readChatPath } from '@/shared/routing/ConversationDestination.bloom';

/**
 * Which primary sidebar row reads as selected. The rows are routes, so the
 * route decides: its first segment, detail pages included. A chat is not a
 * row — it is selected in the tree — and a route the sidebar does not list
 * selects nothing rather than the nearest-looking row.
 */
describe('selectedItemForPath', () => {
  it.each([
    ['/agents', 'agents'],
    ['/agents/abc', 'agents'],
    ['/tasks', 'tasks'],
    ['/skills/create', undefined],
    ['/notifications', 'notifications'],
  ])('%s selects %s', (path, key) => {
    expect(readChatPath(path).primaryItem).toBe(key);
  });

  it.each(['/', '/c/abc', '/settings/general', '/nate', '/agentsx'])(
    '%s selects no row',
    (path) => {
      expect(readChatPath(path).primaryItem).toBeUndefined();
    },
  );
});
