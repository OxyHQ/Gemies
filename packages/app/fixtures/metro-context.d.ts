import type { RequireContext } from 'expo-router/build/types';

/** Metro transforms literal require.context calls when it collects the fixture routes. */
export interface MetroContextRequire {
  context(
    directory: string,
    recursive: boolean,
    filter: RegExp,
    mode: 'sync' | 'lazy',
  ): RequireContext;
}
