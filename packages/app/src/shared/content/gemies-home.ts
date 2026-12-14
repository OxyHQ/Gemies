import { SOURCE_CODE_URL } from '../platform/oxy-links';
import { WEB_ORIGIN } from '../platform/web-origin';

/**
 * What the home of `gemies.ai` says below its intro: one model, drawn twice. The Worker writes it
 * as HTML before the app is there (`worker/preview.js`) and the app draws it in React
 * (`shared/ui/gemies-home-sections.tsx`), so what a reader sees first is what stays on the screen.
 *
 * The words are the catalogues' (`gemies.home` in `en.json` and `es.json`), where `[text](url)` is
 * a link and every address is a value from here: a translation holds no URL (the API's sanitiser
 * gate reads them). Say only what the product does today, and when they change, change the
 * `<lastmod>` of `/` in `public/sitemap.xml`.
 */

export type Translate = (key: string, values?: Record<string, string>) => string;

export type Segment = string | { text: string; href: string };

export type Block =
  | { kind: 'paragraph'; segments: Segment[] }
  | { kind: 'list'; items: { label: string; description: string }[] };

export interface HomeSection {
  question: string;
  blocks: Block[];
}

const LINK = /\[([^\]]+)\]\(([^)]+)\)/;

/** A catalogue string as its plain runs and its links, in order. */
export function segmentsOf(text: string): Segment[] {
  // With two capture groups, `split` gives: text, label, url, text, …
  const parts = text.split(new RegExp(LINK, 'g'));
  const segments: Segment[] = [];
  for (let index = 0; index < parts.length; index += 3) {
    const plain = parts[index];
    if (plain) segments.push(plain);
    const [label, href] = [parts[index + 1], parts[index + 2]];
    if (label && href) segments.push({ text: label, href });
  }
  return segments;
}

/** The addresses the home's strings name. */
const ADDRESSES = {
  siteDomain: new URL(WEB_ORIGIN).host,
  aliaDomain: 'alia.onl',
  aliaUrl: 'https://alia.onl',
  sdkUrl: 'https://www.npmjs.com/package/@gemies/sdk',
  serverUrl: 'https://www.npmjs.com/package/@gemies/server',
  repository: SOURCE_CODE_URL.replace('https://', ''),
  repositoryUrl: SOURCE_CODE_URL,
  releasesUrl: `${SOURCE_CODE_URL}/releases`,
};

/** The capabilities the home names, of those a Gemie can be given. */
const CAPABILITIES = ['web', 'artifacts', 'automation', 'calls', 'computer'] as const;

// Some of the app's descriptions end their sentence and some do not.
const sentence = (text: string) => (text.endsWith('.') ? text : `${text}.`);

export function gemiesHomeSections(t: Translate): HomeSection[] {
  const paragraph = (key: string, values?: Record<string, string>): Block => ({
    kind: 'paragraph',
    segments: segmentsOf(t(`gemies.home.${key}`, { ...ADDRESSES, ...values })),
  });
  const section = (id: string, ...blocks: Block[]): HomeSection => ({
    question: t(`gemies.home.${id}.question`),
    blocks,
  });

  return [
    section('whatIs', paragraph('whatIs.p1'), paragraph('whatIs.p2')),
    section('whoFor', paragraph('whoFor.p1'), paragraph('whoFor.p2')),
    section('make', paragraph('make.p1'), paragraph('make.p2')),
    section('together', paragraph('together.p1'), paragraph('together.p2')),
    section('can', paragraph('can.p1'), {
      kind: 'list',
      items: CAPABILITIES.map((family) => ({
        label: t(`agents.capabilityFamily.${family}.label`),
        description: sentence(t(`agents.capabilityFamily.${family}.description`)),
      })),
    }),
    section(
      'control',
      paragraph('control.p1'),
      paragraph('control.p2', { setting: t('agents.editor.approvals.enabled') }),
    ),
    section('signIn', paragraph('signIn.p1'), paragraph('signIn.p2')),
    section(
      'platforms',
      paragraph('platforms.p1'),
      paragraph('platforms.p2'),
      paragraph('platforms.p3'),
    ),
    section('official', paragraph('official.p1'), {
      kind: 'paragraph',
      segments: [{ text: t('agents.subtitle'), href: '/agents' }],
    }),
    section('code', paragraph('code.p1'), paragraph('code.p2')),
  ];
}
