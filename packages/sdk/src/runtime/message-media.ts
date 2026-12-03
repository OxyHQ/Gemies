import type { ChatMessageMedia, ChatPoll, MessageContent } from './types';

const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const label = (v: unknown, max: number, min = 1): v is string =>
  typeof v === 'string' && v.trim().length >= min && v.trim().length <= max;

function isContactEmail(value: unknown): boolean {
  if (typeof value !== 'string' || value.length > 254 || /\s/.test(value)) return false;
  const at = value.indexOf('@');
  if (at <= 0 || at !== value.lastIndexOf('@')) return false;
  const dot = value.indexOf('.', at + 2);
  return dot !== -1 && dot < value.length - 1;
}

export function isChatMessageMedia(value: unknown): value is ChatMessageMedia {
  if (!record(value)) return false;
  switch (value.type) {
    case 'contact':
      return (
        label(value.name, 120) &&
        (value.phone !== undefined || value.email !== undefined) &&
        (value.phone === undefined || label(value.phone, 40, 3)) &&
        (value.email === undefined || isContactEmail(value.email))
      );
    case 'location':
      return (
        typeof value.latitude === 'number' &&
        Math.abs(value.latitude) <= 90 &&
        typeof value.longitude === 'number' &&
        Math.abs(value.longitude) <= 180 &&
        (value.title === undefined || label(value.title, 120)) &&
        (value.address === undefined || label(value.address, 300))
      );
    case 'poll': {
      const options: unknown = value.options;
      if (
        !label(value.question, 300) ||
        !Array.isArray(options) ||
        options.length < 2 ||
        options.length > 10
      )
        return false;
      const ids = new Set<string>();
      const labels = new Set<string>();
      return options.every((option: unknown) => {
        if (
          !record(option) ||
          typeof option.id !== 'string' ||
          !/^[\w-]{1,64}$/.test(option.id) ||
          !label(option.label, 100)
        )
          return false;
        const name = option.label.trim().toLowerCase();
        if (ids.has(option.id) || labels.has(name)) return false;
        if (
          option.votes !== undefined &&
          (typeof option.votes !== 'number' ||
            !Number.isSafeInteger(option.votes) ||
            option.votes < 0)
        )
          return false;
        if (option.selected !== undefined && typeof option.selected !== 'boolean') return false;
        ids.add(option.id);
        labels.add(name);
        return true;
      });
    }
    default:
      return false;
  }
}

export function chatMediaParts(content: MessageContent | null | undefined): ChatMessageMedia[] {
  return Array.isArray(content) ? (content.filter(isChatMessageMedia) as ChatMessageMedia[]) : [];
}

/** A poll definition sent to a model transport never includes a reader's vote or computed totals. */
export function pollDefinition(poll: ChatPoll): ChatPoll {
  return {
    type: 'poll',
    question: poll.question,
    options: poll.options.map(({ id, label }) => ({ id, label })),
  };
}

export function chatMediaText(media: ChatMessageMedia): string {
  switch (media.type) {
    case 'poll':
      return media.question;
    case 'contact':
      return [media.name, media.phone, media.email].filter(Boolean).join(' · ');
    case 'location':
      return [media.title, media.address, `${media.latitude}, ${media.longitude}`]
        .filter(Boolean)
        .join(' · ');
  }
}
