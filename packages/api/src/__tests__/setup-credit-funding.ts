import { productCreditSettings } from '../lib/product-credit-contract';

// Standalone fixtures run without an Oxy workload. Shared-credit tests opt in with a ledger fixture.
productCreditSettings.sharedOneCredits = false;
