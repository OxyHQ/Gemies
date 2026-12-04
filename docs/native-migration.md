# Gemies nativo: sin React Native, sin JavaScript

Programa de migración del host de Gemies a Bloom nativo (Bloom ADR 0004, fase N-P3). Este documento
es el estado, las decisiones, el plan de rebanadas, el inventario de lo que depende de Expo/React
Native y los huecos de Bloom que hay que cerrar.

## Criterio de «hecho»

«La app compilada: 0 tsx, js o react; 100 % nativa.» Se mide en el artefacto, no en el código:
`scripts/check-apk-purity.sh <apk|aab>` falla si el APK o AAB contiene un bundle JS
(`index.android.bundle`, `*.hbc`, `*.js`), un motor o una biblioteca de React Native/Expo (`libhermes*`,
`libjsi`, `libfbjni`, `libreactnative*`, `libreact_codegen_*`, `libappmodules`, `libexpo*`,
`libreanimated*`, `libworklets*`, `librnscreens*`, `librnsvg*`, `libgesturehandler*`,
`libsafeareacontext*`, `libRNKC*`), `assets/app.manifest`, clases `Lcom/facebook/react`,
`Lcom/facebook/hermes`, `Lexpo/modules` en un dex, un manifest que nombre `ReactActivity`/Expo, cualquier
`lib/*/*.so` fuera de `scripts/apk-purity-allowed-libs.txt` o un tamaño superior a 15 MiB (ADR 0004,
N-P3). Cada `.so` permitido lleva su motivo; hoy hay uno (`libandroidx.graphics.path.so`, de Compose).

## Estado (2026-12-04)

Primer hito, hecho en la rama `claude/gemies-native` (nada publicado ni empujado):

| | Resultado |
|---|---|
| Puerta del binario | `scripts/check-apk-purity.sh` + 33 pruebas sobre archivos sintéticos (`scripts/test-check-apk-purity.sh`) |
| APK RN actual (`ai.gemies.app`, 94,51 MiB) | **FALLA**, 48 violaciones: bundle, `libhermesvm`, `libjsi`, `libfbjni`, `libreactnative`, 6 `libexpo*`, `assets/app.manifest`, clases RN/Hermes/Expo en los 6 dex, manifest con Expo, tamaño |
| APK nativo (`packages/native`) | **PASA**: 1,33 MiB (arm64) / 1,38 MiB (universal), un dex, un `.so` (`libandroidx.graphics.path.so`) |
| Web del mismo `.bloom` | `bloom build web --renderer dom`: `entry.js` 34,1 KiB (12,8 KiB gzip) + `bloom.css` 47 KiB, sin `react`, `react-dom`, `jsx-runtime` |
| Pantalla | Ajustes → General autónoma (idioma, apariencia, color, hápticos), persistida, sin red ni sesión |

Versión de Bloom usada: `origin/main` de Bloom en `ce354145` (compilado en
`.android-build/bloom-toolchain/origin-main-target`, `bloom`/`bloom-native` 0.0.0). El `bloomc`
preinstalado (`standalone-product-target`) es el de `2a9d42be`: le faltan 21 commits de `origin/main`,
entre ellos `f9bb9756` (`bloom build android|ios` standalone) y `c5c68535` (`AppLayout { content }`). No he
probado este paquete con ese binario; para lo que hay aquí (NavigationStack, sin `AppLayout`) hace falta como
mínimo `f9bb9756`.

## Hito 2 (2026-12-04): se parece a Gemies

Misma rama; sin sesión ni red. En el Pixel como `ai.gemies.app.nativedev`, capturas en
`/Users/nate/Developer/OxyHQ/.android-build/gemies-bloom/claude-check/native/shots/v2/`.

- **Navegación**: `NavigationStack(root:tabs:)` de Bloom dibuja la barra inferior flotante de cristal con
  Alia · Gemies · Activity (iconos `sparkling`, `group`, `notification3`, el activo relleno, en el color de la
  app y sobre una píldora), el mismo alto de controles y el gesto atrás predictivo. Todo declarativo.
- **Alia**: saludo por la hora (`AliaKit/Greeting.bloom`), tarjeta de sugerencia y compositor (voz, campo y enviar
  de 44 pt, en una línea, en la toolbar inferior encima de la barra de pestañas). Enviar sin sesión muestra
  «Inicia sesión para chatear» y deja el mensaje; no hay respuesta, historial ni dato inventado.
