/**
 * The app, plus the fixture routes the perf and visual harnesses drive.
 *
 * Mounted by the native fixture test entry or by `index.web.tsx` when the web bundle uses
 * `EXPO_PUBLIC_ALIA_FIXTURES=1`. That condition is inlined at build time, so a
 * production export folds it to `false` and never collects this module, its
 * routes or the generated conversations — `scripts/perf/measure.mjs` greps the
 * production export to prove it on every fixtures run.
 *
 * It is the real app, not a copy: the route context is expo-router's own over
 * `app/`, with `fixtures/routes/` merged in beside it. So a fixture route sits
 * under the real `(app)` layout — the real shell, sidebar, providers and
 * stores — and only its own page is fixture code. The fixture routes live
 * outside `app/` because anything in `app/` is a route in every build.
 */
import { DemoHistoryProvider } from './demo-history';
import { fixtureContext } from './route-context';
import { ExpoRoot } from 'expo-router';
import Head from 'expo-router/head';
import type { RequireContext } from 'expo-router/build/types';

// The exact string expo-router resolves specially; see its `qualified-entry`.
const { ctx: appContext } = require('expo-router/_ctx') as { ctx: RequireContext };

const fixtureKeys = new Set(fixtureContext.keys());

const merged = ((key: string) =>
  fixtureKeys.has(key) ? fixtureContext(key) : appContext(key)) as RequireContext;
merged.keys = () => [...new Set([...appContext.keys(), ...fixtureKeys])];
merged.resolve = (key: string) =>
  fixtureKeys.has(key) ? fixtureContext.resolve(key) : appContext.resolve(key);
merged.id = `${appContext.id}+fixtures`;

type FixtureProps = Pick<Parameters<typeof ExpoRoot>[0], 'location'>;

export function FixtureApp({ location }: FixtureProps = {}) {
  return (
    <Head.Provider>
      <DemoHistoryProvider>
        <ExpoRoot context={merged} location={location} />
      </DemoHistoryProvider>
    </Head.Provider>
  );
}
