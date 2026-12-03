import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import { expect, it } from 'vitest';

const app = fileURLToPath(new URL('..', import.meta.url));
const requireFromApp = createRequire(resolve(app, 'package.json'));

it('registers the same Fabric props and direct event in Metro and native codegen', () => {
  const moduleRoot = resolve(app, 'modules/gemies-bloom-ios');
  const { jsSrcsDir } = requireFromApp(resolve(moduleRoot, 'package.json')).codegenConfig;
  const spec = resolve(moduleRoot, jsSrcsDir, 'BloomIslandViewNativeComponent.ts');
  const babel = requireFromApp('@babel/core');
  const { code } = babel.transformFileSync(spec, {
    cwd: app,
    configFile: resolve(app, 'babel.config.js'),
    caller: { name: 'metro', platform: 'ios', isDev: false },
  });

  // A Fabric-only view has no legacy view manager to supply its config to JS.
  // Mount the compiled registration with only Fabric's two registration functions.
  const registry = {
    get: (name: string, getConfig: () => unknown) => ({ name, config: getConfig() }),
  };
  const bindings = { default: undefined };
  runInNewContext(code, {
    exports: bindings,
    require: (id: string) => {
      if (id === 'react-native') return {};
      if (id.endsWith('/NativeComponentRegistry')) return registry;
      if (id.endsWith('/ViewConfigIgnore'))
        return { ConditionallyIgnoredEventHandlers: (map: unknown) => map };
      throw new Error(`Unexpected native binding import ${id}`);
    },
  });
  expect(bindings.default).toMatchObject({
    name: 'BloomIsland',
    config: {
      directEventTypes: {
        topIslandEvent: { registrationName: 'onIslandEvent' },
        topIslandContentSizeChange: { registrationName: 'onIslandContentSizeChange' },
      },
      validAttributes: {
        island: true,
        props: true,
        themeScheme: true,
        themeColors: true,
        measureContent: true,
      },
    },
  });
});
