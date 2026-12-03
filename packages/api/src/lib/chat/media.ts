import { z } from 'zod';
import type { PollBallots } from '../../domain/chat-media.js';

const label = (limit: number) => z.string().trim().min(1).max(limit);
export const pollOptionId = z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/);
const poll = z.object({
  type: z.literal('poll'),
  question: label(300),
  options: z
    .array(z.object({ id: pollOptionId, label: label(100) }))
    .min(2)
    .max(10)
    .refine(
      (options) => new Set(options.map((option) => option.id)).size === options.length,
      'Poll option IDs must be distinct',
    )
    .refine(
      (options) =>
        new Set(options.map((option) => option.label.toLowerCase())).size === options.length,
      'Poll options must have distinct labels',
    ),
});
const contact = z
  .object({
    type: z.literal('contact'),
    name: label(120),
    phone: z.string().trim().min(3).max(40).optional(),
    email: z.string().trim().email().max(254).optional(),
  })
  .refine(
    (card) => !!(card.phone || card.email),
    'A contact needs a phone number or email address',
  );
const location = z.object({
  type: z.literal('location'),
  latitude: z.number().finite().min(-90).max(90),
  longitude: z.number().finite().min(-180).max(180),
  title: label(120).optional(),
  address: label(300).optional(),
});
const media = z.discriminatedUnion('type', [poll, contact, location]);
export type MessagePoll = z.infer<typeof poll>;
type RichMedia = z.infer<typeof media>;

export class InvalidChatMedia extends Error {}

const rich = (value: unknown): value is { type: RichMedia['type'] } =>
  typeof value === 'object' &&
  value !== null &&
  'type' in value &&
  (value.type === 'poll' || value.type === 'contact' || value.type === 'location');

/** Validate custom parts before admission and strip any client-supplied tally or voter identity. */
export function normalizeChatMedia(messages: unknown): void {
  if (!Array.isArray(messages)) return;
  for (const message of messages) {
    if (!Array.isArray(message?.content)) continue;
    let hasPoll = false;
    for (const [index, part] of message.content.entries()) {
      if (!rich(part)) continue;
      if (message.role !== 'user' && message.role !== 'assistant') {
        throw new InvalidChatMedia('Chat media belongs to a person or assistant message.');
      }
      const parsed = media.safeParse(part);
      if (!parsed.success) throw new InvalidChatMedia(`Invalid ${part.type} message.`);
      if (part.type === 'poll' && hasPoll) throw new InvalidChatMedia('Send one poll per message.');
      hasPoll ||= part.type === 'poll';
      message.content[index] = parsed.data;
    }
  }
}

export function pollOf(content: unknown): MessagePoll | undefined {
  if (!Array.isArray(content)) return undefined;
  const part = content.find((part) => part?.type === 'poll');
  return part ? poll.safeParse(part).data : undefined;
}

export function storedMedia(part: unknown): RichMedia | undefined {
  return rich(part) ? media.safeParse(part).data : undefined;
}

/** Ballots stay server-side. A poll's options carry only counts and this reader's own selection. */
export function pollForViewer(
  poll: MessagePoll,
  ballots: PollBallots | null | undefined,
  viewer: string,
) {
  const counts = new Map<string, number>();
  for (const id of Object.values(ballots ?? {})) counts.set(id, (counts.get(id) ?? 0) + 1);
  return {
    ...poll,
    options: poll.options.map((option) => ({
      ...option,
      votes: counts.get(option.id) ?? 0,
      selected: ballots?.[viewer] === option.id,
    })),
  };
}

export function modelMediaText(part: unknown): string | undefined {
  const value = storedMedia(part);
  if (!value) return undefined;
  switch (value.type) {
    case 'contact':
      return [value.name, value.phone, value.email].filter(Boolean).join(' · ');
    case 'location':
      return [value.title, value.address, `${value.latitude}, ${value.longitude}`]
        .filter(Boolean)
        .join(' · ');
    case 'poll':
      return `${value.question}\n${value.options.map((option) => `- ${option.label}`).join('\n')}`;
  }
}
