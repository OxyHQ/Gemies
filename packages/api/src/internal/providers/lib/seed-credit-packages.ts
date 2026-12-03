/**
 * Seed `credit_packages` with the default credit packs: euro cents, tax included.
 * Insert-only, so re-running never overwrites an edited row.
 *
 * What a purchase charges is not read from here: the packs on sale are Oxy's
 * billing catalogue (`lib/credit-packs/`), which carries these ids and prices.
 */

import { isUniqueViolation } from '@oxy.so/db';
import { getDb } from '../../../db/index.js';
import { seedCreditPackage } from '../../../db/billing/creditPackageRepository.js';
import { log } from '../../../lib/logger.js';

interface CreditPackageSeed {
  packageId: string;
  name: string;
  credits: number;
  price: number;
  currency: string;
  sortOrder: number;
}

const SEED_PACKAGES: CreditPackageSeed[] = [
  {
    packageId: 'credits_1000',
    name: '1,000 Credits',
    credits: 1000,
    price: 499,
    currency: 'eur',
    sortOrder: 0,
  },
  {
    packageId: 'credits_5000',
    name: '5,000 Credits',
    credits: 5000,
    price: 1999,
    currency: 'eur',
    sortOrder: 1,
  },
  {
    packageId: 'credits_10000',
    name: '10,000 Credits',
    credits: 10000,
    price: 3499,
    currency: 'eur',
    sortOrder: 2,
  },
  {
    packageId: 'credits_50000',
    name: '50,000 Credits',
    credits: 50000,
    price: 14999,
    currency: 'eur',
    sortOrder: 3,
  },
];

export async function seedCreditPackages(): Promise<{ seeded: number; skipped: number }> {
  const db = getDb();

  let seeded = 0;
  let skipped = 0;

  for (const pkgData of SEED_PACKAGES) {
    try {
      // `$setOnInsert`-only: an existing package is never overwritten, so an
      // admin's price edit survives every re-run.
      const result = await seedCreditPackage(db, {
        packageId: pkgData.packageId,
        name: pkgData.name,
        credits: pkgData.credits,
        price: pkgData.price,
        currency: pkgData.currency,
        sortOrder: pkgData.sortOrder,
        isActive: true,
      });

      if (result.inserted) {
        seeded++;
        log.seed.info({ packageId: pkgData.packageId }, 'Created CreditPackage');
      } else {
        skipped++;
      }
    } catch (error: unknown) {
      if (isUniqueViolation(error)) {
        skipped++;
      } else {
        log.seed.error(
          { err: error, packageId: pkgData.packageId },
          'Error seeding credit package',
        );
      }
    }
  }

  log.seed.info({ seeded, skipped }, 'CreditPackage seeding complete');
  return { seeded, skipped };
}
