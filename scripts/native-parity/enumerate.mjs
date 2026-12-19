// Enumerates the ORIGINAL Gemies app (Expo/React Native, packages/app + packages/sdk) and the NEW one
// (Bloom, packages/native: bloom.json, app/ and its modules) from source. Pure Node, no network, no dependencies, no absolute paths: every
// path is relative to the repository root (the folder two levels above this file).
//
// The original app is no longer on the `bloom` branch, which deleted it: `packages/app/**` is read from a
// checkout of d0aad64c1, the last `bloom` commit that holds it (the data cites that tree, which had moved
// on from main's), at `NATIVE_PARITY_ORIGINAL` or by default `.worktrees/parity-original`
// (`git worktree add --detach .worktrees/parity-original d0aad64c1`). The original's React SDK (`packages/sdk` outside
// `packages/sdk/bloom`) is read from there too: `bloom` now carries main's frozen tree in its place (ADR 0054), which is not
// the SDK the data cites. Every other path, the Bloom SDK included, is this checkout's.
//
// Used by scripts/native-parity.mjs (the generator of the parity report) and by
// scripts/native-parity-crawl.mjs (the route list the crawl visits).
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const P = {
  app: 'packages/app',
  sdk: 'packages/sdk',
  native: 'packages/native',
};

const SKIP_DIRS = new Set([
  'node_modules',
  'dist',
  '.bloom',
  '.git',
  '__tests__',
  'build',
  '.expo',
]);

/** The checkout the original app (`packages/app`) is read from. */
export const ORIGINAL = resolve(
  REPO,
  process.env.NATIVE_PARITY_ORIGINAL ?? join('.worktrees', 'parity-original'),
);
if (!existsSync(join(ORIGINAL, P.app, 'app'))) {
  throw new Error(
    `native-parity: the original app is not at ${join(ORIGINAL, P.app)}. ` +
      '`git worktree add --detach .worktrees/parity-original d0aad64c1` (the last commit that holds it), ' +
      'or set NATIVE_PARITY_ORIGINAL to such a checkout.',
  );
}

const isOriginal = (rel) =>
  rel === P.app ||
  rel.startsWith(`${P.app}/`) ||
  (rel.startsWith(`${P.sdk}/`) && rel !== `${P.sdk}/bloom` && !rel.startsWith(`${P.sdk}/bloom/`));
export const abs = (rel) => join(isOriginal(rel) ? ORIGINAL : REPO, rel);
export const read = (rel) => (existsSync(abs(rel)) ? readFileSync(abs(rel), 'utf8') : '');
export const lines = (rel) => read(rel).split('\n').length;

/** Every file under `rel`, as repository-relative POSIX paths, sorted. */
export function walk(rel, { include = () => true, skip = SKIP_DIRS } = {}) {
  const out = [];
  const go = (dir) => {
    if (!existsSync(abs(dir))) return;
    for (const name of readdirSync(abs(dir)).sort()) {
      const r = `${dir}/${name}`;
      const st = statSync(abs(r));
      if (st.isDirectory()) {
        if (!skip.has(name)) go(r);
      } else if (include(r)) out.push(r);
    }
  };
  go(rel);
  return out;
}

const isSource = (f) =>
  /\.(tsx?|bloom|js|jsx|mjs|kt|swift)$/.test(f) &&
  !/\.d\.ts$|\.test\.|\.generated\.|\.d\.bloom\.ts$/.test(f);

