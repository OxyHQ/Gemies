/**
 * The telephone provider the phone channel runs on: Twilio, over its REST API.
 *
 * Its two credentials are the only environment this feature adds. Without them, or without the
 * API's public origin (the provider's callbacks need it), there is no provider and the channel
 * answers `not_configured`.
 *
 * Nothing here logs or returns a credential.
 */

import { createHmac, timingSafeEqual } from 'node:crypto';

const API = 'https://api.twilio.com/2010-04-01';
const PRICING = 'https://pricing.twilio.com/v2';
const TIMEOUT_MS = 10_000;

/** Twilio's error code for a number already verified on the account. */
const ALREADY_VERIFIED = 21450;

export class PhoneProviderError extends Error {
  constructor(
    readonly status: number | null,
    readonly providerCode: number | null,
  ) {
    super(`The telephone provider refused the request (${status ?? 'no answer'})`);
    this.name = 'PhoneProviderError';
  }

  get alreadyVerified(): boolean {
    return this.providerCode === ALREADY_VERIFIED;
  }
}

export interface ProviderCallerId {
  readonly sid: string;
  readonly phoneNumber: string;
  /** The `label` its verification was started with. */
  readonly label: string;
}

export interface ProviderCall {
  /** `queued`, `initiated`, `ringing`, `in-progress`, `completed`, `busy`, `failed`, `no-answer`, `canceled`. */
  readonly status: string;
  readonly durationSeconds: number;
}

export interface PhoneProvider {
  /** The API's public origin, where the provider calls back. */
  readonly publicUrl: string;
  /** Ring `phoneNumber`; the person on it enters the code answered here. */
  startVerification(input: {
    phoneNumber: string;
    label: string;
    statusCallback: string;
  }): Promise<{ validationCode: string }>;
  findCallerId(phoneNumber: string): Promise<ProviderCallerId | null>;
  getCallerId(sid: string): Promise<ProviderCallerId | null>;
  deleteCallerId(sid: string): Promise<void>;
  /** The price of one minute of this call in USD, or `null` when the provider states none. */
  usdPerMinute(to: string, from: string): Promise<number | null>;
  createCall(input: {
    to: string;
    from: string;
    twiml: string;
    statusCallback: string;
    ringSeconds: number;
    maxSeconds: number;
  }): Promise<{ sid: string }>;
  hangUp(sid: string): Promise<void>;
  getCall(sid: string): Promise<ProviderCall | null>;
  /** Whether a webhook was signed by the provider for exactly this URL and these fields. */
  verifySignature(url: string, params: Record<string, unknown>, signature: string): boolean;
  /** The secret a call's media stream presents; only this deployment can derive it. */
  mediaToken(callId: string): string;
  readonly accountSid: string;
}

export function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

/**
 * Twilio's request signature: HMAC-SHA1, under the auth token, of the URL followed by every POST
 * field's name and value, ordered by name.
 */
export function twilioSignature(
  authToken: string,
  url: string,
  params: Record<string, unknown>,
): string {
  const body = Object.keys(params)
    .sort()
    .map((key) => {
      const value = params[key];
      return Array.isArray(value)
        ? [...value]
            .map(String)
            .sort()
            .map((entry) => `${key}${entry}`)
            .join('')
        : `${key}${String(value)}`;
    })
    .join('');
  return createHmac('sha1', authToken)
    .update(url + body)
    .digest('base64');
}