- **Activity**: anatomía de la de Mention (pestañas subrayadas con contador de no leídos, cabeceras de sección,
  avatar con insignia por tipo, punto de no leído, fila sin leer teñida, esqueleto, estado vacío y «sesión
  cerrada»). En la app solo se ve «sesión cerrada».
- **Gemies**: catálogo (oficiales / tuyos / comunidad), con «sesión cerrada», esqueleto y vacío; los tipos
  `Codable` (`Gemie`, `GemieOrigin`) están en `CatalogKit` para cuando haya red (los campos están por alinear con `GET /agents`).
- **Ajustes → General**: se llega con el engranaje de cada pestaña; añade «Acerca de» (versión, gemies.ai). La app
  RN no tiene más secciones sin sesión (límites, plan y cierre de sesión necesitan cuenta). Pendiente: licencias
  y enlaces legales de Gemies (no hay URL decidida; no la he inventado).
- **Fixtures**: solo en `packages/native/Fixtures/` y solo con `scripts/build-android.sh --fixtures`
  (`Gemies-fixtures.apk`, debug, nunca con `--release`); `scripts/check-fixtures-absent.sh` falla si un APK lleva
  el marcador `FIXTURE`. El APK de release lo pasa, el de fixtures no (como debe).
- **Pruebas**: 17 con `bloom test` (Preferences, saludo, filtros y contadores de Activity, agrupación de gemies,
  decodificación `Codable`); la lógica vive en módulos `*Kit` porque un target de pruebas compila las vistas
  para el DOM (hueco 22).
- **Binario**: APK de release arm64 1,57 MiB, un `.so`; `check-apk-purity.sh` en verde. No se añade ningún `.so`.
- **Fluidez** (Pixel, 30 cambios de pestaña tocando, `dumpsys gfxinfo`, release): 1148 fotogramas, 1,74 % con jank
  (20), p50 6 ms, p90 7 ms, p99 18 ms, 0 vsync perdidos. No hay «antes» comparable (el hito 1 no tenía pestañas) y no
  medí la app RN; el número es solo del nativo.
- **Web**: `bloom build web --renderer dom` sigue siendo Ajustes → General (+ Acerca de): 40,0 KiB (14,6 KiB gzip), sin
  React. Las pestañas no se pueden construir para el DOM (hueco 21); la web real de Gemies sigue en gemies.ai.

## Decisiones

- **Id**: el nativo sustituirá a `ai.gemies.app` con el mismo id. Mientras tanto el test es
  `ai.gemies.app.nativedev` (en `Package.bloom`), que convive con `ai.gemies.app.dev` (RN). Al sustituir:
  cambiar `id`, y poner `version`/`build` con la regla de oxy (`build = major·10⁶ + minor·10³ + patch`),
  por encima de todo versionCode que Play tenga (la app RN va por 1.1.0 = 1001000); el 2.0.0 sería el
  siguiente razonable. Requiere confirmar la clave de firma del ecosistema (la de `android-release.yml`).
- **Rutas sin migrar abren la web** (`gemies.ai`): `ComingScreen` («Abrir en gemies.ai»), como el de Mention.
  Las rutas de `Route` ya siguen los paths de la web (`/c/<id>`, `/gemies`, `/skills`, `/subscribe`,
  `/shared/<token>`), y el esquema `gemies://` abre la ruta.
- **Sesión de Oxy**: fase posterior (rebanada 3). Hasta entonces la app no pide permisos ni sesión.
- **Prioridad**: Android y web. iOS/OxyOS después; el `.bloom` ya declara `.iOS(17)` pero no se ha construido.
- **Nombres**: «toolbar» (`.toolbarLeading`), nada de header/footer en el código propio.
- **Sin JavaScript en `packages/native`**: ni `package.json` ni fuentes JS/TS. Lo vigila el workflow
  `native-purity.yml`. La única excepción es un enlace simbólico `node_modules` local para el build web
  (hueco 5), ignorado por git.

## Qué hay en `packages/native`

- `Package.bloom`: `.app` (Gemies, `ai.gemies.app.nativedev`, 0.1.0, build 1000, esquema `gemies`), módulos
  `Settings` y pruebas `SettingsTests`.
