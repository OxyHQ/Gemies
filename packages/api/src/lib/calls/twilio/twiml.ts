/** The TwiML a placed call runs: stream both ways to the gemie, and hang up when that ends. */

export const MEDIA_STREAM_PATH = '/v1/calls/twilio/media';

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
