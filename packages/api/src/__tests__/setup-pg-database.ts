/**
 * Each `*.pgdb.test.ts` file runs on a database of its own, copied from the suite's migrated
 * template (`vitest.pg.globalSetup.ts`), and published as `DATABASE_URL` before the file imports
 * anything. Files run in parallel, and a row one of them changes for its own case (a country
 * switched off, a price, a sweep over every hold) must never reach another.
 */

import { afterAll, inject } from 'vitest';
import { cloneTestDatabase } from '../db/testDatabase';

const database = await cloneTestDatabase(inject('templateDatabaseUrl'));
process.env.DATABASE_URL = database.databaseUrl;

afterAll(() => database.drop());

declare module 'vitest' {
  interface ProvidedContext {
    /** The migrated template's URL, from `vitest.pg.globalSetup.ts`. Never connected to. */
    templateDatabaseUrl: string;
  }
}