- `Sources/Gemies/App.bloom`: `NavigationStack` con `Route` (home, settings y las rutas pendientes).
  `Screens.bloom`: `HomeScreen`, `ComingScreen`, `GeneralSettingsScreen` (marco de toolbar).
- `Sources/Settings`: `Preferences` (`@Observable`, `Preferences.shared`), `GeneralSettings`,
  `PreferenceStorage.native.bloom` (`KeyValueStore`, SQLite) y `PreferenceStorage.bloom` (en memoria, la del
  build DOM), `GeneralSettingsPage` (raíz web), `WebCatalogs.bloom` (generado).
- `Resources/Localizable/{en,es}.json`: cadenas (las claves de ajustes son las de `settings.*` de la app RN).
- Tema y fuentes: las de Bloom (`BloomThemeProvider`, preset `gemies`, claro/oscuro/sistema). Layout
  adaptativo: una columna con `.frame(maxWidth:)` que se centra en pantallas anchas.
- Atrás predictivo: el de `NavigationStack` de Bloom (`PredictiveBackHandler`), verificado en el Pixel.
- Tests: `bloom test` (4 pruebas de `Preferences`).

### Kotlin escrito a mano (todo)

Un único archivo, `Native/android/GemiesAppearance.kt` (50 líneas), que el script de build copia al proyecto:

1. `NoHaptics` (3 líneas): un `HapticFeedback` que no hace nada.
2. `GemiesAppearance(content)`: lee `Preferences__shared` (compilado de `.bloom`) y da a
   `BloomThemeProvider` el preset y el esquema (`dark` si lo fijó la persona, o el del sistema); en un
   `SideEffect`, `enableEdgeToEdge` con los iconos de las barras del sistema según el esquema elegido; y
   sustituye `LocalHapticFeedback` por `NoHaptics` si los hápticos están apagados.

Por qué: el `MainActivity` que genera Bloom envuelve la app en `BloomThemeProvider { }` con el esquema del
sistema y el preset por defecto, y no hay API `.bloom` que fije el tema de toda la app en Kotlin (hueco 1).
Más una línea que reescribe el script: en `MainActivity.kt` generado, `setContent { BloomThemeProvider {` →
`setContent { ai.gemies.nativehost.GemiesAppearance {` (el script falla si Bloom cambia esa línea).

## Cómo se construye

```bash
source <entorno>  # JAVA_HOME, ANDROID_HOME, Gradle 9.4.1; bloom y bloom-native en PATH
packages/native/scripts/build-android.sh --release --abis arm64-v8a   # → .bloom/dist/android/Gemies-arm64-v8a.apk
scripts/check-apk-purity.sh packages/native/.bloom/dist/android/Gemies-arm64-v8a.apk
packages/native/scripts/build-web.sh                                    # → .bloom/dist/web/
cd packages/native && bloom check && bloom test
```

`build-android.sh` es `bloom build android` más dos añadidos que el oficial no puede hacer aún (huecos 2 y 3):
emitir con `--std JSON,Storage` y poner `GemiesAppearance`. Firma con `BLOOM_ANDROID_KEYSTORE` si está; si no,
con la clave debug de la máquina o una desechable (nunca una que se publique).

## Verificación en dispositivo (Pixel 10 Pro, `ai.gemies.app.nativedev` solo; y emulador API 35)

Capturas en `/Users/nate/Developer/OxyHQ/.android-build/gemies-bloom/claude-check/native/{shots,web-shots}/`.

- Inicio, Ajustes, hoja de selección, claro y oscuro (`emu-04-settings-dark.png`, `04-settings-light.png`).
- Persistencia: se cambió idioma a Español y apariencia a Claro; tras `force-stop` y reinstalar encima, la
  app arranca en Español y claro (`18-final-relaunch-persisted.png`, `19-pixel-portrait-settings.png`).
- Atrás predictivo: el gesto desde el borde muestra la pantalla anterior bajo la actual y al soltar vuelve a
  Inicio (`16-pixel-predictive-mid.png`, `17-pixel-after-gesture.png`). El botón de atrás de la toolbar también.
