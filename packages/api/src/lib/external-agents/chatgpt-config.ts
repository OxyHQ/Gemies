/**
 * The switch for ChatGPT on the person's computer (ADR 0047).
 *
 * Off by default, and read at the time of each question rather than once at boot, so a test (or an
 * operator's restart) never sees a stale answer. OpenAI's terms treat a hosted service that routes
 * turns through a person's own token-sharing program as a partner case: this stays off in
 * production until OpenAI has answered Gemies' partner request.
 *
 * With it off the `chatgpt` kind cannot be paired, redeemed or connected, no model is offered, the
 * Settings card is hidden and no turn is routed.
 */
export function chatgptRelayEnabled(): boolean {
  return process.env.GEMIES_CHATGPT_RELAY_ENABLED?.trim().toLowerCase() === 'true';
}
