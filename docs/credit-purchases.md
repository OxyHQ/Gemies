# Buying credits

People buy one-time credit packs on the web. **Oxy is the seller**: each order is
a one-time, tax-inclusive EUR Checkout on Oxy's own Peable merchant (merchant of
record Oxy Platforms, Inc.; no connected account, no application fee). Gemies
holds no payment credential. The oxy side is
[credit-packs](https://github.com/OxyHQ/oxy/blob/main/docs/products/credit-packs.md).

## Packs

The packs on sale, their prices and both switches are the `gemies` entry of Oxy's
billing catalogue (`/oxy/oxy-api/BILLING_PRODUCT_CATALOGUE`, managed in
oxy-infra), not this repo's `credit_packages` table.

| Pack | Credits | Price, VAT included | Per 1,000 |
| --- | --- | --- | --- |
| `credits_1000` | 1,000 | €4.99 | €4.99 |
| `credits_5000` | 5,000 | €19.99 | €4.00 |
| `credits_10000` | 10,000 | €34.99 | €3.50 |
| `credits_50000` | 50,000 | €149.99 | €3.00 |
| `custom` | 100 to 100,000 | €4.99 per 1,000, rounded up to the cent | €4.99 |

One credit is USD 0.001 of metered model cost (`CREDITS_CONFIG.USD_PER_CREDIT`),
so 1,000 credits cover USD 1 of model usage. The pack levels are the ones Gemies
and the Oxy API already used, restated in euros with tax included; Oxy One
subscribers get a cheaper rate per credit with their monthly allowance.

Tax code `txcd_10105001` (AI as a service, personal use), `tax_behavior:
inclusive`, automatic tax, billing address collected at checkout. Purchased
credits go to `user_credits.credits_paid`: they do not expire, cannot be
transferred and have no cash value. A turn spends the free allowance first.

## Flow

1. `GET /billing/credit-packs` answers the catalogue and the person's latest orders.
2. The app shows the price with VAT, asks for the billing country and the consent
   to immediate access (unchecked; Pay stays disabled), and names the seller and
   the terms.
3. `POST /billing/credit-packs/checkout` refuses without consent, stores the order
   with the consent wording's version and time (`credit_pack_orders`), and asks
   Oxy for the hosted checkout.
4. Oxy settles the order from Peable's signed events. Gemies reads it when the
   person returns to Settings and, failing that, from a sweep every minute, and
   adds the credits once (`pending → fulfilled`, transaction dedup
   `credit_pack:<orderId>`). The balance changes through the `credits` realtime
   event; gating reads the same balance.

Credits are sold on the web only. The iOS and Android builds show that buying is
not available in the app and open no payment page.

## Switches

Both live in the `gemies` entry of the billing catalogue. Both are **on** since
2026-12-03.

| Flag | When `false` |
| --- | --- |
| `creditPacks[gemies].purchasesEnabled` | No order is created for anyone; packs still list, `purchasesAvailable: false`. |
| `creditPacks[gemies].euConsumerChargesEnabled` | An EU billing country is refused (`country_unavailable`); a payment billed in the EU anyway is refunded and grants nothing. |

To change one:

1. In oxy-infra, edit the `gemies` entry in
   `terraform-uswest2/config/mention-plus-catalogue.json` and the matching test in
   `tests/test_purchases_live_iac.py`.
2. Merge, then run *Terraform (us-west-2)* with `action=plan` and
   `target=aws_ssm_parameter.mention_plus_catalogue`, read the plan, and `apply`.
3. Reload oxy-api so it reads the new file: `aws ecs update-service --region
   us-west-2 --cluster oxy-cluster --service oxy-api --force-new-deployment`.
4. Check `GET https://api.gemies.ai/billing/credit-packs`.

Oxy's Peable merchant held no tax registration when sales opened, so Peable
records no VAT amount on these orders until the registration is declared there.

## Consent wording

`CREDIT_CONSENT_VERSION` (`packages/app/src/features/billing/model/credit-packs.ts`)
names the wording in `creditPacks.consent` (en, es) and must equal the catalogue's
`termsVersion`; the app offers nothing while they differ. Change the wording, the
constant and the catalogue together. The terms and privacy links are constants in
the same file.

## Not covered

There is no in-app withdrawal or refund. A withdrawal or refund is handled by Oxy
support: refund in Peable, then remove the credits by hand.
