/**
 * Migrates ONE throwaway Postgres database for the whole suite run, seals it as the template every
 * test file copies its own database from (`src/__tests__/setup-pg-database.ts`), and drops it
 * afterwards.
 *
 * A real server rather than a mock, because the properties worth testing here do
 * not exist without one: a CHECK constraint, a partial unique index, an
 * `ON DELETE CASCADE`, and an `ON CONFLICT` upsert are all enforced by Postgres
 * and have no mocked counterpart. A mocked `insert` accepts any statement,
 * including one the server would reject outright — which is exactly the class of
 * bug a port introduces.
 *
 * The template's URL is provided, never published as `DATABASE_URL`: nothing may connect to it,
 * or Postgres refuses to copy it.
 */

import type { TestProject } from 'vitest/node';
import { sealAsTemplate, setUpTestDatabase, type TestDatabaseHandle } from './src/db/testDatabase';

let handle: TestDatabaseHandle | null = null;

export async function setup(project: TestProject): Promise<void> {
  handle = await setUpTestDatabase();
  await sealAsTemplate(handle);
  project.provide('templateDatabaseUrl', handle.databaseUrl);
}

export async function teardown(): Promise<void> {
  if (!handle) return;
  await handle.drop();
  handle = null;
}