export function createTwilioProvider(
  credentials: { accountSid: string; authToken: string; publicUrl: string },
  httpFetch: typeof fetch = fetch,
): PhoneProvider {
  const { accountSid, authToken, publicUrl } = credentials;
  const account = `${API}/Accounts/${encodeURIComponent(accountSid)}`;
  const authorization = `Basic ${Buffer.from(`${accountSid}:${authToken}`).toString('base64')}`;

  /** `null` for a 404; every other refusal is a {@link PhoneProviderError}. */
  async function request(
    method: 'GET' | 'POST' | 'DELETE',
    url: string,
    form?: Record<string, string | readonly string[]>,
  ): Promise<Record<string, unknown> | null> {
    const body = form ? new URLSearchParams() : undefined;
    for (const [key, value] of Object.entries(form ?? {}))
      for (const entry of Array.isArray(value) ? value : [value as string])
        body!.append(key, entry);
    let response: Response;
    try {
      response = await httpFetch(url, {
        method,
        headers: {
          Authorization: authorization,
          ...(body ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
        },
        ...(body ? { body: body.toString() } : {}),
        redirect: 'error',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      throw new PhoneProviderError(null, null);
    }
    if (response.status === 404) return null;
    if (response.status === 204) return {};
    const payload = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    if (!response.ok)
      throw new PhoneProviderError(
        response.status,
        typeof payload.code === 'number' ? payload.code : null,
      );
    return payload;
  }

  const callerId = (value: unknown): ProviderCallerId | null => {
    const row = value as
      | { sid?: unknown; phone_number?: unknown; friendly_name?: unknown }
      | null
      | undefined;
    return typeof row?.sid === 'string' && typeof row.phone_number === 'string'
      ? {
          sid: row.sid,
          phoneNumber: row.phone_number,
          label: typeof row.friendly_name === 'string' ? row.friendly_name : '',
        }
      : null;
  };

  const unanswered = (): never => {
    throw new PhoneProviderError(null, null);
  };

  return {
    publicUrl,
    accountSid,
    async startVerification({ phoneNumber, label, statusCallback }) {
      const answer = await request('POST', `${account}/OutgoingCallerIds.json`, {
        PhoneNumber: phoneNumber,
        FriendlyName: label,
        StatusCallback: statusCallback,
      });
      const code = answer?.validation_code;
      if (typeof code !== 'string' && typeof code !== 'number') return unanswered();
      return { validationCode: String(code) };
    },
    async findCallerId(phoneNumber) {
      const answer = await request(
        'GET',
        `${account}/OutgoingCallerIds.json?PhoneNumber=${encodeURIComponent(phoneNumber)}`,
      );
      const rows = Array.isArray(answer?.outgoing_caller_ids) ? answer.outgoing_caller_ids : [];
      return rows.map(callerId).find((row) => row?.phoneNumber === phoneNumber) ?? null;
    },
    async getCallerId(sid) {
      return callerId(
        await request('GET', `${account}/OutgoingCallerIds/${encodeURIComponent(sid)}.json`),
      );
    },
    async deleteCallerId(sid) {
      await request('DELETE', `${account}/OutgoingCallerIds/${encodeURIComponent(sid)}.json`);
    },
    async usdPerMinute(to, from) {
      const answer = await request(
        'GET',
        `${PRICING}/Voice/Numbers/${encodeURIComponent(to)}?OriginationNumber=${encodeURIComponent(from)}`,
      );
      if (!answer || answer.price_unit !== 'USD') return null;
      const prices = (Array.isArray(answer.outbound_call_prices) ? answer.outbound_call_prices : [])
        .map((entry) => Number((entry as { current_price?: unknown }).current_price))
        .filter((price) => Number.isFinite(price) && price > 0);
      // Several rates apply to a destination: the dearest, so a call is never under-held.
      return prices.length === 0 ? null : Math.max(...prices);
    },
    async createCall({ to, from, twiml, statusCallback, ringSeconds, maxSeconds }) {
      const answer = await request('POST', `${account}/Calls.json`, {
        To: to,
        From: from,
        Twiml: twiml,
        StatusCallback: statusCallback,
        StatusCallbackMethod: 'POST',
        StatusCallbackEvent: ['initiated', 'ringing', 'answered', 'completed'],
        Timeout: String(ringSeconds),
        TimeLimit: String(maxSeconds),
      });
      if (typeof answer?.sid !== 'string') return unanswered();
      return { sid: answer.sid };
    },
    async hangUp(sid) {
      await request('POST', `${account}/Calls/${encodeURIComponent(sid)}.json`, {
        Status: 'completed',
      });
    },
    async getCall(sid) {
      const answer = await request('GET', `${account}/Calls/${encodeURIComponent(sid)}.json`);
      if (typeof answer?.status !== 'string') return null;
      const duration = Number(answer.duration);
      return {
        status: answer.status,
        durationSeconds: Number.isFinite(duration) && duration > 0 ? duration : 0,
      };
    },
    verifySignature(url, params, signature) {
      return safeEqual(twilioSignature(authToken, url, params), signature);
    },
    mediaToken(callId) {
      return createHmac('sha256', authToken).update(`gemie-call-media:${callId}`).digest('hex');
    },
  };
}

let override: PhoneProvider | null | undefined;

/** The provider this deployment has, or `null` when the phone channel is not configured. */
export function phoneProvider(): PhoneProvider | null {
  if (override !== undefined) return override;
  const accountSid = process.env.TWILIO_ACCOUNT_SID?.trim();
  const authToken = process.env.TWILIO_AUTH_TOKEN?.trim();
  const publicUrl = process.env.API_BASE_URL?.replace(/\/+$/, '');
  if (!accountSid || !authToken || !publicUrl) return null;
  return createTwilioProvider({ accountSid, authToken, publicUrl });
}

/** Test seam. `undefined` restores the environment's. */
export function setPhoneProviderForTests(provider: PhoneProvider | null | undefined): void {
  override = provider;
}
