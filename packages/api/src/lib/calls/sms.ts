/**
 * Sending a text message, behind an interface (docs/calls-api.md, "Trusted numbers"). Gemies has
 * **no SMS sender today and creates no account for one**: with none, everything that needs a code
 * sent to a phone answers `not_configured` and nothing becomes trusted. A sender is code that
 * implements {@link SmsSender} and is registered once, when somebody decides to pay for one.
 *
 * Messages sent here are one-time codes to a number, never a conversation: nothing relays a text to
 * or from a gemie, and nothing forwards one to a person (`no-human-bridge.test.ts`).
 */

export interface SmsSender {
  /** Send `text` to `to` (E.164). Rejects when it could not be sent. */
  send(to: string, text: string): Promise<void>;
}

let registered: SmsSender | null = null;
let override: SmsSender | null | undefined;

/** The sender this deployment has, or `null`. */
export function smsSender(): SmsSender | null {
  return override !== undefined ? override : registered;
}

/** Register the one sender. Nothing calls this today. */
export function registerSmsSender(sender: SmsSender | null): void {
  registered = sender;
}

/** Test seam. `undefined` restores what is registered. */
export function setSmsSenderForTests(sender: SmsSender | null | undefined): void {
  override = sender;
}