- Ruta pendiente: `gemies://skills` abre `ComingScreen` («Abrir en gemies.ai») (`emu-06-coming-skills.png`).
- No verificado: que `gemies://` abra rutas en frío en el Pixel (solo emulador); los hápticos apagados (no hay
  forma de observarlo por adb); `ai.gemies.app` de producción; iOS.
- Web (Chrome headless, 390 y 1024 px): `web-shots/web-390-light.png`, `web-1024-light.png`. **No es paridad con
  Android**: ver huecos 10 y 11 (usa el tema por defecto de Bloom, no el `gemies`, y la columna es más estrecha).

## Plan de rebanadas

Cada rebanada borra su pantalla TSX y deja el APK RN reducido; el gate se queda en CI desde la primera.

1. **Ajustes → General** (hecho, sin sesión: faltan el plan/límites y el cierre de sesión, que son de la 3).
2. **`shared/[token]` pública**: la conversación compartida, de solo lectura, sin sesión; necesita HTTP
   (`HTTPClient` de Bloom, `api.gemies.ai`) y `Codable` de los tipos de `@gemies/sdk` (`ChatTranscript`,
   `MessageBubbleGroup`, ya `.bloom` en `packages/sdk/bloom`). Primera pantalla con red.
3. **Sesión de Oxy**: `OxyCore`/`OxyAccountUI` de Bloom (repo oxy, ADR 0004 «A»): cliente del
   ContentProvider `so.oxy.permission.DEVICE_SESSION`/`IDENTITY` con `extern native` Kotlin (la sesión del
   dispositivo la custodia la app de Oxy). Con ella entran el plan, los límites, el cierre de sesión y el color
   guardado de la cuenta. Antes, pedir confirmación: es un contrato entre productos Oxy (AGENTS.md).
4. **Resto de ajustes y facturación**: personalización, memoria, proactividad, dispositivos, conexiones, uso,
   suscripción. Los módulos `.bloom` ya existen (`packages/app/bloom/Sources`), son los de las islas; hay que
   alimentarlos con datos en vez de props de RN.
5. **Skills y gemies (agentes)**: listado, creación, importación (`SkillImport`), perfiles.
6. **Chat y notificaciones**: `GemieChatContent` (ADR 0018) a Compose, SSE y WebSocket (un solo socket,
   `docs/realtime.mdx`), push (FCM), compositor y adjuntos.
7. **Voz y llamadas**: LiveKit, audio, permisos (hoy `react-native-audio-api`, `expo-audio`).

Orden por riesgo: 2 valida red y `Codable`; 3 desbloquea todo lo autenticado; 6 es la mayor (SDK).

## Inventario: dependencias de Expo/RN y sustituto nativo

`@gemies/sdk`: 475 archivos de TS (~53 300 líneas) sin equivalente `.bloom` fuera de las islas. Dependencias
de `packages/app` (RN 0.88.1, Expo 58):

