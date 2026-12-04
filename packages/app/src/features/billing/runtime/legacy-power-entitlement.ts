/** Fields served by the entitlement endpoint before it included the power selector decision. */
interface PowerEntitlementResponse {
  subjectAccountId?: string;
  features: Record<string, boolean | number>;
  entitlement?: {
    accountId: string;
    plan: { id: string; live: boolean; status: string; currentPeriodEnd: string } | null;
  };
  productAllowance?: {
    source: string;
    planId: string;
    periodStart: string;
    periodEnd: string;
  } | null;
}

export async function canSelectAliaPower(
  response: PowerEntitlementResponse,
  accountId: string,
  readPlans: () => Promise<readonly { id: string; product: string; isFree?: boolean }[]>,
  now = Date.now(),
): Promise<boolean> {
  if (!accountId || response.subjectAccountId !== accountId) return false;
  if (Object.hasOwn(response.features, 'power-selector'))
    return response.features['power-selector'] === true;

  const candidates = new Set<string>();
  const held = response.entitlement?.plan;
  if (
    response.entitlement?.accountId === accountId &&
    held?.live &&
    (held.status === 'active' || held.status === 'trialing') &&
    Date.parse(held.currentPeriodEnd) > now
  )
    candidates.add(held.id);
  const grant = response.productAllowance;
  if (
    grant &&
    (grant.source === 'oxy_one' || grant.source === 'oxy_product') &&
    Date.parse(grant.periodStart) <= now &&
    now < Date.parse(grant.periodEnd)
  )
    candidates.add(grant.planId);
  candidates.delete('free');
  if (!candidates.size) return false;
  try {
    const plans = await readPlans();
    return plans.some(
      (plan) => plan.product === 'alia' && plan.isFree === false && candidates.has(plan.id),
    );
  } catch {
    return false;
  }
}
