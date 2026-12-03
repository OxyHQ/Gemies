/**
 * Everything this deployment knows about CrowdSource, read once.
 *
 * Alia has no central config module — env is read inline at each call site — so
 * this is deliberately the exception rather than a new convention: the webhook
 * secret decides whether CrowdSource runs at all, and a check that only exists where a value
 * happens to be read is a check that runs after the damage.
 *
 * ## There is no `CROWDSOURCE_SERVICE_KEY` and no `CROWDSOURCE_APP_ID`
 *
 * Alia is a first-party Oxy application, so `crowdSourceForOxyService()` presents
 * a recipient-bound workload token through Alia’s shared OxyServer; CrowdSource
 * resolves the tenant from that live Oxy application (Oxy ADR 0049). There is
 * nothing to issue by hand, store in a parameter or rotate.
 *
 * A variable holding a tenant could only ever disagree with the token — and a
 * tenant id the caller can choose is not isolation, it is an IDOR. The
 * envelope's copy exists so a mismatch can be DETECTED; the token is its only
 * source.
 */

export type ModerationEnforcementMode = 'observe' | 'manual' | 'automatic';

/**
 * Moderation changes nothing on its own: reports are taken and decisions recorded, and a person
 * (or a later, deliberate code change) applies them. Code, not configuration.
 */
const ENFORCEMENT_MODE: ModerationEnforcementMode = 'observe';
const OUTBOX_BATCH_SIZE = 50;
const OUTBOX_POLL_INTERVAL_MS = 5_000;

export interface CrowdSourceConfig {
  readonly enabled: boolean;
  readonly webhookSecret?: string;
  /** Both are accepted while a secret is being rotated (§10.8). */
  readonly webhookPreviousSecret?: string;
  readonly outboxBatchSize: number;
  readonly outboxPollIntervalMs: number;
  readonly enforcementMode: ModerationEnforcementMode;
}

function trimmed(value: string | undefined): string | undefined {
  const next = value?.trim();
  return next ? next : undefined;
}

/**
 * Enabled IS the webhook secret.
 *
 * A deployment that delivers reports with no webhook secret sends work that can
 * never come back: cases open, juries decide, and Alia never learns the outcome —
 * with nothing failing anywhere to say so. So the secret is the switch: set, the
 * loop runs and the webhook route is mounted; unset, neither does. (There used to be
 * a separate `CROWDSOURCE_ENABLED` that had to agree with it; the two could only ever
 * disagree.)
 *
 * The OUTBOUND half is not configuration: `crowdSourceForOxyService()` presents the
 * Oxy service token this process can already mint, and whether it can is something
 * the process IS rather than something somebody typed.
 */
function readConfig(): CrowdSourceConfig {
  const webhookSecret = trimmed(process.env.CROWDSOURCE_WEBHOOK_SECRET);
  const webhookPreviousSecret = trimmed(process.env.CROWDSOURCE_WEBHOOK_SECRET_PREVIOUS);

  return {
    enabled: webhookSecret !== undefined,
    ...(webhookSecret === undefined ? {} : { webhookSecret }),
    ...(webhookPreviousSecret === undefined ? {} : { webhookPreviousSecret }),
    outboxBatchSize: OUTBOX_BATCH_SIZE,
    outboxPollIntervalMs: OUTBOX_POLL_INTERVAL_MS,
    enforcementMode: ENFORCEMENT_MODE,
  };
}

let cached: CrowdSourceConfig | null = null;

/**
 * The configuration, read on first use.
 *
 * Lazy rather than module-level, so the environment is read on first use rather
 * than when this module is first imported. It was made lazy when `src/index.ts`
 * loaded `.env` with dotenv AFTER the import graph was evaluated; Bun now loads
 * `.env` before any module runs, but the read stays independent of import order.
 */
export function crowdSourceConfig(): CrowdSourceConfig {
  cached ??= readConfig();
  return cached;
}

/** Test hook. Production reads the environment once and keeps it. */
export function resetCrowdSourceConfig(): void {
  cached = null;
}