| Hoy | Para qué | Sustituto nativo | Estado |
|---|---|---|---|
| `react-native`, Hermes, `expo`, `expo-router` | host, navegación | Compose + `NavigationStack` de Bloom | hecho |
| `expo-updates` (OTA, Oxy Updates) | actualizaciones JS | Bloom Updates (IR + VM, ADR 0004 D4) | hueco 12 |
| `react-native-screens`, `gesture-handler`, `reanimated`, `worklets`, `safe-area-context`, `keyboard-controller`, `svg`, `masked-view`, `skia` | UI y gestos | Compose y los nodos de Bloom | cubierto en lo usado |
| `expo-font`, `expo-asset`, `expo-splash-screen`, `expo-system-ui`, `expo-status-bar`, `@oxy.so/expo-splash` | fuentes, recursos, splash | fuentes y recursos de Bloom, `splash:` de `Package.bloom` | hecho |
| `expo-sqlite`, `expo-secure-store`, `expo-file-system`, `async-storage` | almacenamiento | `KeyValueStore`/`SecureStore`/`FileStore` de Bloom (`BloomStorage`) | KV hecho; Secure/File sin probar |
| `expo-localization`, i18n propio | idioma | `Localization` de Bloom + `Locale.prefer` | hecho |
| `expo-haptics` | hápticos | material de Bloom (haptic de pulsación) | hecho (la preferencia, vía `GemiesAppearance`) |
| `expo-linking`, `expo-web-browser` | enlaces, navegador | `openURL`, App Links de `Package.bloom` (`links:`) | `openURL` hecho |
| `expo-image`, `expo-image-picker`, `expo-image-manipulator`, `expo-document-picker`, `expo-contacts`, `expo-calendar`, `expo-sharing`, `expo-clipboard` | medios y sistema | `Image`, `Documents`, `Pasteboard` de la std; el resto `extern native` | parcial |
| `expo-location`, `expo-device`, `expo-crypto`, `@expo/app-integrity` | sensores, cripto | `extern native` Kotlin (Keystore, Play Integrity) | hueco |
| `expo-notifications` | push | FCM (`extern native`) | hueco 13 |
| `react-native-webview` | web embebida | WebView (Compose) | hueco 14 |
| `react-native-audio-api`, `expo-audio`, LiveKit | voz, llamadas | `Video`/Media3 de la std; LiveKit nativo (`extern native`) | hueco 15 |
| `@react-native-community/netinfo` | red | `ConnectionFrame` de Bloom (ya sale en pantalla) | hecho |
| `@oxy.so/core`, `services`, `app-preset`, `contracts` | sesión, cliente | `OxyCore`/`OxyAccountUI` en Bloom (repo oxy) | rebanada 3 |
| `react-query`, `zustand` | datos, estado | BloomData, `@Observable` | hecho para estado local |
| WebSocket | tiempo real | `extern native` (OkHttp WebSocket) | hueco 16 |

## Huecos de Bloom

Prioridad: **P0** bloquea construir con la herramienta oficial o la CI; **P1** obliga a un rodeo que se
mantiene; **P2** deja la web por debajo de Android. Cada uno con reproducción mínima sobre `packages/native`
(Bloom `ce354145`).

**P0**

1. **No hay API `.bloom` para el tema de toda la app en Kotlin.** `View.colorPreset("gemies")` y
   `.colorScope(.dark)` pasan el comprobador y el emitidor escribe `VStack(colorPreset = ColorPreset.gemies, colorScope = Tokens.dark)`, pero el runtime no tiene esos parámetros: Gradle falla con
   `No parameter with name 'colorPreset'`, `Unresolved reference 'ColorPreset'`. Repro: `Text("x").colorPreset("gemies")`
   en una app y `bloom build android`. Rodeo: `GemiesAppearance.kt` (arriba). Falta además cualquier modo de
   leer/escribir el esquema (claro/oscuro/sistema) y el acento de la persona desde `.bloom`.
2. **`bloom build android` no enlaza `Storage` en Kotlin.** `KeyValueStore(name:)` compila en `.bloom` y falla
   en Gradle: `Unresolved reference 'KeyValueStore'` (el emitidor solo lleva `--std JSON`, y `HTTP` desde `2a9d42be`; `bloom-native emit --std JSON,Storage` sí
   lo enlaza). Repro: `let s = KeyValueStore(name: "x"); s.set("a", for: "b")` en cualquier módulo de una app
   y `bloom build android`. Rodeo: `build-android.sh` emite con
   `--std JSON,Storage` y sustituye las fuentes Kotlin del proyecto.
3. **El MainActivity generado no se puede personalizar.** Se escribe entero (`BloomThemeProvider { ConnectionFrame { App() … } }`)
   y Mention lo resuelve con una carpeta propia (`Native/compose/`, su `MainActivity.kt`) puesta encima del proyecto generado, a
   mano y sin soporte de `bloom build android`. Rodeo aquí: un `sed` sobre una línea. Pedir: un punto de extensión (`App(theme:)` o una capa `Native/compose/` que `bloom build android`
   superponga, como hace Mention en `packages/frontend/Native/compose/`).
4. **El workflow de oxy llama a un flag que no existe.** `android-release.yml` ejecuta
   `bunx bloomc build android --target native --store`; en Bloom `ce354145`, `bloom build android --target native` responde
   `bloom: unknown flag --target` (el build standalone es el predeterminado desde `f9bb9756`). Con los dos
   huecos anteriores, `builder: bloom-native` no puede construir Gemies hoy. Ver «CI» más abajo.

**P1**

