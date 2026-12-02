import { createHmac } from 'node:crypto';
import { afterEach, expect, it, vi } from 'vitest';
import { slackPlugin } from '../plugins/slack.js';
import { whatsappPlugin, whatsappReplyStatuses } from '../plugins/whatsapp.js';

const delivery = { id: 'a'.repeat(22), attempt: 2 };

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it('posts Slack metadata and reconciles the same marker for the sending bot across history pages', async () => {
  vi.stubEnv('SLACK_BOT_TOKEN', 'fixture');
  const history: URL[] = [];
  const metadata = { event_type: 'gemies_channel_reply', event_payload: { reply_id: delivery.id } };
  const fetch = vi.fn<typeof globalThis.fetch>(async (url, init) => {
    if (url === 'https://slack.com/api/chat.postMessage') {
      expect(JSON.parse(String(init?.body))).toMatchObject({
        metadata,
        channel: 'C001',
        thread_ts: '100.1',
      });
      return Response.json({ ok: true, ts: '100.2' });
    }
    if (url === 'https://slack.com/api/auth.test')
      return Response.json({ ok: true, bot_id: 'our-bot' });
    const parsed = new URL(String(url));
    history.push(parsed);
    return parsed.searchParams.has('cursor')
      ? Response.json({ ok: true, messages: [{ ts: '100.2', bot_id: 'our-bot', metadata }] })
      : Response.json({
          ok: true,
          messages: [{ ts: '100.3', bot_id: 'other-bot', metadata }],
          has_more: true,
          response_metadata: { next_cursor: 'next-page' },
        });
  });
  vi.stubGlobal('fetch', fetch);
  const ctx = { to: 'C001', text: 'reply', threadId: '100.1', delivery };
  expect(await slackPlugin.outbound.sendText(ctx)).toMatchObject({ ok: true, messageId: '100.2' });
  expect(await slackPlugin.outbound.findSentReply?.(ctx, new Date(100_000))).toBe('100.2');
  expect(history.map((url) => [url.origin, url.pathname, url.searchParams.get('cursor')])).toEqual([
    ['https://slack.com', '/api/conversations.replies', null],
    ['https://slack.com', '/api/conversations.replies', 'next-page'],
  ]);
  expect(history[0]?.searchParams.get('include_all_metadata')).toBe('true');
  expect(fetch.mock.calls.slice(1).every(([, options]) => options?.redirect === 'error')).toBe(
    true,
  );
});

it('correlates WhatsApp callbacks from the configured phone and verifies the raw signed bytes', async () => {
  vi.stubEnv('WHATSAPP_PHONE_NUMBER_ID', '123456789');
  vi.stubEnv('WHATSAPP_APP_SECRET', 'fixture-secret');
  vi.stubEnv('WHATSAPP_ACCESS_TOKEN', 'fixture-token');
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValue(Response.json({ messages: [{ id: 'wamid.2' }] }));
  vi.stubGlobal('fetch', fetch);
  expect(
    await whatsappPlugin.outbound.sendText({ to: '15551234567', text: 'reply', delivery }),
  ).toMatchObject({
    ok: true,
    messageId: 'wamid.2',
  });
  const marker = `${delivery.id}.2`;
  expect(JSON.parse(String(fetch.mock.calls[0]?.[1]?.body))).toMatchObject({
    biz_opaque_callback_data: marker,
  });
  const body = {
    entry: [
      {
        changes: [
          {
            value: {
              metadata: { phone_number_id: '123456789' },
              statuses: [{ id: 'wamid.2', status: 'delivered', biz_opaque_callback_data: marker }],
              messages: [
                { type: 'text', from: '15551234567', id: 'inbound-1', text: { body: 'hi' } },
              ],
            },
          },
          {
            value: {
              metadata: { phone_number_id: 'other-phone' },
              statuses: [{ id: 'ignored', status: 'read', biz_opaque_callback_data: marker }],
            },
          },
        ],
      },
    ],
  };
  const rawBody = Buffer.from(JSON.stringify(body, null, 2));
  const signature = `sha256=${createHmac('sha256', 'fixture-secret').update(rawBody).digest('hex')}`;
  const request = { rawBody, body, headers: { 'x-hub-signature-256': signature } };
  expect(whatsappPlugin.webhook?.verifySignature(request)).toBe(true);
  expect(whatsappPlugin.webhook?.verifySignature({ ...request, rawBody: Buffer.from('{}') })).toBe(
    false,
  );
  expect(whatsappReplyStatuses(body)).toEqual([
    { messageId: 'wamid.2', marker, status: 'delivered', errorCode: undefined },
  ]);
  expect(whatsappPlugin.webhook?.parseMessages(body)).toMatchObject([
    { messageId: 'inbound-1', text: 'hi' },
  ]);
});
