/** The TwiML a placed call runs: stream both ways to the gemie, and hang up when that ends. */

/**
 * Beside Twilio's other callbacks, not under `/v1`: that is the public product API (ADR 0004), and
 * this is a provider calling back.
 */
export const MEDIA_STREAM_PATH = '/webhooks/twilio/media';

/** The URL Twilio is told to stream to, and therefore the one it signs the handshake for. */
export const mediaStreamUrl = (publicUrl: string): string =>
  `${publicUrl.replace(/^http/, 'ws')}${MEDIA_STREAM_PATH}`;

const escapeXml = (value: string): string =>
  value.replace(
    /[&<>"']/g,
    (char) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[char] ?? char,
  );

export function phoneCallTwiml(input: {
  readonly streamUrl: string;
  readonly callId: string;
  readonly token: string;
}): string {
  return [
    '<Response>',
    `<Connect><Stream url="${escapeXml(input.streamUrl)}">`,
    `<Parameter name="callId" value="${escapeXml(input.callId)}"/>`,
    `<Parameter name="token" value="${escapeXml(input.token)}"/>`,
    '</Stream></Connect>',
    '<Hangup/>',
    '</Response>',
  ].join('');
}
