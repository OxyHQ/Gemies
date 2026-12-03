import { messageEntities } from '@oxy.so/bloom/message-bubble';
import type { ThreadRowProps } from '../../sdk/src/components/thread/ThreadRow';

export const GEMIES_HOME = 'https://gemies.ai';

/** The demo bundles the homepage's published cover so the preview also works offline. */
export function demoLinkPreview(text: string): ThreadRowProps['linkPreview'] {
  for (const entity of messageEntities(text)) {
    if (entity.type !== 'link') continue;
    let url: URL;
    try {
      url = new URL(entity.text.startsWith('www.') ? `https://${entity.text}` : entity.text);
    } catch {
      continue;
    }
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) continue;
    const siteName = url.host.replace(/^www\./, '');
    if (siteName === 'gemies.ai' && url.pathname === '/') {
      return {
        url: url.href,
        siteName,
        title: 'Gemies',
        description:
          'Create your Gemies. Let them work together. Gemies are AI teammates you shape, and Alia is one of them.',
        image: require('../public/og-image.jpg'),
      };
    }
    const path = url.pathname + url.search + url.hash;
    return { url: url.href, siteName, title: path === '/' ? url.origin : path };
  }
  return undefined;
}
