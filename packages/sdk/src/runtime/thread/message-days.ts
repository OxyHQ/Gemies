import type { Translate } from '../../lib/copy';

/**
 * The transcript's local date labels. Bubble threads can also mark a pause
 * during the same day. These labels do not set the boundaries of the Gemie's context.
 *
 * ## The timezone is the client's, and that is the whole difficulty
 *
 * `createdAt` arrives as an ISO instant, which names no day: 23:40 on the 4th
 * in Madrid and 22:40 on the 4th in London are the same instant, and 12:00 UTC
 * is the 1st in Niue and the 2nd in Kiritimati. A separator computed from the
 * UTC calendar is therefore wrong for most of the planet for part of every day,
 * and wrong in the way nobody reports: the line lands an hour off, or a
 * conversation that ran through local midnight shows none at all.
 *
 * So the day of an instant is read through `Date`'s LOCAL accessors, which is
 * the device's own timezone — the one the person reading the thread is in.
 *
 * ## A message with no timestamp draws no line
 *
 * Everything the server sends carries `createdAt`; a message the client has
 * only just appended may not, if it has not made the round trip. Those are
 * skipped rather than assumed to be today, because assuming would draw a line
 * that a reload then removes — and a separator that appears and disappears is
 * worse than one that arrives a moment late.
 */

/** What a separator says. `today` and `yesterday` are named so the caller can translate them. */
export type DaySeparatorLabel =
  | { readonly kind: 'today' }
  | { readonly kind: 'yesterday' }
  | { readonly kind: 'date'; readonly text: string };

export interface DaySeparator {
  /** The id of the message this separator sits directly above. */
  readonly messageId: string;
  readonly label: DaySeparatorLabel;
  readonly time?: string;
}

/** The two fields a separator is derived from. */
interface DatedMessage {
  readonly id: string;
  readonly createdAt?: string;
}

/** The local calendar day of an instant, as a key that compares equal only within one day. */
function localDayKey(date: Date): string {
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

/** The instant a value names, or `null` if it names none. */
function instant(value: string | undefined): Date | null {
  if (value === undefined) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * The separators a message list needs, in order.
 *
 * One per change of local day. Bubble threads also date their first timestamped
 * message and each new stretch of activity after a pause of at least one hour.
 */
export function daySeparators(
  messages: readonly DatedMessage[],
  now: Date,
  locale: string,
  showTime = false,
): DaySeparator[] {
  const separators: DaySeparator[] = [];
  const today = localDayKey(now);
  const previousDate = new Date(now);
  previousDate.setDate(previousDate.getDate() - 1);
  const yesterday = localDayKey(previousDate);
  let clock: Intl.DateTimeFormat | undefined;
  const dateFormats = new Map<boolean, Intl.DateTimeFormat>();
  function labelFor(date: Date, day: string): DaySeparatorLabel {
    if (day === today) return { kind: 'today' };
    if (day === yesterday) return { kind: 'yesterday' };
    const includeYear = date.getFullYear() !== now.getFullYear();
    let format = dateFormats.get(includeYear);
    if (!format) {
      format = new Intl.DateTimeFormat(locale, {
        weekday: 'short',
        day: 'numeric',
        month: 'short',
        ...(includeYear ? { year: 'numeric' } : {}),
      });
      dateFormats.set(includeYear, format);
    }
    return { kind: 'date', text: format.format(date) };
  }
  let previousDay: string | undefined;
  let previous: Date | null = null;

  for (const message of messages) {
    const date = instant(message.createdAt);
    if (date === null) continue;
    const day = localDayKey(date);

    const startsBlock =
      previous === null
        ? showTime
        : day !== previousDay || (showTime && date.getTime() - previous.getTime() >= 3_600_000);
    if (startsBlock) {
      if (showTime) clock ??= new Intl.DateTimeFormat(locale, { timeStyle: 'short' });
      separators.push({
        messageId: message.id,
        label: labelFor(date, day),
        ...(clock ? { time: clock.format(date) } : {}),
      });
    }
    previous = date;
    previousDay = day;
  }

  return separators;
}

/** The localized labels, indexed by the first dated message of each visible block. */
export function threadDateLabels(
  messages: readonly DatedMessage[],
  now: Date,
  locale: string,
  t: Translate,
  showTime = false,
): ReadonlyMap<string, string> {
  const result = new Map<string, string>();
  for (const { messageId, label, time } of daySeparators(messages, now, locale, showTime)) {
    const date = label.kind === 'date' ? label.text : t(`chat.${label.kind}`);
    result.set(messageId, time === undefined ? date : t('chat.dateAndTime', { date, time }));
  }
  return result;
}