/** Line (1-based) of the first match of `pattern` (string or RegExp) in `rel`, or 0. */
export function lineOf(rel, pattern) {
  const src = read(rel);
  if (!src) return 0;
  const re =
    pattern instanceof RegExp
      ? pattern
      : new RegExp(pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const ls = src.split('\n');
  for (let i = 0; i < ls.length; i++) if (re.test(ls[i])) return i + 1;
  return 0;
}

// ---------------------------------------------------------------------------------------------
// ORIGINAL: routes (Expo Router, packages/app/app)
// ---------------------------------------------------------------------------------------------

export function originalRoutes() {
  const files = walk(`${P.app}/app`, { include: (f) => /\.tsx$/.test(f) });
  return files.map((file) => {
    const inner = file.slice(`${P.app}/app/`.length).replace(/\.tsx$/, '');
    const segs = inner.split('/');
    const isLayout = segs[segs.length - 1] === '_layout';
    const isNotFound = segs[segs.length - 1] === '+not-found';
    const urlSegs = segs
      .filter((s) => !/^\(.*\)$/.test(s))
      .filter((s) => s !== 'index' && s !== '_layout')
      .map((s) => (s.startsWith('[') ? `:${s.slice(1, -1)}` : s));
    let path = `/${urlSegs.join('/')}`;
    if (isNotFound) path = '*';
    const src = read(file);
    const def = lineOf(file, /export default|export \{[^}]*as default/);
    const features = [
      ...new Set([...src.matchAll(/from '@\/features\/([a-z-]+)\//g)].map((m) => m[1])),
    ];
    const sdk = /from '@gemies\/sdk/.test(src);
    const settingsLink = /<SettingsLink page="([a-z-]+)"/.exec(src);
    const groups = segs.filter((s) => /^\(.*\)$/.test(s));
    return {
      file,
      path: path === '/' || path === '' ? '/' : path,
      layout: isLayout,
      notFound: isNotFound,
      groups,
      defaultLine: def,
      loc: lines(file),
      features,
      usesSdk: sdk,
      settingsLink: settingsLink ? settingsLink[1] : null,
    };
  });
}

/** Screens the user can land on (not layouts). */
export const originalScreens = () => originalRoutes().filter((r) => !r.layout);

// ---------------------------------------------------------------------------------------------
// ORIGINAL: settings navigation (SettingsNavigation.bloom)
// ---------------------------------------------------------------------------------------------

export function originalSettingsPages() {
  const f = `${P.app}/src/features/settings/ui/SettingsNavigation.bloom`;
  const src = read(f);
  const pages = [...src.matchAll(/case (\w+)(?: = "([a-z-]+)")?\s*$/gm)].map((m) => m[2] ?? m[1]);
  return { file: f, pages: [...new Set(pages)].filter((p) => p !== 'general' || true) };
}

// ---------------------------------------------------------------------------------------------
// ORIGINAL: feature modules, SDK surface
// ---------------------------------------------------------------------------------------------

export function originalFeatures() {
  const base = `${P.app}/src/features`;
  return readdirSync(abs(base))
    .filter((n) => statSync(abs(`${base}/${n}`)).isDirectory())
    .sort()
    .map((name) => {
      const files = walk(`${base}/${name}`, { include: isSource });
      const ui = files.filter((f) => /\/ui\//.test(f));
      const runtime = files.filter((f) => /\/(runtime|model)\//.test(f));
      return {
        name,
        files: files.length,
        loc: files.reduce((a, f) => a + lines(f), 0),
        ui: ui.length,
        runtime: runtime.length,
        bloom: files.filter((f) => f.endsWith('.bloom')).length,
      };
    });
}

export function sdkSurface() {
  const base = `${P.sdk}/src`;
  const group = (dir) => {
    const files = walk(`${base}/${dir}`, { include: isSource });
    return { dir, files: files.length, loc: files.reduce((a, f) => a + lines(f), 0) };
  };
  const bloom = walk(`${P.sdk}/bloom/components`, { include: (f) => f.endsWith('.bloom') });
  const bloomModules = [...new Set(bloom.map((f) => f.split('/')[4]))];
  return {
    groups: ['components', 'hooks', 'lib', 'runtime', 'realtime'].map(group),
    components: walk(`${base}/components`, {
      include: (f) => /\.tsx$/.test(f) && !/\.(web|ios|android|native)\.tsx$/.test(f),
    }).map((f) => f.slice(`${base}/components/`.length)),
    hooks: walk(`${base}/hooks`, { include: isSource }).map((f) =>
      f.slice(`${base}/hooks/`.length),
    ),
    bloomModules,
    bloomLoc: bloom.reduce((a, f) => a + lines(f), 0),
    totalFiles: walk(base, { include: isSource }).length,
  };
}

// ---------------------------------------------------------------------------------------------
// ORIGINAL: native / expo / react-native modules and where they are used
// ---------------------------------------------------------------------------------------------

export function packageDeps(pkgRel) {
  try {
    const j = JSON.parse(read(pkgRel));
    return { ...j.dependencies, ...j.devDependencies };
  } catch {
    return {};
  }
}

const NATIVE_RE =
  /^(expo($|-)|react-native($|-)|@react-native|@expo\/|@shopify\/|@oxy\.so\/(expo-splash|services|core|app-preset|bloom|bloom-lens|bloom-data|contracts)|socket\.io-client|livekit|@livekit|zustand|@tanstack\/react-query|i18n-js|@pierre\/|@xterm|@clarity|axios)/;

/** Dependencies that bring native or platform code, and the source files that import them. */
export function nativeModuleUsage() {
  const deps = { ...packageDeps(`${P.app}/package.json`), ...packageDeps(`${P.sdk}/package.json`) };
  const names = Object.keys(deps)
    .filter((n) => NATIVE_RE.test(n))
    .sort();
  const roots = [
    `${P.app}/app`,
    `${P.app}/src`,
    `${P.app}/modules`,
    `${P.app}/index.tsx`,
    `${P.app}/index.web.tsx`,
    `${P.sdk}/src`,
  ];
  const files = [];
  for (const r of roots) {
    if (/\.tsx?$/.test(r)) files.push(r);
    else
      files.push(
        ...walk(r, { include: (f) => /\.(tsx?|js|mjs)$/.test(f) && !/\.d\.ts$|\.test\./.test(f) }),
      );
  }
  const text = new Map(files.map((f) => [f, read(f)]));
  return names.map((name) => {
    const re = new RegExp(`['"]${name.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}(?:/[^'"]*)?['"]`);
    const users = files.filter((f) => re.test(text.get(f)));
    return {
      name,
      version: deps[name],
      files: users.length,
      examples: users.slice(0, 3),
      app: users.filter((f) => f.startsWith(P.app)).length,
      sdk: users.filter((f) => f.startsWith(P.sdk)).length,
    };
  });
}

/** Config plugins, permissions and custom native modules of the Expo app. */
export function expoConfig() {
  let j = {};
  try {
    j = JSON.parse(read(`${P.app}/app.json`)).expo ?? {};
  } catch {}
  const plugins = (j.plugins ?? []).map((p) => (Array.isArray(p) ? p[0] : p));
  const modulesDir = `${P.app}/modules`;
  const modules = existsSync(abs(modulesDir))
    ? readdirSync(abs(modulesDir)).filter((n) => statSync(abs(`${modulesDir}/${n}`)).isDirectory())
    : [];
  const customNative = modules.map((m) => {
    const files = walk(`${modulesDir}/${m}`, {
      include: (f) => /\.(kt|swift|java|m|mm|h)$/.test(f),
    });
    return { name: m, native: files.length, loc: files.reduce((a, f) => a + lines(f), 0) };
  });
  return {
    plugins,
    androidPermissions: j.android?.permissions ?? [],
    blockedPermissions: j.android?.blockedPermissions ?? [],
    iosBackgroundModes: j.ios?.infoPlist?.UIBackgroundModes ?? [],
    scheme: j.scheme,
    predictiveBack: !!j.android?.predictiveBackGestureEnabled,
    customNative,
  };
}

// ---------------------------------------------------------------------------------------------
// ORIGINAL: i18n, web files
// ---------------------------------------------------------------------------------------------

const flat = (o, p = '') =>
  Object.entries(o).flatMap(([k, v]) =>
    v && typeof v === 'object' ? flat(v, `${p}${k}.`) : [`${p}${k}`],
  );

export function catalogs() {
  const origDir = `${P.app}/src/shared/i18n/locales`;
  const out = { original: {}, native: {} };
  for (const [where, dir] of [
    ['original', origDir],
    ['native', `${P.native}/locales`],
  ]) {
    if (!existsSync(abs(dir))) continue;
    for (const f of readdirSync(abs(dir)).filter((n) => n.endsWith('.json'))) {
      try {
        out[where][f.replace('.json', '')] = new Set(flat(JSON.parse(read(`${dir}/${f}`))));
      } catch {}
    }
  }
  return out;
}

export function webFiles() {
  const pub = walk(`${P.app}/public`, { include: () => true }).map((f) =>
    f.slice(`${P.app}/public/`.length),
  );
  const worker = read(`${P.app}/worker/index.js`);
  return {
    public: pub,
    workerLines: worker.split('\n').length,
    workerFeatures: [
      ['301 redirect www -> apex', /Response\.redirect\(`\$\{CANONICAL_ORIGIN\}/.test(worker)],
      ['canonical Link header', /canonical/.test(worker)],
      ['hashed assets cache-control', /HASHED/.test(worker)],
      ['X-Robots-Tag on private prefixes', /UNINDEXED_PREFIXES/.test(worker)],
    ]
      .filter(([, on]) => on)
      .map(([n]) => n),
  };
}

// ---------------------------------------------------------------------------------------------
// NEW (Bloom): routes, modules, settings pages implemented, size
// ---------------------------------------------------------------------------------------------

/** The app's screens: the files of `app/` (Bloom file routes, ADR 0010), each a case of the `Route` Bloom writes. */
export function nativeRoutes() {
  const root = `${P.native}/app`;
  return walk(root, { include: (f) => f.endsWith('.bloom') })
    .map((file) => file.slice(root.length + 1).replace(/\.(web|native|android|ios)?\.?bloom$/, ''))
    .filter((rel) => !/(^|\/)_layout$/.test(rel))
    .sort()
    .map((rel) => {
      const file = `${root}/${rel}.bloom`;
      const screen = /^(?:public )?struct (\w+): View/m.exec(read(file))?.[1] ?? rel;
      const name = screen.replace(/Screen$/, '');
      const route =
        rel === '+not-found'
          ? '/*path'
          : `/${rel
              .split('/')
              .filter((seg) => !/^\(.*\)$/.test(seg) && seg !== 'index')
              .map((seg) =>
                seg
                  .replace(/^\[\[(\w+)\]\]$/, ':$1')
                  .replace(/\[\.\.\.(\w+)\]/, '*$1')
                  .replace(/\[(\w+)\]/g, ':$1'),
              )
              .join('/')}`;
      const params = [...rel.matchAll(/\[+(?:\.\.\.)?(\w+)\]+/g)].map((m) => m[1]);
      return { case: name.charAt(0).toLowerCase() + name.slice(1), params, route, line: 1, file };
    });
}

/** The settings pages the native app really draws (an `if id == "x"` branch of its settings pages), versus the ones that fall to SettingsLaterPage. */
export function nativeSettingsPages() {
  const src = read(`${P.native}/components/settings-pages/SettingsPages.bloom`);
  return [...src.matchAll(/(?:name|id) == "([a-z-]+)"/g)]
    .map((m) => m[1])
    .concat(
      [...src.matchAll(/(?:name|id)\.hasPrefix\("([a-z-]+)\/"\)/g)].map((m) => `${m[1]}/:id`),
    );
}

/** The app's source roots (bloom.json, ADR 0012): each folder of these is a module. */
const NATIVE_ROOTS = ['components', 'lib', 'state'];
const isTest = (f) => f.endsWith('.test.bloom');

export function nativeModules() {
  return NATIVE_ROOTS.flatMap((root) =>
    readdirSync(abs(`${P.native}/${root}`))
      .filter((n) => statSync(abs(`${P.native}/${root}/${n}`)).isDirectory())
      .map((name) => {
        const files = walk(`${P.native}/${root}/${name}`, {
          include: (f) => f.endsWith('.bloom') && !isTest(f),
        });
        return {
          name: `${root}/${name}`,
          files: files.length,
          loc: files.reduce((a, f) => a + lines(f), 0),
        };
      }),
  ).sort((a, b) => a.name.localeCompare(b.name));
}

export function nativeStats() {
  const bloom = ['app', ...NATIVE_ROOTS].flatMap((root) =>
    walk(`${P.native}/${root}`, { include: (f) => f.endsWith('.bloom') }),
  );
  const all = bloom.filter((f) => !isTest(f));
  const tests = bloom.filter(isTest);
  const testCount = tests.reduce(
    (a, f) => a + (read(f).match(/^\s*(?:@Test|test\()/gm) ?? []).length,
    0,
  );
  const hand = walk(P.native, { include: (f) => /\.(kt|java|swift|js|ts|tsx)$/.test(f) });
  return {
    bloomFiles: all.length,
    bloomLoc: all.reduce((a, f) => a + lines(f), 0),
    testFiles: tests.length,
    testCount,
    handWrittenNativeOrJs: hand.length,
    packageMeta: read(`${P.native}/bloom.json`),
  };
}

/** True when `pattern` matches any file under `rel` (a file or a directory). */
export function evidence(rel, pattern) {
  if (!existsSync(abs(rel))) return false;
  const files = statSync(abs(rel)).isDirectory()
    ? walk(rel, { include: (f) => /\.(bloom|json|sh|yml|kt)$/.test(f) })
    : [rel];
  if (!pattern) return files.length > 0;
  const re = pattern instanceof RegExp ? pattern : new RegExp(pattern);
  return files.some((f) => re.test(read(f)));
}

export const posix = (p) => p.split(sep).join('/');
export { relative };
