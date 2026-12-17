/**
 * The app's screen a push opens: the `path` every push carries in its data (`/@pepe`, `/c/<id>`),
 * a path of the app with no origin, which the Bloom app's service worker opens on a tap (Bloom's
 * `Notifications`, `docs/bloom-stdlib.mdx`) and its Android tap hands to `Notifications.onOpen`.
 *
 * In the order the Expo app's tap and its service worker read a notification
 * (`use-notification-setup.ts`, `public/sw.js`), so both apps open the same screen:
 *
 * 1. a `path` the notification already names, when it is a path of the app;
 * 2. a gemie's message: its chat, `/@<handle>`;
 * 3. a conversation: `/c/<conversationId>`;
 * 4. a gemie with no handle (`agentId`, `gemieId`): its page, `/agents/<id>`;
 * 5. anything else (a system notice): the inbox, `/notifications`.
 */

/** A path of the app as a browser resolves it: `/`, not a second slash, then only URL characters (Bloom's `APP_PATH`). */
const APP_PATH = /^\/(?!\/)[\w\-.~!$&'()*+,;=:@%/?#]*$/;

const nonEmpty = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() !== '' ? value.trim() : null;

export function notificationPath(notification: {
  readonly conversationId?: string | null;
  readonly data?: Record<string, unknown> | null;
}): string {
  const data = notification.data ?? {};
  const named = data.path;
  if (typeof named === 'string' && APP_PATH.test(named)) return named;

  const handle = nonEmpty(data.agentHandle)?.replace(/^@+/, '');
  if (handle) return `/@${encodeURIComponent(handle)}`;

  const conversationId = nonEmpty(notification.conversationId) ?? nonEmpty(data.conversationId);
  if (conversationId) return `/c/${encodeURIComponent(conversationId)}`;

  const gemieId = nonEmpty(data.agentId) ?? nonEmpty(data.gemieId);
  if (gemieId) return `/agents/${encodeURIComponent(gemieId)}`;

  return '/notifications';
}
