# Paridad: la app original (Expo) frente a la app nueva (Bloom)

Inventario completo y verificado de lo que tiene la app Gemies de hoy (React Native/Expo: `packages/app` y su SDK
`packages/sdk`, web + Android + iOS, en producción en <https://gemies.ai>) y de lo que ya tiene la app nueva escrita en
Bloom (`packages/native` + los módulos `.bloom` del SDK y de la app), con el backlog para cerrar la diferencia y el
plan para quedarse **sin Expo**. Complementa a [`native-migration.md`](./native-migration.md) (el diario de la
migración y la lista numerada de huecos de Bloom); no lo duplica: aquí está cómo se lee la matriz, que es un informe generado (abajo), y el orden de trabajo.

## Cómo se regenera

La matriz (resumen, rutas, matriz por área, módulos, backlog por olas, huecos de Bloom, rastreo y cobertura) es un informe
**generado que no se versiona**: `node scripts/native-parity.mjs` lo escribe en `docs/native-parity-report.md` (en
`.gitignore`) a partir de `docs/native-parity-data/*.json`, que es la fuente de verdad. Cada PR y cada push a `bloom` lo
publican como resumen del job «The matrix is valid» de `native-parity.yml` y como artefacto `native-parity-report`. Antes
estaba aquí dentro y cada PR que movía un veredicto reescribía sus totales, así que dos PR abiertos siempre chocaban.

```bash
node scripts/native-parity.mjs            # escribe docs/native-parity-report.md (no se versiona)
node scripts/native-parity.mjs --check    # falla si los datos son inválidos (apto para CI y el pre-push)
node scripts/native-parity-crawl.mjs      # HTTP (sin navegador): HTML servido y ficheros web de gemies.ai, localhost:4317 y beta.gemies.ai
# El rastreo con navegador (--browser) solo corre en CI: .github/workflows/native-parity.yml (regla del dueño: ningún navegador
# de automatización ni emulador en su Mac).
```

Son Node puro, sin red (salvo el rastreo, que pide páginas públicas), sin rutas locales y sin `bun install`. El modo
`--browser` del rastreo exige `CI` y `playwright-core`; el trabajo de GitHub Actions lo instala solo en el runner.

Qué es automático y qué es curado:

- **Automático** (`scripts/native-parity/enumerate.mjs`): rutas de Expo Router, páginas de ajustes, módulos de `src/features`,
  superficie del SDK, dependencias nativas con los ficheros que las importan, plugins y permisos de `app.json`, ficheros
  de `public/` y del Worker, rutas y módulos del `.bloom` nuevo, catálogos de cadenas, líneas y pruebas.
- **Curado y comprobado por el script** (`docs/native-parity-data/*.json`): cada ítem cita el código original
  (`ref`, que debe existir; el script lo convierte en `fichero:línea`) y, si dice `hecho`, `parcial` o `stub`, la evidencia en
  `packages/native` (que también debe existir). Además mide cuántos ficheros del original no cita ningún ítem
  (sección «Cobertura»): es el contador de lo que falta por inventariar.

## Cómo leer los estados

| Estado | Significa |
|---|---|
| hecho | la app nueva hace lo mismo; se comprobó (columna «Verif.») |
| parcial | existe, pero falta algo de lo que hace el original; la nota dice qué |
| stub | hay pantalla o entrada, pero solo abre gemies.ai, enseña datos de ejemplo o es un aviso |
| falta | no hay nada en la app nueva |
| n/a | no aplica (solo web, retirado, lo da la plataforma); la nota dice por qué |

«Verif.»: `crawl` = la URL se abrió con un navegador en los tres destinos; `web` = abierto en la compilación web;
`preview` = abierto con el interruptor de sesión de vista previa (datos de ejemplo); `code` = leído en el código de
`packages/native` (no ejecutado); `device` = ejecución en dispositivo documentada en `native-migration.md` y el código
sigue igual; `none` = ninguna.

## Límites de la verificación (lo que no se hizo)

- **Con cuenta real no se ha probado nada**: no hay cuentas de prueba. Todo lo que exige sesión se verificó con la sesión
  de vista previa (datos de ejemplo) o leyendo el código; las lecturas y escrituras autenticadas de la app nueva no se han
  ejecutado contra la API con una persona real. Los ítems lo dicen (`session` en «Bloqueo»).
- **Android e iOS no se ejecutaron para este inventario** (regla del dueño: ni emuladores ni simuladores; el Pixel no estaba
  conectado). Lo que se dice de Android viene del código y de las ejecuciones en emulador y Pixel que documenta
  `native-migration.md` (`device`). iOS no se ha compilado nunca.
- **Qué está verificado en un navegador y qué no**: las 43 filas de rutas (`crawl`) y algunos ítems (`web`/`preview`) se
  abrieron el 2026-12-06 con Chromium sin interfaz, **antes** de que el dueño prohibiera los navegadores de automatización en su
  Mac. Desde entonces solo se verificó por código (`code`) y por HTTP (ficheros y cabeceras de la web). El rastreo con navegador
  queda como trabajo de CI para refrescar esos datos.
- `http://localhost:4317` (copia de trabajo web de la app nueva) **no puede leer `api.gemies.ai`** desde ese origen, así que
  allí el catálogo, las skills y los planes salen como «no se pudieron cargar»; lo mismo, con datos, en `beta.gemies.ai`. Para
  juzgar pantallas con datos públicos se usó beta.
- El original en `gemies.ai` se abrió sin sesión: lo que está detrás del inicio de sesión se juzgó por el código.

## Lo que cambia respecto a lo que se daba por sabido

Hallazgos del inventario que corrigen supuestos (todos comprobados en el código o por HTTP):

- **No hay LiveKit.** La app original lo retiró (`packages/app/__tests__/removed-dependencies-stay-removed.test.ts`). Las
  llamadas de voz son un WebSocket propio (`GET /v1/voice/session`, PCM16 24 kHz mono, `packages/sdk/src/lib/voice-protocol.ts`)
  con `react-native-audio-api` para capturar y reproducir. Lo que Bloom necesita es audio PCM en streaming, no LiveKit.
- **El WebSocket ya existe en la std de Bloom** (`WebSocket.bloom`, `WebSocketExterns.kt` enlazado en Android, `socket-connection.ts`
  en la web): el hueco 16 de `native-migration.md` está cerrado ahí, y también **Socket.IO** (`SocketIO.bloom`: `SocketIOClient`),
  sobre el que va la conexión de tiempo real de la cuenta (`GemiesRealtime`, `platform.realtime-socket`).
- **Los ajustes del original son un modal**, no páginas: `/settings/<página>` redirige a `/` y abre el modal (`SettingsLink`). En
  la app nueva son pantallas apiladas; por eso el rastreo marca como «renderizado» ambas cosas y la diferencia está en las
  páginas que la nueva aún no dibuja (`stub`).
- **`beta.gemies.ai` no sirve** `manifest.json`, `robots.txt`, `sitemap.xml`, `sw.js`, `favicon.ico`, `og-image.jpg` ni
  `assetlinks.json`: cada una responde `200` con el `index.html` de reserva. Tampoco lleva `description`, `og:*`, `canonical`
  ni `theme-color` en el `<head>`. `gemies.ai` sirve todo salvo `assetlinks.json` y `apple-app-site-association` (404): los App
  Links verificados de Android no existen hoy ni en producción.
- **Con la copia local `localhost:4317` el catálogo, las skills y los planes no cargan** (la API no admite ese origen); en beta sí.
- **Enter no envía en el compositor de la web nueva** (inserta salto de línea); el original envía. Está como ítem
  (`chat.composer-enter-key`).
- La app nativa **sigue sin login probado con cuenta real**, sin push, sin llamadas, sin editor de gemies, sin historial real en el
  cajón y sin adjuntos que viajen en el turno; ver el backlog.

## Cómo está organizado el trabajo que sale de aquí

- La **ola** sale del impacto (4-5 = ola 1, 3 = ola 2, 2 = ola 3, 1 = ola 4). Cada fila del backlog es un encargo para un agente;
  las L/XL traen sus rebanadas S/M.
- Lo que depende de Bloom está agrupado en «Huecos de Bloom» (un hueco = un PR de Bloom, con el código original que lo necesita y
  los ítems que desbloquea). Los de otras áreas con la misma necesidad se muestran unidos (`bloom-webview`, `bloom-share-sheet`,
  `bloom-audio-playback`, `bloom-websocket-socketio`).
- «Sin Expo» es la tabla de módulos: cada `expo-*` / `react-native-*` con su sustituto (módulo de Bloom que ya existe, `extern
  native` por escribir o rasgo del lenguaje) y su estado. El criterio de «hecho» sigue siendo `scripts/check-apk-purity.sh`.