5. **`bloom build web --renderer dom` no incluye `@oxy.so/bloom-language/text`.** Con `String(localized:)` en
   una vista, el bundle falla: `Could not resolve: "@oxy.so/bloom-language/text". Maybe you need to "bun install"?`
   (`.bloom/std/Bloom/text.ts` reexporta del paquete npm). Una app sin `package.json` no debería necesitar npm.
   Rodeo: enlace simbólico local `node_modules/@oxy.so/bloom-language` (ignorado por git). No he ejecutado `bun install`.
6. **`KeyValueStore` arrastra React Native al build DOM**: `bloom build web --renderer dom` falla con «the DOM build reaches
   React» porque `Storage.bloom` llama a `BloomStorage` por el registro TurboModule («React reached the DOM build»).
   Repro: `KeyValueStore(name:"x").string("a")` bajo la vista del build web. Rodeo: `PreferenceStorage.bloom` (en memoria)
   en la web; la web no persiste. Pedir: backend `localStorage` en la std para DOM.
7. **El build DOM ignora las alternativas `X.web.bloom`.** Con `PreferenceStorage.web.bloom` y `PreferenceStorage.bloom` el build seguía
   alcanzando `KeyValueStore`; la selección de plataforma de `Package.bloom` (`X.native.bloom`/`X.web.bloom`, docs) no se
   aplica a `.bloom` en el renderer DOM. Rodeo: el archivo por defecto es el DOM-seguro y `.native.bloom` el de Android, más
   `nativeExclude` en el módulo.
8. **`.onBack { dismiss() }` roba el gesto atrás al `PredictiveBackHandler` del stack.** Con `.onBack`, el gesto desde el
   borde cierra la app (llega al launcher) en vez de volver a Inicio; sin él, vuelve con animación predictiva, pero entonces
   la pantalla no dibuja el botón de volver. Repro: `Text("x").title("T").onBack { dismiss() }` en una ruta apilada y gesto atrás.
   Rodeo: el botón es un `.toolbarLeading { Button(Icon(.arrowLeft)).onPress { dismiss() } }`. Pedir: que una ruta apilada dibuje Back por sí sola.

**P2 (web)**

9. **El build DOM no registra los catálogos `Resources/Localizable`** (Android sí: `registerBundledCatalogs`). La web enseña las
   claves (`settings.title`). Rodeo: `gen-web-catalogs.sh` genera `registerWebCatalogs()` y la app lo llama.
10. **El DOM no dibuja `.title`, `.toolbarLeading`, `.colorPreset`, `NavigationStack`, ni vistas con `@Observable` enlazado en el cuerpo ni
    `@Environment(\.openURL)` en una `App`.** Errores `B0960`/`B0961` en cada uno (`B0961 … a TS hook on a page without React`). La
    página web no es la `App` de Android, sino `GeneralSettingsPage` (cabecera propia, sin navegación) y usa el tema por defecto
    de Bloom (rosa), no el preset `gemies`: la web no sigue acento ni esquema elegidos. `Text.title()` solo emite el aviso
    `Bloom DOM: .title() does nothing on this node`.
11. **`.frame(maxWidth: "640")` en DOM da una columna de ~372 px**, centrada, no de 640; no sé qué token resuelve; en Android la columna
    llena el ancho hasta 640. Sin diagnosticar; es la diferencia visible principal entre `web-1024-light.png` y Android.

**Huecos nuevos del hito 2** (Bloom `ce354145`; los de arriba siguen en pie):

18. **El backend Kotlin no dibuja** `ChatComposer`, `CompactComposer`, `EmptyState`, `Skeleton`, `SkeletonGroup`, `Badge` ni
    `Chip` (`kotlin-compose: the `Skeleton` node is not supported by this backend yet`). Repro: `Skeleton("circle")` en una vista y
    `bloom-native emit --target kotlin-compose`. Rodeo: formas `VStack{}.background(.mutedFill).corner(.full)` y un estado vacío a
    mano (`ActivityMessage`); el compositor es `TextField` + `Button` circulares. Además, `ComposerIconButton` pide un icono como
    valor y no hay forma de escribir uno desde `.bloom` (`.sendPlane` da B0212).
