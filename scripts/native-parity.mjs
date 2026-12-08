#!/usr/bin/env node
// Generates the parity matrix between the ORIGINAL Gemies app (Expo / React Native: packages/app + packages/sdk)
// and the NEW one (Bloom: packages/native) into docs/native-parity.md, between the two markers
//   <!-- parity:begin --> ... <!-- parity:end -->
// Everything outside the markers is prose and is never touched.
//
//   node scripts/native-parity.mjs            rewrite the generated section
//   node scripts/native-parity.mjs --check    exit 1 when the data is invalid or the section is stale
//   node scripts/native-parity.mjs --stdout   print the section instead of writing it
//
// Pure Node, no network, no dependencies, no absolute paths (the repository root is two folders above
// scripts/native-parity/). The enumeration is automatic (scripts/native-parity/enumerate.mjs); the verdicts are
// hand-curated, verified data in docs/native-parity-data/:
//
//   items-*.json   { "area": "chat", "title": "Chat", "items": [Item], "gaps": [Gap] }
//   modules.json   { "modules": [Module] }       what each expo-* / react-native-* dependency becomes
//   ignore.json    { "ignore": [{ "prefix": "packages/sdk/src/lib/", "reason": "..." }] }
//   crawl.json     written by scripts/native-parity-crawl.mjs (routes opened on the three deployments)
//
// Item:
//   id        unique, "<area>.<slug>"; a screen route is "route:<original path>" (e.g. "route:/settings/limits")
//   item      what the user gets (one line)
//   ref       the original's code: "path#Symbol" (resolved to path:line) | "path:123" | "path"
//   covers    more original files this item stands for (paths; they leave the "unassigned" list)
//   status    done | partial | missing | stub | na
//               done    the new app does the same thing (checked, see `verified`)
//               partial it exists but something the original does is absent (say what in `note`)
//               missing nothing in the new app
//               stub    a screen or entry exists but only opens gemies.ai, shows preview/mock data or a placeholder
//               na      not applicable to the new app (web-only, retired, replaced by the platform), `note` says why
//   size      S | M | L | XL      (L and XL carry `slices`: pieces of size S or M, one agent each)
//   blocker   "none" or a list: "bloom:<gap id>", "native:<module>", "backend", "session"
//   noSession true when the thing is reachable and meaningful signed out in the NEW app
//   native    evidence in the new app: ["packages/native/Sources/...#Symbol"]; required for done|partial|stub
//   verified  how the status was checked: "web" (opened in the new web build / beta), "crawl", "preview" (opened with the
//             preview session on), "code" (read in packages/native, not run), "device" (documented device run), "none"
//   impact    1-5, how much a person notices; the backlog wave is derived from it (4-5 = wave 1, 3 = 2, 2 = 3, 1 = 4)
//   note      short and plain
//   slices    for L/XL: ["piece ...", ...]
// Gap:  { id, title, needs (what Bloom must give), origin (original code that needs it, path#Symbol), items: [item ids], existing: "hueco N of docs/native-migration.md or ''" }
// Module: { name, kind, replacement, status, size, blocker, note }; kind: bloom-module | extern-native | language | std | drop | backend
import { existsSync, readdirSync, writeFileSync } from 'node:fs';
import {
  P,
  abs,
  catalogs,
  expoConfig,
  lineOf,
  nativeModules,
  nativeRoutes,
  nativeSettingsPages,
  nativeStats,
  nativeModuleUsage,
  originalFeatures,
  originalScreens,
  originalSettingsPages,
  read,
  sdkSurface,
  walk,
  webFiles,
} from './native-parity/enumerate.mjs';

const DOC = 'docs/native-parity.md';
const DATA = 'docs/native-parity-data';
const BEGIN = '<!-- parity:begin -->';
const END = '<!-- parity:end -->';
const STATUSES = ['done', 'partial', 'stub', 'missing', 'na'];
const SIZES = ['S', 'M', 'L', 'XL'];
const VERIFIED = ['web', 'crawl', 'preview', 'code', 'device', 'none'];
const ES = { done: 'hecho', partial: 'parcial', stub: 'stub', missing: 'falta', na: 'n/a' };

const problems = [];
const warn = [];
const bad = (m) => problems.push(m);

// ------------------------------------------------------------------ load

