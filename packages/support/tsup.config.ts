import { defineConfig } from 'tsup';

/**
 * Two builds:
 *  - the ES modules a bundler imports (`index`, `react`, `embed`), with the chat panel split into
 *    its own chunk, loaded on first open; `react` stays external;
 *  - the standalone `dist/embed.global.js`: one IIFE with no dependency, for a `<script>` tag.
 *
 * `clean` is off: `build` empties `dist` first, and two configs cleaning it would race.
 */
export default defineConfig([
  {
    entry: { index: 'src/index.ts', react: 'src/react.tsx', embed: 'src/embed.ts' },
    format: ['esm'],
    target: 'es2022',
    platform: 'browser',
    dts: true,
    sourcemap: true,
    splitting: true,
    treeshake: true,
    external: ['react'],
  },
  {
    entry: { embed: 'src/embed-global.ts' },
    format: ['iife'],
    target: 'es2020',
    platform: 'browser',
    minify: true,
    sourcemap: false,
    treeshake: true,
    dts: false,
    noExternal: [/.*/],
  },
]);
