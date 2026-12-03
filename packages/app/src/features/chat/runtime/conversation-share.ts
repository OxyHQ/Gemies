import { Platform, Share } from 'react-native';
import * as Clipboard from 'expo-clipboard';

/** What became of a share link handed to the person. */
export type ShareLinkOutcome = 'shared' | 'copied' | 'dismissed';

/**
 * Hand a share link to the person, however this platform does that: a conversation's
 * (`useShareConversation` → `share.url`) or a gemie's page (`features/agents/runtime/share-agent.ts`).
 *
 * It opens the system's share sheet wherever there is one: React Native's on a phone (iOS takes the
 * link as a `url`, Android only a `message`, so there the text carries it) and the browser's own
 * (`navigator.share`) on web. Only a browser without one gets the link copied to the clipboard.
 * Closing the sheet is `dismissed`, not a failure; a sheet that cannot open at all falls back to
 * the clipboard.
 */
export async function deliverShareLink(
  url: string,
  title: string,
  text: string,
): Promise<ShareLinkOutcome> {
  if (Platform.OS !== 'web') {
    const result = await Share.share(
      Platform.OS === 'ios' ? { url, title, message: text } : { message: `${text}\n${url}`, title },
    );
    return result.action === Share.dismissedAction ? 'dismissed' : 'shared';
  }
  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      await navigator.share({ url, title, text });
      return 'shared';
    } catch (error: unknown) {
      if (error instanceof Error && error.name === 'AbortError') return 'dismissed';
      // The sheet could not open (no user activation, a blocked frame): copy instead.
    }
  }
  await Clipboard.setStringAsync(url);
  return 'copied';
}
