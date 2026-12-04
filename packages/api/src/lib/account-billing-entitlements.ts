import { getUserEntitlements } from './plan-access.js';
import { effectiveCreditPlan, readCurrentProductAllowance } from './product-credit-read-model.js';

/** Subscription capabilities and product grants for the authenticated subject. */
export async function readAccountBillingEntitlements(userId: string, token?: string) {
  const productAllowance = await readCurrentProductAllowance(userId, token);
  const entitlements = await getUserEntitlements(
    userId,
    productAllowance?.source === 'oxy_one' ? productAllowance.planId : null,
    productAllowance?.planId ?? null,
  );
  return {
    ...entitlements,
    features: {
      ...entitlements.features,
      'power-selector': entitlements.features['power-selector'] === true,
    },
    subjectAccountId: userId,
    productAllowance,
    effectivePlanId: effectiveCreditPlan(entitlements.planId, productAllowance?.planId ?? null),
  };
}
