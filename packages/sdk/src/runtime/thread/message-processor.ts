/**
 * Message Processor - Platform-specific message processing
 *
 * This module handles platform-specific processing of AI responses.
 * Different platforms (Web/Mobile App vs Telegram) have different capabilities,
 * so we process messages differently for each.
 */

import { TITLE_STRIP_RE } from './title-tags';

export type Platform = 'app' | 'telegram';

export interface ProcessedMessage {
  text: string;
  components?: any[]; // Visual components for the app (COMPACTLIST, BANNER, etc.)
  metadata?: Record<string, any>;
}

/*
 * A message is text anyone can write, and it is processed as the thread draws it, so every pattern
 * here reads it once: a tag's name and attributes never hold another `[`, which makes many unclosed
 * tags cost no more than one.
 */

/** A tag that stands alone: `[NAME …]`, with or without the `ALIA_` prefix. */
const tag = (rest: string) => new RegExp(String.raw`\[(?:ALIA_)?${rest}`, 'g');

const REACT = tag(String.raw`REACT:[^[\]]+\][^\S\u2029]*`);
const TGIMAGE = tag(String.raw`TGIMAGE[^[\]]*\][^\S\u2029]*`);
const TGDOC = tag(String.raw`TGDOC[^[\]]*\][^\S\u2029]*`);
const IMAGE = tag(String.raw`IMAGE[^[\]]*\]`);
const CREDIBILITY = tag(String.raw`CREDIBILITY[^[\]]*\]`);

/** The tags that open and close a `[NAME …]…[/NAME]` block. */
const markers = (name: string) =>
  new RegExp(String.raw`\[(?:ALIA_)?${name}[^[\]]*\]|\[\/(?:ALIA_)?${name}\]`, 'g');

const TGLINKS = markers('TGLINKS');
const VISUAL_BLOCKS = ['COMPACTLIST', 'BANNER', 'COMPARISON', 'TIMELINE'].map(markers);

/**
 * `content` without its blocks of one kind and the space after each: from an opening tag to the
 * first closing one. A tag with no partner stays as written.
 */
function withoutBlocks(content: string, blockMarkers: RegExp): string {
  let kept = '';
  let from = 0;
  let opened = -1;
  for (const marker of content.matchAll(blockMarkers)) {
    if (!marker[0].startsWith('[/')) {
      if (opened < 0) opened = marker.index;
    } else if (opened >= 0) {
      kept += content.slice(from, opened);
      const space = /[^\S\u2029]*/y;
      space.lastIndex = marker.index + marker[0].length;
      space.exec(content);
      from = space.lastIndex;
      opened = -1;
    }
  }
  return kept + content.slice(from);
}

/** Without the tags only Telegram acts on. */
const withoutTelegramTags = (content: string) =>
  withoutBlocks(content.replace(REACT, '').replace(TGIMAGE, ''), TGLINKS).replace(TGDOC, '');

/** Without the visual components only the app draws. */
const withoutAppComponents = (content: string) =>
  VISUAL_BLOCKS.reduce(withoutBlocks, content).replace(IMAGE, '').replace(CREDIBILITY, '');

const withoutTitle = (content: string) => content.replace(TITLE_STRIP_RE, '').trim();

/**
 * Process a message for the Web/Mobile App
 * - Removes Telegram-specific tags ([REACT], [TGIMAGE], [TGLINKS], [TGDOC])
 * - Preserves app-specific components ([COMPACTLIST], [BANNER], [COMPARISON], etc.)
 */
function processForApp(content: string): ProcessedMessage {
  const cleanedText = withoutTelegramTags(content).replace(TITLE_STRIP_RE, '');
  // A trailing paragraph separator delivers a bubble before the next token arrives.
  const boundary = cleanedText.lastIndexOf('\u2029');
  const text =
    boundary < 0
      ? cleanedText.trim()
      : cleanedText.slice(0, boundary + 1).trimStart() + cleanedText.slice(boundary + 1).trimEnd();

  // App-specific components like [COMPACTLIST], [BANNER], etc. are kept
  // They will be rendered by the Markdown component
  return {
    text,
    components: [], // Could extract components here if needed
  };
}

/**
 * Process a message for Telegram
 * - Removes app-specific components ([COMPACTLIST], [BANNER], etc.)
 * - Preserves Telegram-specific tags for bot processing
 */
function processForTelegram(content: string): ProcessedMessage {
  // Telegram tags like [REACT], [TGIMAGE], etc. are kept
  // They will be processed by the Telegram bot
  return {
    text: withoutTitle(withoutAppComponents(content)),
  };
}

/**
 * Main message processor - Routes to platform-specific processor
 */
export function processMessage(content: string, platform: Platform): ProcessedMessage {
  switch (platform) {
    case 'app':
      return processForApp(content);
    case 'telegram':
      return processForTelegram(content);
    default:
      // Fallback: remove all special tags
      return { text: withoutTitle(withoutAppComponents(withoutTelegramTags(content))) };
  }
}