19. **`.safeAreaInset(.bottom, view)` compila y falla en Gradle** (`No parameter with name 'safeAreaInset' found`) sobre `ScrollView`.
    Se resuelve con la toolbar de pantalla de Bloom (`.footer { … }.replacesBottomBar(false)`: sube sobre la barra de pestañas), que el
    renombrado a «toolbar» de Bloom cambiará de nombre.
20. **`ForEach(rowsFor(tab, rows)) { row in … }` no se dibuja en Kotlin** (`this expression as a view is not supported`), mientras que
    `for row in rowsFor(tab, rows) { … }` sí. Y un método con parámetro que escribe `@State` llamado desde `.onPress` da
    B0401 («written while the view draws»); escrito en el cierre, no.
21. **El DOM no dibuja** `Tabs`, `Avatar`, `EmptyView`, `.alignment`, `.replacesBottomBar`, `.toolbarLeading` ni `NavigationStack`
    (B0960 uno por uno): Activity, Gemies y Alia no tienen web desde el mismo `.bloom`.
22. **`bloom test` compila las vistas del módulo para el DOM**: un target de pruebas que depende de un módulo con `Avatar` falla con B0960.
    Rodeo: lógica en módulos `*Kit` sin vistas.
23. **Detalles del lenguaje que cuestan tiempo**: un `public init` en un `struct` de vista no existe («cannot find `self`»); una propiedad
    llamada `onPress` choca con el modificador (B0207); en una vista `String(localized:, locale:)` choca con el `locale` que el compilador
    pasa (B0207), así que los textos se buscan en funciones fuera de la vista; `.frame(width: 40)` solo admite tokens o constantes `Double`
    con nombre.
24. **Faltan iconos en Kotlin**: el set tiene 100 glifos; `robot2` (el de Gemies en la app RN) no está y se usa `group`.
25. **La versión de la app no se lee desde `.bloom`**: `APP_VERSION` es una copia que `scripts/check-version.sh` compara con `Package.bloom`.

**Fuera del primer hito (necesarios después)**

12. Bloom Updates (OTA nativo): la app RN usa Oxy Updates; la nativa no tiene OTA hasta que el VM de IR (ADR 0004 D4) exista.
13. Push (FCM): sin módulo nativo en Bloom.
14. WebView: sin nodo.
15. Voz y llamadas: sin LiveKit ni captura de audio.
16. WebSocket y SSE: `HTTP` de la std no tiene streaming ni socket.
17. Permisos en tiempo de ejecución (cámara, micrófono, contactos, calendario).

## CI

- `.github/workflows/native-purity.yml` (PR/push que toquen `packages/native/**` o el gate): pruebas sintéticas
  del gate, que `packages/native` no tenga JS ni `package.json`, y que los catálogos web estén al día. **No construye el
  APK**: Bloom no publica `bloom`/`bloom-native` (se compilan de las fuentes Rust), y el builder oficial no funciona
  (huecos 2 y 4). Lo que falta para construir en CI: (a) que Bloom cierre 2 y 4, o que CI use `build-android.sh` con
  `bloom`/`bloom-native` compilados en seldon; (b) JDK 17, Android SDK y Gradle 9.4.1 (ya están en seldon).
- **Enganche en `oxy/.github/workflows/android-release.yml`** (propuesta, no editado): en el paso «Build the signed AAB and
  APKs (Bloom)», tras `bunx --no-install bloomc build android --target native --store`, el AAB y las APK por ABI quedan en
  `.bloom/dist/android/`. Insertar, antes de «Archive the build on seldon»:

  ```bash
  if [ "$BUILDER" = bloom-native ] && [ -x "scripts/check-apk-purity.sh" ]; then
    for apk in "$out"/apk/release/app-*-release.apk "$out"/bundle/release/app-release.aab; do
      "$GITHUB_WORKSPACE/scripts/check-apk-purity.sh" "$apk"
    done
  fi
  ```

  El repo que llama (Gemies) aporta el script; el workflow reutilizable no debe fallar si no está. Con `app-dir:
  packages/native`, `builder: bloom-native`, `expect-package: ai.gemies.app`. El gate debería ser obligatorio para el
  `bloom-native` de cualquier app, y la propuesta es subir el script a oxy cuando se estabilice (hoy solo vive aquí).
  Antes, cambiar `--target native` (hueco 4) y comprobar que `play-track` no publica sobre `ai.gemies.app` hasta decidir
  el reemplazo.