const json = (rel) => {
  try {
    return JSON.parse(read(rel));
  } catch (e) {
    bad(`${rel}: JSON invalid (${e.message})`);
    return null;
  }
};
const dataFiles = existsSync(abs(DATA)) ? readdirSync(abs(DATA)).sort() : [];
const areas = dataFiles
  .filter((f) => /^items-.*\.json$/.test(f))
  .map((f) => ({ file: f, ...json(`${DATA}/${f}`) }));
const modulesData = json(`${DATA}/modules.json`)?.modules ?? [];
const ignore = json(`${DATA}/ignore.json`)?.ignore ?? [];
const crawl = existsSync(abs(`${DATA}/crawl.json`)) ? json(`${DATA}/crawl.json`) : null;
const crawlHttp = existsSync(abs(`${DATA}/crawl-http.json`))
  ? json(`${DATA}/crawl-http.json`)
  : null;

/** "path#Symbol" | "path:123" | "path" -> { file, line, ok } */
function resolve(ref) {
  if (!ref) return { ok: false };
  const m = /^([^#:]+)(?:#(.+)|:(\d+))?$/.exec(ref);
  if (!m) return { ok: false };
  const [, file, sym, num] = m;
  if (!existsSync(abs(file))) return { file, ok: false };
  if (num) return { file, line: Number(num), ok: true };
  if (sym) {
    const line = lineOf(file, new RegExp(`\\b${sym.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
    return { file, line, ok: line > 0 };
  }
  return { file, line: 0, ok: true };
}
const fmt = (ref) => {
  const r = resolve(ref);
  return r.ok ? `${r.file}${r.line ? `:${r.line}` : ''}` : `${ref} (?)`;
};
const short = (p) => p.replace(/^packages\//, '');
const mdCell = (s) =>
  String(s ?? '')
    .replace(/\|/g, '\\|')
    .replace(/\n/g, ' ');
const code = (s) => (s ? `\`${s}\`` : '');
const fmtRef = (ref) => (ref ? code(short(fmt(ref))) : '');

// ------------------------------------------------------------------ items and validation

const items = [];
const seen = new Set();
for (const a of areas) {
  if (!a.area || !Array.isArray(a.items)) {
    bad(`${a.file}: needs "area" and "items"`);
    continue;
  }
  for (const it of a.items) {
    it.area = a.area;
    const where = `${a.file} ${it.id ?? '(no id)'}`;
    if (!it.id) bad(`${where}: no id`);
    else if (seen.has(it.id)) bad(`${where}: duplicate id`);
    seen.add(it.id);
    if (!STATUSES.includes(it.status))
      bad(`${where}: status "${it.status}" is not one of ${STATUSES}`);
    if (it.status !== 'na' && !SIZES.includes(it.size) && it.status !== 'done')
      bad(`${where}: size "${it.size}"`);
    if (it.verified && !VERIFIED.includes(it.verified)) bad(`${where}: verified "${it.verified}"`);
    if (!it.verified) bad(`${where}: no "verified"`);
    if (it.ref && !resolve(it.ref).ok) bad(`${where}: ref does not resolve: ${it.ref}`);
    for (const c of it.covers ?? [])
      if (!existsSync(abs(c.split('#')[0]))) bad(`${where}: covers a missing file: ${c}`);
    if (['done', 'partial', 'stub'].includes(it.status)) {
      if (!it.native?.length) bad(`${where}: status ${it.status} needs native evidence`);
      for (const n of it.native ?? [])
        if (!resolve(n).ok) bad(`${where}: native evidence does not resolve: ${n}`);
    }
    if (['L', 'XL'].includes(it.size) && !['done', 'na'].includes(it.status) && !it.slices?.length)
      bad(`${where}: size ${it.size} needs "slices" (pieces of S or M)`);
    if (!(it.impact >= 1 && it.impact <= 5)) bad(`${where}: needs impact 1-5`);
    // The wave is derived from the impact, so the backlog order is one rule and not 500 opinions: 4-5 -> 1, 3 -> 2, 2 -> 3, 1 -> 4.
    it.wave = it.impact >= 4 ? 1 : it.impact === 3 ? 2 : it.impact === 2 ? 3 : 4;
    items.push(it);
  }
}

// Every screen route of the original needs a verdict.
const routes = originalScreens();
const routeItem = new Map(
  items.filter((i) => i.id.startsWith('route:')).map((i) => [i.id.slice(6), i]),
);
for (const r of routes)
  if (!routeItem.has(r.path)) warn.push(`route without verdict: ${r.path} (${r.file})`);
for (const k of routeItem.keys())
  if (!routes.some((r) => r.path === k)) bad(`route item for a path that is not a route: ${k}`);
// Every settings page needs one.
const settingsPages = originalSettingsPages().pages;
for (const p of settingsPages)
  if (!seen.has(`settings.${p}`)) warn.push(`settings page without item: settings.${p}`);

const rawGaps = areas.flatMap((a) => (a.gaps ?? []).map((g) => ({ ...g, area: a.area })));
const gapIds = new Set(rawGaps.map((g) => g.id));
// Several areas name the same Bloom gap with their own id; `merge` ({ id, title, from: [ids] }) in any items file shows them once.
const merges = areas.flatMap((a) => a.merge ?? []);
const mergedAway = new Set(merges.flatMap((m) => m.from));
const gaps = [
  ...merges.map((m) => {
    const parts = rawGaps.filter((g) => m.from.includes(g.id));
    for (const f of m.from) if (!gapIds.has(f)) bad(`merge ${m.id}: unknown gap ${f}`);
    return {
      id: m.id,
      title: m.title,
      needs: [...new Set(parts.map((g) => g.needs))].join(' / '),
      origin: [...new Set(parts.flatMap((g) => (Array.isArray(g.origin) ? g.origin : [g.origin])))],
      items: [...new Set(parts.flatMap((g) => g.items ?? []))],
      existing: [...new Set(parts.map((g) => g.existing).filter(Boolean))].join('; '),
      also: m.from,
    };
  }),
  ...rawGaps.filter((g) => !mergedAway.has(g.id)),
];
for (const m of modulesData) {
  for (const b of String(m.blocker ?? '').match(/bloom:[\w-]+/g) ?? [])
    if (!gapIds.has(b.slice(6))) bad(`module ${m.name}: blocker names an unknown Bloom gap ${b}`);
}
for (const it of items) {
  const bl = Array.isArray(it.blocker)
    ? it.blocker
    : it.blocker && it.blocker !== 'none'
      ? [it.blocker]
      : [];
  for (const b of bl) {
    const m = /^bloom:(.+)$/.exec(b);
    if (m && !gapIds.has(m[1])) bad(`${it.id}: blocker names an unknown Bloom gap ${m[1]}`);
  }
}
for (const g of rawGaps)
  for (const id of g.items ?? []) if (!seen.has(id)) bad(`gap ${g.id}: unknown item ${id}`);

// ------------------------------------------------------------------ coverage of the original's files

const covered = new Set();
for (const it of items) {
  for (const f of [it.ref, ...(it.covers ?? [])]) if (f) covered.add(f.split(/[#:]/)[0]);
}
for (const r of routes) covered.add(r.file);
const isIgnored = (f) => ignore.some((i) => f.startsWith(i.prefix));
const isSrc = (f) =>
  /\.(tsx?|bloom)$/.test(f) && !/\.d\.ts$|\.test\.|\.generated\.|\.d\.bloom\.ts$|__tests__/.test(f);
const universe = [
  ...walk(`${P.app}/src/features`, { include: isSrc }),
  ...walk(`${P.app}/src/shell`, { include: isSrc }),
  ...walk(`${P.app}/src/shared`, { include: isSrc }),
  ...walk(`${P.sdk}/src/components`, { include: isSrc }),
  ...walk(`${P.sdk}/src/hooks`, { include: isSrc }),
  ...walk(`${P.sdk}/src/lib`, { include: isSrc }),
  ...walk(`${P.sdk}/src/runtime`, { include: isSrc }),
  ...walk(`${P.sdk}/src/realtime`, { include: isSrc }),
  ...walk(`${P.app}/app`, { include: isSrc }),
].filter((f) => !isIgnored(f));
// A platform variant (X.web.tsx, X.native.tsx...) is covered by its base file.
const base = (f) => f.replace(/\.(web|native|ios|android)\.(tsx?)$/, '.$2');
const coveredBase = new Set([...covered].map(base));
const unassigned = universe.filter((f) => !coveredBase.has(base(f)));

// ------------------------------------------------------------------ render

const out = [];
const w = (s = '') => out.push(s);
const pct = (n, d) => (d ? `${Math.round((100 * n) / d)} %` : '-');

const orig = {
  screens: routes,
  features: originalFeatures(),
  sdk: sdkSurface(),
  natives: nativeModuleUsage(),
  expo: expoConfig(),
  web: webFiles(),
};
const nat = {
  routes: nativeRoutes(),
  settings: nativeSettings(),
  modules: nativeModules(),
  stats: nativeStats(),
};
function nativeSettings() {
  return nativeSettingsPages().filter((p) => p !== 'import');
}
const cats = catalogs();

function counts(list) {
  const c = Object.fromEntries(STATUSES.map((s) => [s, 0]));
  for (const i of list) c[i.status]++;
  return c;
}

function summary() {
  w('## Resumen de una página');
  w();
  const all = counts(items);
  const total = items.length;
  w(
    `${total} ítems verificados en ${areas.filter((a) => a.items.length).length} áreas: **${all.done} hechos** (${pct(all.done, total)}), ${all.partial} parciales, ${all.stub} stubs, **${all.missing} faltan**, ${all.na} n/a. ` +
      `Sin veredicto todavía: ${warn.length} (rutas o páginas de ajustes enumeradas sin ítem). Ficheros del original sin asignar a ningún ítem: ${unassigned.length} de ${universe.length}.`,
  );
  w();
  w('| Área | Ítems | Hecho | Parcial | Stub | Falta | n/a | % hecho |');
  w('|---|---:|---:|---:|---:|---:|---:|---:|');
  for (const a of areas.filter((x) => x.items.length)) {
    const c = counts(a.items);
    w(
      `| ${mdCell(a.title ?? a.area)} | ${a.items.length} | ${c.done} | ${c.partial} | ${c.stub} | ${c.missing} | ${c.na} | ${pct(c.done, a.items.length)} |`,
    );
  }
  w(
    `| **Total** | **${total}** | **${all.done}** | **${all.partial}** | **${all.stub}** | **${all.missing}** | **${all.na}** | **${pct(all.done, total)}** |`,
  );
  w();
  if (crawl) {
    const t = crawl.targets;
    w(
      `Rastreo en navegador (${crawl.generated}; ${Object.keys(crawl.pages[Object.keys(t)[0]] ?? {}).length} URL, móvil 390 px y escritorio 1280 px, sin sesión):`,
    );
    w();
    w(`| Destino | ${['rendered', 'stub', 'not-found-state', 'blank', 'error'].join(' | ')} |`);
    w('|---|---:|---:|---:|---:|---:|');
    for (const [name, origin] of Object.entries(t)) {
      const v = {};
      for (const urlRec of Object.values(crawl.pages[name] ?? {}))
        for (const rec of Object.values(urlRec)) v[rec.verdict] = (v[rec.verdict] ?? 0) + 1;
      w(
        `| ${name} (\`${origin}\`) | ${['rendered', 'stub', 'not-found-state', 'blank', 'error'].map((k) => v[k] ?? 0).join(' | ')} |`,
      );
    }
    w();
  }
  w(
    '**Los 15 primeros** (lo que más se nota y menos cuesta: impacto alto, tamaño bajo; lo que no es `hecho` ni `n/a`):',
  );
  w();
  const rank = items
    .filter((i) => !['done', 'na'].includes(i.status))
    .sort(
      (a, b) =>
        b.impact - a.impact ||
        SIZES.indexOf(a.size) - SIZES.indexOf(b.size) ||
        a.wave - b.wave ||
        a.id.localeCompare(b.id),
    )
    .slice(0, 15);
  w('| # | Ítem | Estado | Tamaño | Ola | Bloqueo |');
  w('|---:|---|---|---|---:|---|');
  for (const [n, i] of rank.entries())
    w(
      `| ${n + 1} | ${mdCell(i.item)} (${code(i.id)}) | ${ES[i.status]} | ${i.size} | ${i.wave} | ${mdCell(blockerText(i))} |`,
    );
  w();
}

function blockerText(i) {
  if (!i.blocker || i.blocker === 'none') return 'ninguno';
  return Array.isArray(i.blocker) ? i.blocker.join(', ') : i.blocker;
}

function enumeration() {
  w('## Qué se enumeró (automático)');
  w();
  w(
    `Todo esto sale de \`scripts/native-parity/enumerate.mjs\` sobre el árbol actual; se recalcula en cada ejecución.`,
  );
  w();
  w('**Original (Expo)**');
  w();
  w(
    `- Rutas de Expo Router: ${routes.length} pantallas (+ layouts) en \`packages/app/app\`; ${routes.filter((r) => r.settingsLink || r.path.startsWith('/settings')).length} son enlaces a un modal de ajustes (\`SettingsLink\`).`,
  );
  w(
    `- Páginas de ajustes (\`SettingsNavigation.bloom\`): ${settingsPages.length}: ${settingsPages.join(', ')}.`,
  );
  w(
    `- SDK (\`packages/sdk/src\`): ${orig.sdk.totalFiles} ficheros; ${orig.sdk.groups.map((g) => `${g.dir} ${g.files} (${g.loc} líneas)`).join(', ')}. Módulos \`.bloom\` del SDK: ${orig.sdk.bloomModules.length} (${orig.sdk.bloomLoc} líneas).`,
  );
  w(
    `- Módulos nativos propios de la app RN (\`packages/app/modules\`): ${orig.expo.customNative.map((m) => `${m.name} (${m.native} ficheros nativos, ${m.loc} líneas)`).join('; ')}.`,
  );
  w(
    `- Plugins de Expo (\`app.json\`): ${orig.expo.plugins.length}; permisos de Android: ${orig.expo.androidPermissions.map((p) => p.replace('android.permission.', '')).join(', ')}; modos de fondo de iOS: ${orig.expo.iosBackgroundModes.join(', ')}.`,
  );
  w(
    `- Web: ${orig.web.public.length} ficheros en \`public/\`; el Worker (${orig.web.workerLines} líneas) hace: ${orig.web.workerFeatures.join(', ')}.`,
  );
  w();
  w('| Feature (`src/features/*`) | Ficheros | Líneas | UI | Runtime/model | `.bloom` |');
  w('|---|---:|---:|---:|---:|---:|');
  for (const f of orig.features)
    w(`| ${f.name} | ${f.files} | ${f.loc} | ${f.ui} | ${f.runtime} | ${f.bloom} |`);
  w();
  w('**Nuevo (Bloom)**');
  w();
  w(
    `- \`packages/native\`: ${nat.stats.bloomFiles} ficheros \`.bloom\`, ${nat.stats.bloomLoc} líneas; ${nat.stats.testFiles} ficheros de prueba (${nat.stats.testCount} pruebas); Kotlin/Swift/JS escrito a mano: ${nat.stats.handWrittenNativeOrJs}.`,
  );
  w(`- Rutas (los archivos de \`app/\`): ${nat.routes.map((r) => `\`${r.route}\``).join(', ')}.`);
  w(
    `- Páginas de ajustes que dibuja de verdad: ${nat.settings.join(', ')} (el resto cae a \`SettingsPageScreen\`, un aviso con «Abrir en gemies.ai»).`,
  );
  w(
    `- Catálogos de cadenas: original ${Object.entries(cats.original)
      .map(([l, s]) => `${l} ${s.size}`)
      .join(', ')}; nativo ${Object.entries(cats.native)
      .map(([l, s]) => `${l} ${s.size}`)
      .join(
        ', ',
      )} claves. Claves del nativo que no existen en el original: ${[...(cats.native.en ?? [])].filter((k) => !cats.original.en?.has(k)).length}.`,
  );
  w();
  w('| Módulo nativo (`Sources/*`) | Ficheros | Líneas |');
  w('|---|---:|---:|');
  for (const m of nat.modules) w(`| ${m.name} | ${m.files} | ${m.loc} |`);
  w();
}

// The text of the page without the sidebar the app draws on every route.
const CHROME = [
  /^Gemies Connectors Get the app Support Privacy Policy Terms of Service Settings Sign In\s*/,
  /^Connectors Gemies New\s*/,
];
function mainText(rec) {
  let t = rec?.text ?? '';
  for (const re of CHROME) t = t.replace(re, '');
  return t.length > 56 ? `${t.slice(0, 56)}…` : t;
}

function crawlSection() {
  if (!crawl) return;
  w('## Rastreo de URLs (abierto con un navegador, sin sesión)');
  w();
  w(
    `**Origen: navegador (${crawl.source ?? 'browser'}).** ${crawl.note ?? ''} Solo estas filas están verificadas en un navegador; todo lo demás de este documento está verificado por código o por HTTP (ver «Verif.»). ${crawl.generated}. Cada URL de las rutas del original se abrió en tres destinos y dos tamaños. \`rendered\` = hay contenido; \`stub\` = el aviso «abrir en gemies.ai»; \`not-found-state\` = la pantalla de «no existe»; \`blank\` = sin contenido; \`error\` = fallo de carga o «The app could not start». Móvil / escritorio. Se repite con \`node scripts/native-parity-crawl.mjs\`.`,
  );
  w();
  const names = Object.keys(crawl.targets);
  w(`| URL | ${names.join(' | ')} |`);
  w(`|---|${names.map(() => '---').join('|')}|`);
  const urls = Object.keys(crawl.pages[names[0]] ?? {});
  for (const u of urls) {
    const cells = names.map((n) => {
      const r = crawl.pages[n]?.[u];
      if (!r) return '';
      const a = r.mobile?.verdict ?? '-';
      const b = r.desktop?.verdict ?? '-';
      const redirected =
        r.mobile?.finalPath && r.mobile.finalPath !== u ? ` → \`${r.mobile.finalPath}\`` : '';
      return `${a === b ? a : `${a} / ${b}`}${redirected}: «${mdCell(mainText(r.desktop))}»`;
    });
    w(`| \`${u}\` | ${cells.join(' | ')} |`);
  }
  w();
  const hf = crawlHttp?.files ?? crawl.files;
  w(
    `Ficheros de la web (HTTP, ${crawlHttp?.generated ?? crawl.generated}; 200 y no el \`index.html\` de reserva = existe de verdad):`,
  );
  w();
  w(`| Fichero | ${names.join(' | ')} |`);
  w(`|---|${names.map(() => '---').join('|')}|`);
  for (const f of Object.keys(hf[names[0]] ?? {})) {
    w(
      `| \`${f}\` | ${names.map((n) => (hf[n]?.[f]?.real ? 'sí' : `no (${hf[n]?.[f]?.status ?? '?'})`)).join(' | ')} |`,
    );
  }
  w();
  w(
    'Metadatos del documento de `/` (HTTP, lo que envía el servidor; en un SPA es el mismo para toda ruta):',
  );
  w();
  w(
    '| Destino | `<title>` | description | og:title | og:image | canonical | manifest | theme-color | lang |',
  );
  w('|---|---|---|---|---|---|---|---|---|');
  for (const n of names) {
    const r = crawlHttp?.pages?.[n]?.['/'] ?? crawl.pages[n]?.['/']?.mobile;
    if (!r) continue;
    w(
      `| ${n} | ${mdCell(r.title)} | ${mdCell((r.description ?? '').slice(0, 60))} | ${mdCell(r.ogTitle)} | ${r.ogImage ? 'sí' : 'no'} | ${r.canonical ? 'sí' : 'no'} | ${r.manifest ? 'sí' : 'no'} | ${mdCell(r.themeColor)} | ${mdCell(r.lang)} |`,
    );
  }
  w();
}

function routeTable() {
  w('## Rutas del original, una a una');
  w();
  w('| Ruta original | Fichero | Estado | Ruta nueva | Sin sesión | Verificado | Nota |');
  w('|---|---|---|---|---|---|---|');
  for (const r of routes) {
    const it = routeItem.get(r.path);
    if (!it) {
      w(
        `| \`${r.path}\` | ${code(short(`${r.file}:${r.defaultLine}`))} | **sin verificar** | | | | |`,
      );
      continue;
    }
    w(
      `| \`${r.path}\` | ${code(short(`${r.file}:${r.defaultLine}`))} | ${ES[it.status]} | ${mdCell(it.newRoute ?? '')} | ${it.noSession ? 'sí' : 'no'} | ${it.verified} | ${mdCell(it.note)} |`,
    );
  }
  w();
}

function matrix() {
  w('## Matriz por área');
  w();
  w(
    'Estado: hecho / parcial / stub / falta / n/a (definiciones en la cabecera de `scripts/native-parity.mjs`). Tamaño S/M/L/XL. «Sin sesión» = se ve y sirve sin cuenta en la app nueva. «Verificado»: web = abierto en la compilación web, preview = abierto con la sesión de vista previa, code = leído en `packages/native`, device = ejecución en dispositivo documentada en `native-migration.md`.',
  );
  w();
  for (const a of areas) {
    const list = a.items.filter((i) => !i.id.startsWith('route:'));
    if (!list.length) continue;
    const c = counts(list);
    w(`### ${a.title ?? a.area}`);
    w();
    w(
      `${list.length} ítems: ${c.done} hechos, ${c.partial} parciales, ${c.stub} stubs, ${c.missing} faltan, ${c.na} n/a.`,
    );
    w();
    w('| ID | Ítem | Original | Estado | Tam. | Bloqueo | Sin sesión | Verif. | Nota |');
    w('|---|---|---|---|---|---|---|---|---|');
    for (const i of list) {
      w(
        `| ${code(i.id)} | ${mdCell(i.item)} | ${fmtRef(i.ref)} | ${ES[i.status]} | ${i.size ?? ''} | ${mdCell(blockerText(i))} | ${i.noSession ? 'sí' : 'no'} | ${i.verified} | ${mdCell(i.note)} |`,
      );
    }
    w();
  }
}

function modulesSection() {
  w('## Sin Expo: qué sustituye a cada módulo');
  w();
  const byName = new Map(modulesData.map((m) => [m.name, m]));
  const usage = orig.natives;
  const missing = usage.filter((u) => !byName.has(u.name));
  w(
    `Cada dependencia de \`packages/app\` y \`packages/sdk\` que trae código nativo o de plataforma (${usage.length}), con los ficheros que la importan hoy (cuenta automática) y su sustituto en Bloom. ${missing.length ? `**Sin sustituto asignado: ${missing.map((m) => m.name).join(', ')}.**` : 'Todas tienen sustituto asignado.'}`,
  );
  w();
  w(
    'Tipos: `bloom-module` = módulo nativo de Bloom que ya existe; `extern-native` = hay que escribir un `extern native` (Kotlin/Swift) y publicarlo como módulo; `language` = lo da el lenguaje o el compilador; `std` = biblioteca estándar de Bloom; `drop` = deja de existir; `backend` = lo hace la API.',
  );
  w();
  w(
    '| Módulo | Versión | Ficheros (app/sdk) | Ejemplo | Tipo | Sustituto en Bloom | Estado | Tam. | Bloqueo | Nota |',
  );
  w('|---|---|---:|---|---|---|---|---|---|---|');
  for (const u of usage) {
    const m = byName.get(u.name) ?? {};
    w(
      `| \`${u.name}\` | ${u.version} | ${u.app}/${u.sdk} | ${u.examples[0] ? code(short(u.examples[0])) : ''} | ${m.kind ?? ''} | ${mdCell(m.replacement ?? '**sin asignar**')} | ${m.status ? (ES[m.status] ?? m.status) : ''} | ${m.size ?? ''} | ${mdCell(m.blocker ?? '')} | ${mdCell(m.note ?? '')} |`,
    );
  }
  const extra = modulesData.filter((m) => !usage.some((u) => u.name === m.name));
  if (extra.length) {
    w();
    w('Otros (módulos propios de la app RN, plugins de Expo y capacidades sin dependencia):');
    w();
    w('| Elemento | Tipo | Sustituto en Bloom | Estado | Tam. | Bloqueo | Nota |');
    w('|---|---|---|---|---|---|---|');
    for (const m of extra)
      w(
        `| \`${m.name}\` | ${m.kind} | ${mdCell(m.replacement)} | ${ES[m.status] ?? m.status} | ${m.size ?? ''} | ${mdCell(m.blocker ?? '')} | ${mdCell(m.note ?? '')} |`,
      );
  }
  w();
  const mc = {};
  for (const m of modulesData) mc[m.status] = (mc[m.status] ?? 0) + 1;
  w(
    `Estado de la lista: ${Object.entries(mc)
      .map(([k, v]) => `${ES[k] ?? k} ${v}`)
      .join(', ')}.`,
  );
  w();
}

function backlog() {
  w('## Backlog por olas');
  w();
  w(
    'La ola sale del impacto (4-5 = ola 1, 3 = ola 2, 2 = ola 3, 1 = ola 4); dentro de una ola, impacto y luego tamaño. Un ítem con bloqueo de Bloom o nativo solo se puede empezar cuando ese hueco o módulo exista; los demás, ya. Cada línea cabe en un agente; los L/XL traen sus rebanadas (S/M). Sale de los ítems que no son `hecho` ni `n/a`.',
  );
  w();
  const todo = items.filter((i) => !['done', 'na'].includes(i.status));
  const names = {
    1: 'Ola 1: lo que impide usarla en lugar de la app de hoy',
    2: 'Ola 2: flujos habituales',
    3: 'Ola 3: se nota poco o a pocos (voz, ficheros, espacios, búsqueda...)',
    4: 'Ola 4: cola larga',
  };
  for (const wv of [1, 2, 3, 4]) {
    const list = todo
      .filter((i) => i.wave === wv)
      .sort(
        (a, b) =>
          b.impact - a.impact ||
          SIZES.indexOf(a.size) - SIZES.indexOf(b.size) ||
          a.id.localeCompare(b.id),
      );
    w(`### ${names[wv]} (${list.length})`);
    w();
    if (!list.length) {
      w('_vacía_');
      w();
      continue;
    }
    w('| ID | Qué | Estado | Tam. | Impacto | Bloqueo | Rebanadas |');
    w('|---|---|---|---|---:|---|---|');
    for (const i of list) {
      w(
        `| ${code(i.id)} | ${mdCell(i.item)} | ${ES[i.status]} | ${i.size} | ${i.impact} | ${mdCell(blockerText(i))} | ${mdCell((i.slices ?? []).map((s, n) => `${n + 1}. ${s}`).join(' '))} |`,
      );
    }
    w();
  }
}

function gapsSection() {
  w('## Huecos de Bloom (a PR de Bloom)');
  w();
  w(
    'Lo que el código original necesita y Bloom aún no da. «Hueco» = número en la lista de `docs/native-migration.md` si ya estaba.',
  );
  w();
  if (!gaps.length) {
    w('_ninguno registrado_');
    w();
    return;
  }
  w('| ID | Qué pide a Bloom | Código original que lo necesita | Ítems | Hueco previo |');
  w('|---|---|---|---|---|');
  for (const g of gaps) {
    w(
      `| ${code(g.id)}${g.also ? ` (${g.also.map(code).join(' ')})` : ''} | ${mdCell(`${g.title}. ${g.needs ?? ''}`)} | ${(Array.isArray(g.origin) ? g.origin : [g.origin]).filter(Boolean).map(fmtRef).join(', ')} | ${(g.items ?? []).map(code).join(' ')} | ${mdCell(g.existing ?? '')} |`,
    );
  }
  w();
}

function unassignedSection() {
  w('## Cobertura: ficheros del original que ningún ítem cita');
  w();
  w(
    `${unassigned.length} de ${universe.length} ficheros fuente (sin pruebas ni generados ni los de \`ignore.json\`). Un fichero queda cubierto cuando un ítem lo cita en \`ref\` o \`covers\` (las variantes \`.web\`/\`.native\` cuentan con su base). Es la medida de cuánto del original falta por inventariar.`,
  );
  w();
  const byDir = new Map();
  for (const f of unassigned) {
    const d = f
      .split('/')
      .slice(0, f.startsWith('packages/app/src/features') ? 5 : 4)
      .join('/');
    byDir.set(d, [...(byDir.get(d) ?? []), f]);
  }
  w('| Carpeta | Sin citar |');
  w('|---|---:|');
  for (const [d, fs] of [...byDir].sort((a, b) => b[1].length - a[1].length))
    w(`| \`${short(d)}\` | ${fs.length} |`);
  w();
  if (warn.length) {
    w('Sin veredicto:');
    w();
    for (const m of warn) w(`- ${m}`);
    w();
  }
}

w(BEGIN);
w(
  '<!-- Generado por scripts/native-parity.mjs. No editar a mano: edita docs/native-parity-data/ y ejecuta el script. -->',
);
w();
summary();
enumeration();
routeTable();
matrix();
modulesSection();
backlog();
gapsSection();
crawlSection();
unassignedSection();
w(END);

const generated = out.join('\n');
const doc = read(DOC);
const b = doc.indexOf(BEGIN);
const e = doc.indexOf(END);
const next =
  b >= 0 && e > b
    ? doc.slice(0, b) + generated + doc.slice(e + END.length)
    : `${doc}${doc.endsWith('\n') ? '' : '\n'}\n${generated}\n`;

const mode = process.argv[2];
if (problems.length) {
  console.error(`${problems.length} problem(s) in docs/native-parity-data:`);
  for (const p of problems.slice(0, 80)) console.error(`  - ${p}`);
  if (problems.length > 80) console.error(`  ... and ${problems.length - 80} more`);
}
if (mode === '--stdout') {
  console.log(generated);
} else if (mode === '--check') {
  if (problems.length || next !== doc) {
    console.error(
      problems.length ? 'data invalid' : `${DOC} is stale: run node scripts/native-parity.mjs`,
    );
    process.exit(1);
  }
} else if (!problems.length) {
  writeFileSync(abs(DOC), next);
  console.log(
    `${DOC}: ${items.length} items, ${routes.length} routes, ${unassigned.length}/${universe.length} files unassigned, ${warn.length} without verdict`,
  );
} else {
  process.exit(1);
}
