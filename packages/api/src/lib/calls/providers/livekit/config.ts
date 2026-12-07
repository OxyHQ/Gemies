/**
 * The LiveKit project the SIP provider runs against. Its three values are credentials of one
 * project and arrive together, as secrets (`LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`);
 * the trunks, the dispatch rule and the numbers are data (`sip_trunks`, `sip_dispatch_rules`), never
 * environment. Without the three, LiveKit is `not_configured` and calls fall through to the next
 * provider.
 */

export interface LiveKitConfig {
  /** `https://…`, for the server API. */
  readonly httpUrl: string;
  /** `wss://…`, for a participant. */
  readonly wsUrl: string;
  readonly apiKey: string;
  readonly apiSecret: string;
}

let override: LiveKitConfig | null | undefined;

export function livekitConfig(): LiveKitConfig | null {
  if (override !== undefined) return override;
  const url = process.env.LIVEKIT_URL?.trim();
  const apiKey = process.env.LIVEKIT_API_KEY?.trim();
  const apiSecret = process.env.LIVEKIT_API_SECRET?.trim();
  if (!url || !apiKey || !apiSecret) return null;
  const host = url.replace(/^(wss?|https?):\/\//, '').replace(/\/+$/, '');
  return { httpUrl: `https://${host}`, wsUrl: `wss://${host}`, apiKey, apiSecret };
}

/** Test seam. `undefined` restores the environment's. */
export function setLiveKitConfigForTests(config: LiveKitConfig | null | undefined): void {
  override = config;
}
