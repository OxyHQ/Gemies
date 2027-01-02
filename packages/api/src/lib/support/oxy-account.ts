/**
 * What support reads and does in Oxy for the person it is talking to, and only for them.
 *
 * Every call runs as the person (`oxy.withUser`): exactly the bearer the widget sent, verified by
 * Oxy's middleware, never Gemies's service identity and never stored. The account is the one that
 * bearer belongs to; no method takes a user id. Oxy applies its own rules on top (who pays, who may
 * cancel), so a request for someone else's subscription is refused there even if it got this far.
 *
 * The port is an interface so the tools and the approval executor are tested without a network.
 */
import { oxyAccountIdSchema } from '@oxy.so/contracts';
import type {
  ProductSubscriptionCancellationResult,
  ProductSubscriptionSummary,
} from '@oxy.so/contracts';
import type { OxyUserSource } from '@oxy.so/core/server';
import { oxy } from '../oxy.js';

export interface SupportProfile {
  accountId: string;
  username: string | null;
  displayName: string | null;
  email: string | null;
}

export interface SupportPayment {
  id: string;
  type: string;
  amount: number;
  status: string;
  description: string | null;
  at: string | null;
}

export interface SupportAccountPort {
  profile(): Promise<SupportProfile>;
  subscriptions(): Promise<ProductSubscriptionSummary[]>;
  payments(): Promise<SupportPayment[]>;
  /** A short-lived URL of the payment provider's customer portal for one subscription. */
  billingPortalUrl(sourceId: string): Promise<string>;
  /** Asks Oxy to cancel at the period's end. `actionId` is the approval's idempotency key. */
  cancelSubscription(
    sourceId: string,
    actionId: string,
  ): Promise<ProductSubscriptionCancellationResult>;
}

/** The port for the person behind `source` (a verified request), whose id is `accountId`. */
export function oxyAccountPort(source: OxyUserSource, accountId: string): SupportAccountPort {
  const subject = oxyAccountIdSchema.parse(accountId);
  return {
    async profile() {
      const user = await oxy.withUser(source, (client) => client.users.me({ cache: false }));
      if (user.id !== accountId) throw new Error('Oxy answered for a different account');
      return {
        accountId: user.id,
        username: user.username ?? null,
        displayName: user.name?.displayName ?? user.name?.full ?? null,
        email: user.email ?? null,
      };
    },
    subscriptions: () =>
      oxy.withUser(source, (client) => client.billing.productSubscriptions(subject)),
    async payments() {
      const payments = await oxy.withUser(source, (client) => client.billing.payments());
      return payments.map((payment) => ({
        id: payment.id,
        type: payment.type,
        amount: payment.amount,
        status: payment.status,
        description: payment.description ?? null,
        at: payment.completedAt ?? payment.timestamp ?? null,
      }));
    },
    async billingPortalUrl(sourceId) {
      const { url } = await oxy.withUser(source, (client) =>
        client.billing.openProductSubscriptionPortal({
          expectedSubjectAccountId: subject,
          sourceId,
        }),
      );
      return url;
    },
    cancelSubscription: (sourceId, actionId) =>
      oxy.withUser(source, (client) =>
        client.billing.cancelProductSubscriptionWithStatus(sourceId, subject, actionId),
      ),
  };
}
