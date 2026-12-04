import { statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { APP_ROOT } from '@/shared/testing/app-root';

const require = createRequire(join(APP_ROOT, 'package.json'));
const { resolve } = require('metro-resolver');
const { resolver } = require(join(APP_ROOT, 'metro.config.js'));

// Use the same extension ordering as a release. Importing the native adapter directly in a
// component test otherwise bypasses the resolution step that chose the empty web fallback.
it.each([
  ['android', 'native-navigation.native.tsx'],
  ['ios', 'native-navigation.native.tsx'],
  ['web', 'native-navigation.tsx'],
])('bundles the navigation entry for %s', (platform, filename) => {
  const base = join(APP_ROOT, 'src/shell');
  const entry = resolve(
    {
      originModulePath: join(APP_ROOT, 'app/(app)/_layout.tsx'),
      sourceExts: resolver.sourceExts,
      assetExts: new Set(resolver.assetExts),
      preferNativePlatform: platform !== 'web',
      getPackageForModule: () => null,
      fileSystemLookup: (path: string) =>
        statSync(path, { throwIfNoEntry: false })?.isFile()
          ? { exists: true, type: 'f', realPath: path }
          : { exists: false },
    },
    join(base, 'native-navigation'),
    platform,
  );
  expect(entry).toEqual({ type: 'sourceFile', filePath: join(base, filename) });
});
