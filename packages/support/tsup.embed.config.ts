import { defineConfig, type Options } from 'tsup';

/**
 * The standalone `dist/embed.global.js`: one IIFE with no dependency, for a `<script>` tag.
 *
 * Its own file because two things build it: the package's `build` (beside the ES modules,
 * `tsup.config.ts`) and the API image (`packages/api/Dockerfile`), which serves it at
 * `GET /support/embed.js` and installs nothing else of this package: `build:embed`.
 */
export const embedBuild: Options = {
  entry: { embed: 'src/embed-global.ts' },
  format: ['iife'],
  target: 'es2020',
  platform: 'browser',
  minify: true,
  sourcemap: false,
  treeshake: true,
  dts: false,
  noExternal: [/.*/],
};

export default defineConfig(embedBuild);
