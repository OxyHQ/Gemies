import type { Translate } from '../../lib/copy';
import { visitDateBreaks } from './date-breaks.generated';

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

/**
 * The separators a message list needs, in order.
 *
 * One per change of local day. Bubble threads also date their first timestamped
 * message and each new stretch of activity after a pause of at least one hour.
 */
export function threadDateReader(now: Date, locale: string, showTime = false, timeZone?: string) {
  const today = localDayKey(now);
  const previousDate = new Date(now);
  previousDate.setDate(previousDate.getDate() - 1);
  const yesterday = localDayKey(previousDate);
  let clock: Intl.DateTimeFormat | undefined;
  const dateFormats = new Map<boolean, Intl.DateTimeFormat>();
  function labelFor(date: Date): DaySeparatorLabel {
    const day = localDayKey(date);
    if (day === today) return { kind: 'today' };
    if (day === yesterday) return { kind: 'yesterday' };
    const includeYear = date.getFullYear() !== now.getFullYear();
    let format = dateFormats.get(includeYear);
    if (!format) {
      format = new Intl.DateTimeFormat(locale, {
        timeZone,
        weekday: 'short',
        day: 'numeric',
        month: 'short',
        ...(includeYear ? { year: 'numeric' } : {}),
      });
      dateFormats.set(includeYear, format);
    }
    return { kind: 'date', text: format.format(date) };
  }
  return (
    messages: readonly DatedMessage[],
    after: Date | undefined,
    visit: (separator: DaySeparator) => void,
  ) =>
    visitDateBreaks(messages, showTime, after, (messageId, date) => {
      if (showTime) clock ??= new Intl.DateTimeFormat(locale, { timeStyle: 'short', timeZone });
      visit({ messageId, label: labelFor(date), ...(clock ? { time: clock.format(date) } : {}) });
    });
}

export function daySeparators(
  messages: readonly DatedMessage[],
  now: Date,
  locale: string,
  showTime = false,
): DaySeparator[] {
  const separators: DaySeparator[] = [];
  threadDateReader(now, locale, showTime)(messages, undefined, (item) => separators.push(item));
  return separators;
}

export function indexDatePage(
  messages: readonly DatedMessage[],
  read: ReturnType<typeof threadDateReader>,
  t: Translate,
  previous?: Date,
) {
  const labels = new Map<string, string>();
  const lastDate = read(messages, previous, ({ messageId, label, time }) => {
    const date = label.kind === 'date' ? label.text : t(`chat.${label.kind}`);
    labels.set(messageId, time === undefined ? date : t('chat.dateAndTime', { date, time }));
  });
  return { labels, lastDate };
}

/** The localized labels, indexed by the first dated message of each visible block. */
export function threadDateLabels(
  messages: readonly DatedMessage[],
  now: Date,
  locale: string,
  t: Translate,
  showTime = false,
): ReadonlyMap<string, string> {
  return indexDatePage(messages, threadDateReader(now, locale, showTime), t).labels;
}
