/**
 * The place a stronger proof of who is on an inbound line would plug in. **Today it denies
 * everything.**
 *
 * A caller ID is spoofable, so nothing about an inbound call, the owner's verified number included,
 * authenticates anybody (`inbound.ts`, `phone-session.ts`): the gemie on an inbound line knows only
 * what is public about it and can do nothing but hang up. Should it ever be worth letting a caller
 * past that, it needs a second factor that cannot be faked from the other end of a telephone, for
 * example the owner approving "that was me" in the app where they are signed in. That would be this
 * function's job: decide, for one call, whether the line may be elevated, and say what changed.
 *
 * Nothing calls it with an expectation of `'granted'` and nothing implements it. It is a documented
 * hook, not a feature.
 */

export type InboundElevation = 'denied';

/** Whether an inbound call may be given more than a stranger's footing. Always `'denied'`. */
export async function elevateInboundSession(_callId: string): Promise<InboundElevation> {
  return 'denied';
}
