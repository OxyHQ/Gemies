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
- **Fixtures**: solo en `packages/native/Fixtures/` y solo con `scripts/build-fixtures.sh`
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

## Hito 3 (2026-12-04): el Bloom actualizado y sin rodeos; la sesión de Oxy preparada

Misma rama. Bloom `a60bf349` (rama `claude/toolbar-rename` de Bloom, ya con `origin/main`), compilado en
`.android-build/bloom-toolchain/a60bf349-target/release` (`bloom`, `bloom-native`, `--locked`).

**Rodeos que se quitan** (todos eran de los hitos 1 y 2; cada uno apuntaba a un hueco de Bloom que ya está cerrado):

| Rodeo | Qué lo sustituye |
|---|---|
| `Native/android/GemiesAppearance.kt` (50 líneas de Kotlin) | `.colorPreset(prefs.colorPreset).colorScope(prefs.colorScope)` en la raíz de `App`; Bloom pone también los iconos de las barras del sistema |
| `sed` sobre `MainActivity.kt` (y que el script fallara si Bloom la cambiaba) | nada: la actividad generada no se toca |
| `emit --std JSON,Storage` y sustituir las fuentes Kotlin del proyecto | `bloom build android` enlaza los módulos de la std que se importan (`Storage`) |
| `build-android.sh` entero | `bloom build android --target native [--release]`; solo queda `scripts/build-fixtures.sh` (el APK de capturas) |
| Botón de volver propio (`.toolbarLeading { Button(Icon(.arrowLeft)) … }`) | una pantalla apilada dibuja Back sola y el gesto predictivo del stack va con ella; la pantalla solo pone `.backLabel(...)` (nombre accesible). No uso `.onBack { dismiss() }`: haría lo mismo que el valor por defecto |
| `.footer { … }` | `.bottomToolbar { … }` (más `.replacesBottomBar(false)`, que sigue existiendo, para que la barra de pestañas siga debajo) |
| Enlace simbólico `node_modules` para la web | nada; ver «el hueco 5 sigue abierto» más abajo |

**Lo que no se pudo quitar**: los hápticos apagados. La preferencia necesitaba `NoHaptics` en `LocalHapticFeedback`,
y eso exige envolver la composición, es decir, reescribir `MainActivity` o tener un modificador `.haptics` que Bloom
aún no tiene. No hay otra forma sin truco (probé: `LocalHapticFeedback` de Compose llama a
`view.performHapticFeedback` del `ComposeView`, y la actividad generada no da acceso a él; lo que sí se puede hacer con una
`extern native` y `ActivityLifecycleCallbacks` es fijar `isHapticFeedbackEnabled` en cada vista del árbol, y eso es un truco).
Decisión tomada: **la fila de hápticos no se dibuja en Ajustes** (un interruptor que no hace nada es peor que no tenerlo);
`Preferences` conserva el valor y la clave (`haptics`), y las cadenas `settings.haptics.*` siguen en los catálogos, para
cuando exista `.haptics(Bool)`: entonces basta `.haptics(prefs.haptics)` en la raíz y volver a poner la fila.
**Necesita al dueño**: si prefiere conservar la fila con un Kotlin mínimo, hay que aceptar la reescritura de
`MainActivity` (descartada en el encargo) o esperar al modificador.

**Kotlin escrito a mano, lista final: ninguno.** `packages/native` es solo `.bloom`, `Package.bloom`, recursos y scripts de shell.

**Resultados** (todo con `bloom build android --target native --release`, firmado con la clave debug de la máquina):

- Puerta de pureza: `scripts/check-apk-purity.sh` en verde, 1,70 MiB (1 783 742 bytes, universal, 4 ABI), un dex, un solo `.so`
  permitido (`libandroidx.graphics.path.so`, ×4 por ABI). Tope 15 MiB.
- `bloom check`: 0 errores, 0 avisos; `bloom test`: 17 pruebas en verde; `bloom fmt --check` limpio;
  `check-version.sh` y `gen-web-catalogs.sh --check` en verde; `check-fixtures-absent.sh`: el APK de release no lleva fixtures
  y el de fixtures sí (como debe).
- Web: `bloom build web --renderer dom --release --view Settings/GeneralSettingsPage` sigue saliendo (45,7 KiB de `entry.js`,
  14,9 KiB gzip, 62 KiB de CSS, sin `react`); ver el hueco 5.
- Capturas en `/Users/nate/Developer/OxyHQ/.android-build/gemies-bloom/claude-check/native/shots/v3/` (**emulador API 35, no el
  Pixel**: el Pixel estaba bloqueado con huella cuando fui a abrir la app, y no tengo cómo desbloquearlo; instalé encima el APK
  final con `adb install -r`, nada más): las tres pestañas y Ajustes en oscuro (`01`-`04`) y en claro (`06`-`09`), la hoja de
  apariencia (`05`), la de color (`12`), «Azul» persistido tras `force-stop` (`14`).
- Atrás predictivo real (gesto desde el borde con `input swipe` lento, emulador): `10-predictive-back-mid.png` muestra Ajustes
  desplazándose sobre Alia con el icono de atrás del sistema; `11` es el resultado, de vuelta en Alia y sin salir de la app.
- Persistencia de ajustes: apariencia Claro y color Azul sobrevivieron a `force-stop` y a reinstalar encima (`14`).
- Fluidez (jank): **no medida** en este hito; el Pixel no estaba disponible y las cifras de un emulador no valen. Las del hito 2
  (1,74 % con jank, p99 18 ms) eran de otra compilación.
- No verificado: hápticos (no hay forma de observarlos), el Pixel con esta compilación, iOS.

## Decisiones

- **Id**: el nativo sustituirá a `ai.gemies.app` con el mismo id. Mientras tanto el test es
  `ai.gemies.app.nativedev` (en `Package.bloom`), que convive con `ai.gemies.app.dev` (RN). Al sustituir:
  cambiar `id`, y poner `version`/`build` con la regla de oxy (`build = major·10⁶ + minor·10³ + patch`),
  por encima de todo versionCode que Play tenga (la app RN va por 1.1.0 = 1001000); el 2.0.0 sería el
  siguiente razonable. Requiere confirmar la clave de firma del ecosistema (la de `android-release.yml`).
- **Rutas sin migrar abren la web** (`gemies.ai`): `ComingScreen` («Abrir en gemies.ai»), como el de Mention.
  Las rutas de `Route` ya siguen los paths de la web (`/c/<id>`, `/gemies`, `/skills`, `/subscribe`,
  `/shared/<token>`), y el esquema `gemies://` abre la ruta.
- **Sesión de Oxy**: rebanada 3, preparada y bloqueada por Bloom (ver «Sesión de Oxy» más abajo). Hasta entonces la app no
  inicia sesión; el manifiesto ya declara los permisos y consultas, pero no `declaredPermissions` (más abajo).
- **Prioridad**: Android y web. iOS/OxyOS después; el `.bloom` ya declara `.iOS(17)` pero no se ha construido.
- **Nombres**: «toolbar» (`.toolbarLeading`), nada de header/footer en el código propio.
- **Sin JavaScript en `packages/native`**: ni `package.json` ni fuentes JS/TS ni enlaces a `node_modules`. Lo vigila el workflow
  `native-purity.yml`.
- **Nada de rodeos**: lo que Bloom no soporta bien se documenta como hueco con su reproducción mínima y no se rodea (ni `sed` sobre
  lo generado, ni reescribir `MainActivity.kt`, ni enlaces simbólicos, ni copias de versiones).

## Qué hay en `packages/native`

- `Package.bloom`: `.app` (Gemies, `ai.gemies.app.nativedev`, 0.1.0, build 1000, esquema `gemies`, permisos y consultas de la
  sesión de Oxy), los módulos (`Activity`, `Alia`, `Catalog`, `Session`, `Settings` y sus `*Kit`) y las pruebas.
- `Sources/Gemies/App.bloom`: `NavigationStack` con las pestañas y `Route` (alia, gemies, activity, settings y las rutas pendientes),
  y el tema de la app (`.colorPreset`/`.colorScope`). `Screens.bloom`: `ComingScreen`, `GeneralSettingsScreen`.
- `Sources/Settings`: `Preferences` (`@Observable`, `Preferences.shared`), `GeneralSettings`,
  `PreferenceStorage.native.bloom` (`KeyValueStore`, SQLite) y `PreferenceStorage.bloom` (en memoria, la del
  build DOM), `GeneralSettingsPage` (raíz web), `WebCatalogs.bloom` (generado).
- `Resources/Localizable/{en,es}.json`: cadenas (las claves de ajustes son las de `settings.*` de la app RN).
- Tema y fuentes: las de Bloom; el preset (`gemies` y otros nueve) y el esquema (claro/oscuro/sistema) son valores de `Preferences`. Layout
  adaptativo: una columna con `.frame(maxWidth:)` que se centra en pantallas anchas.
- Atrás predictivo: el de `NavigationStack` de Bloom (`PredictiveBackHandler`); verificado en el Pixel en el hito 2 y en el emulador en el 3.
- Tests: `bloom test` (17 pruebas: `Preferences`, saludo, filtros y contadores de Activity, agrupación de gemies, `Codable`).

### Kotlin escrito a mano

Ninguno (desde el hito 3). Hasta el hito 2 hubo un archivo, `GemiesAppearance.kt`, que daba el tema a `BloomThemeProvider`,
las barras del sistema y los hápticos; el tema y las barras son ahora `.colorPreset`/`.colorScope` en `App.bloom`. Los hápticos
apagados volverán con el modificador `.haptics` de Bloom (que no existe todavía; ver el hito 3): hasta entonces no hay fila.

## Cómo se construye

```bash
# Bloom a60bf349 (o posterior): bloom y bloom-native en PATH; JDK 17+, Android SDK, Gradle 9.4.1 ($BLOOM_GRADLE o $GRADLE_HOME)
cd packages/native
bloom check && bloom test
bloom build android --target native --release      # → .bloom/dist/android/Gemies.apk (universal)
../../scripts/check-apk-purity.sh .bloom/dist/android/Gemies.apk
scripts/build-web.sh                                # → .bloom/dist/web/ (ver el hueco 5)
scripts/build-fixtures.sh                           # → .bloom/dist/android/Gemies-fixtures.apk (solo para mirar)
```

Es el flujo oficial, sin añadidos. Firma de un `--release` local: sin `BLOOM_ANDROID_KEYSTORE` Bloom crea una clave propia de la
app en `~/.bloom/keystores/<id>.keystore`; para instalar encima de una compilación firmada con la clave debug de la máquina,
`BLOOM_ANDROID_KEYSTORE=$HOME/.android/debug.keystore BLOOM_ANDROID_KEYSTORE_PASSWORD=android BLOOM_ANDROID_KEY_ALIAS=androiddebugkey`.
El APK de tienda es `bloom build android --target native --store`.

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

## Sesión de Oxy (rebanada 3): preparada, bloqueada por Bloom

Código nativo de la sesión (solo lectura): oxy, rama `claude/oxy-bloom-native` (`packages/core/bloom`: `OxyCore`,
`OxyDeviceSession`; `packages/core/bloom-android`: `OxyHost` con `OxyNativeHost`/`OxyHostAccount` y la `extern native`
`OxyPlatform`; `packages/services/bloom`: `OxyAccountUI` con `AccountFlow`; auditoría `docs/auth/bloom-native-migration.md`,
huecos `docs/auth/bloom-native-gaps.md`).

**Estado: no está conectada.** `packages/native` sigue sin importar nada de Oxy y sin iniciar sesión (los tres estados «sesión
cerrada» de Alia, Gemies y Activity siguen siendo los de siempre). Lo que está hecho: el manifiesto (permisos y consultas, abajo),
y el diseño del flujo, que **se compiló y se ejecutó fuera del repositorio** (montaje de prueba en `/tmp`, no committeado)
para no escribir aquí código que nunca ha pasado por el compilador. Lo que bloquea, por orden:

### 1. G3: importar un paquete por ruta (sigue sin implementar en `a60bf349`)

```
// Package.bloom (de packages/native)
dependencies: [.package("OxyCore", path: "<oxy>/packages/core/bloom")],
targets: [.app("Gemies", dependencies: ["OxyCore", …])]
// Sources/…/X.bloom:  import OxyCore

$ bloom check            # igual con `bloom build android --target native`
error[B0801]: no module `OxyCore`
  | import OxyCore
  |        ^^^^^^^ not a target of this package or a package it depends on
  help: declare it in Package.bloom: `.module("OxyCore")` with its files in Sources/OxyCore/
```

(Comprobado con una ruta absoluta en un paquete mínimo de `/tmp`; `.package(name, path:)` se parsea, `Requirement::Path` existe, pero ningún
resolvedor de importaciones lo lee: Bloom `docs/native-gaps-2026-12-04.md`, «G3».) No lo rodeo. Para que conste lo que **no** hago:
`.module("OxyCore", path: "<oxy>/…/Sources/OxyCore")` sí pasa `bloom check` (12 archivos, 0 errores), pero es alias de fuentes de otro
repositorio, sin versión ni dependencia declarada, y aun así `OxyAccountUI` y `OxyCore` declaran los mismos tipos (`B0807`).

### 2. Dos huecos más, que aparecen en cuanto se monta el paquete

- **El host de Android de oxy no es un paquete importable.** `OxyHost` (`OxyNativeHost`, `OxyHostAccount`) y la `extern native`
  `OxyPlatform` viven en `packages/core/bloom-android`, que no tiene `Package.bloom` (oxy: «a `.native` target stops the TypeScript
  library build», G2; su `conformance/run.sh` monta un paquete temporal). Aunque G3 funcionara, no hay nada que importar para el host.
- **`bloom build android --target native` no enlaza `Concurrency`** (`Task`). `OxyCore` usa `Task.run`/`Task<T>`, que son del preludio
  y no se importan, y el enlazado de la std de `bloom build android` sigue los `import`; `import Concurrency` da `B0801` (no es un módulo
  importable). Reproducción mínima (paquete de un solo archivo, sin Oxy):

  ```
  public func slow() async -> Int { 1 }
  public final class Holder {
    var running: Task<Int>? = none
    public func go() async -> Int {
      let t = Task.run { _ in await slow() }
      running = t
      do { return try await t.value() } catch { return 0 }
    }
  }
  public struct App: View { private let holder = Holder()  public var body: some View { Text("x").task { _ = await holder.go() } } }

  $ bloom check                                  # 0 errores
  $ bloom build android --target native          # Gradle:
  e: …/App.kt:17:16 Unresolved reference 'Task'.
  e: …/App.kt:20:13 Unresolved reference 'Task__run'.
  ```

  (`bloom-native emit --std Concurrency,…` sí lo enlaza: lo usa `conformance/run.sh` de oxy.)

### 3. Lo que ocurre con todo montado (experimento, nada de esto está en el repo)

Montaje en `/tmp` como el `run.sh` de oxy: `OxyCore`, `OxyDeviceSession`, `OxyHost`, `OxyAccountUI` (sin su `SignInService.bloom` y con
`import OxyCore`, como dice oxy que quedará) y `OxyPlatform` junto a `packages/native`; un `Session` nuevo (abajo). Resultados:

- `bloom check`: 0 errores (1 aviso B0602 de la `extern native`, el mismo que oxy).
- `bloom build android --target native`: falla con los 16 errores de `Task` de arriba (todos en `OxyCore`: `Credentials.kt`, `Session.kt`).
- Enlazando `Concurrency` a mano **solo para ver qué más fallaba** (`bloom-native emit --std Concurrency,Core,Time,URL,JSON,HTTP,Storage,Logger,Localization`,
  que es el rodeo que he prohibido en el repo): Gradle compila y firma el APK, 1,73 MiB, `check-apk-purity.sh` en verde, manifiesto
  con los permisos y las seis consultas. Es decir: tras G3, la falta de paquete del host y el enlazado de `Concurrency`, no hay más huecos
  conocidos en el camino.
- Emulador API 35 (sin Commons, sin sesión), ese APK de prueba: arranca sin fallo, queda en «sesión cerrada» (`AccountPhase.signedOut`);
  al tocar «Sign in» `AccountFlow.signInWithOxy()` devuelve `.unavailable` y deja `commonsMissing = true`; logcat:
  `E ActivityThread: Failed to find provider info for so.oxy.commons.identity` (y `.dev.identity`), que es la consulta al provider.
  Captura: `shots/v3/exp-activity-after-signin.png` (el mensaje «EXPERIMENT» lo puse yo para ver el estado; no existe en el repo).
- **No** se probó: ningún inicio de sesión real, el provider de Commons, el Keystore con credencial, la red.

### 4. Diseño declarativo para activarlo (verificado en el montaje de arriba)

`Package.bloom`: dependencias `.package("OxyCore", path: …)`, `OxyDeviceSession`, `OxyHost` (cuando el host sea un paquete) y `OxyAccountUI`; el módulo
`Session` pasa a depender de ellos; `.app(…)` ya declara `Session`.

`Sources/Session/Session.bloom` (hoy `signedIn` es siempre falso; la API que leen las pantallas, `Session.shared.signedIn`, no cambia):

```swift
import OxyAccountUI
import OxyCore
import OxyHost

@Observable
public final class Session {
  public static let shared = Session()
  /// El modelo de cuenta que dibujan las pantallas: fase, perfil, error, `commonsMissing`.
  public let flow: AccountFlow

  public init() {
    let host = OxyNativeHost(clock: { Date.now.millisecondsSince1970 })   // apiURL: "https://api.oxy.so" por defecto
    self.flow = AccountFlow(host: OxyHostAccount(host: host))
  }

  public var signedIn: Bool { flow.isSignedIn }
  public func start() async { await flow.start() }
  public func signIn() async { await flow.signInWithOxy() }
  public func signOut() async { await flow.signOut() }
}
```

(Sin `@MainActor` en la clase: las pruebas de `Alia`/`Activity`/`Catalog` leen `Session.shared.signedIn` fuera del actor principal, B0404.)

- **Arranque**: `.task { await Session.shared.start() }` en la raíz de `App` (`OxyHostAccount.resume()` hace el arranque en frío de
  `OxyNativeHost`: credencial propia del Keystore, luego la sesión compartida del dispositivo; nunca inicia sesión sola).
- **Estado de sesión**: `Session.shared.flow.phase` es `.resolving` (esqueleto de Bloom, nunca un spinner), `.signedOut` o `.signedIn(id)`.
- **«Sign in with Oxy»**: el botón de los tres estados «sesión cerrada» llama a `Session.shared.signIn()` (hoy abre gemies.ai en el
  navegador, `Session.signInURL`, que desaparece). Ojo: **no abre la interfaz de Commons**: es una llamada al `ContentProvider`
  `so.oxy.commons[.dev].identity` (Commons firma un desafío del servidor, `POST /auth/challenge` y `/auth/verify`). Si Commons no está,
  no tiene identidad o rechaza a la app, `flow.commonsMissing` pasa a `true` y la pantalla ofrece «Get Commons» (abrir su ficha de la tienda
  con `openURL`) o, más adelante, el correo (`SignInFlow`). Las cadenas son las del catálogo de Oxy: `accountSwitcher.signInWithOxy`,
  `accountSwitcher.continueWithOxy`, `accountSwitcher.getCommons`, `accountSwitcher.commonsNotInstalled`, `common.actions.signOut`,
  `common.errors.signOutFailed`, `signin.errors.*`; habrá que copiarlas a `Resources/Localizable/{en,es}.json`.
- **Perfil y cerrar sesión**: `flow.profile` (`AccountProfile`: `id`, `username`, `displayName`, `avatarUrl`; ya leído de `GET /users/me`) en una
  sección «Cuenta» de Ajustes (encima de «App»), y `Session.shared.signOut()` en una fila destructiva; `flow.error` (un `FlowMessage { key, args }`
  que se traduce con el catálogo) y `flow.pending` mientras corre. Esa sección va en `GeneralSettings`, que hoy no depende de `Session`
  (y no puede, en la web: ver el hueco 10); iría en un módulo propio o con `nativeExclude`.

Contrato exacto de `AccountFlow` (`OxyAccountUI`, `AccountFlow.bloom`):

```swift
public protocol AccountHost {
  func resume() async -> String?                       // id de la cuenta, o none; nunca inicia sesión
  func signInWithOxy() async -> AccountOutcome         // .done | .unavailable | .failed(code?, status, retryAfter?)
  func profile() async -> AccountProfile?
  func accounts() async -> [AccountOption]             // hoy [] en Android (el selector queda oculto)
  func switchTo(_ accountId: String) async -> AccountOutcome   // hoy .unavailable
  func signOut() async -> Bool
}
@Observable public final class AccountFlow {
  public private(set) var phase: AccountPhase          // .resolving | .signedOut | .signedIn(String)
  public private(set) var profile: AccountProfile?
  public private(set) var accounts: [AccountOption]
  public private(set) var pending: Bool
  public private(set) var error: FlowMessage?
  public private(set) var commonsMissing: Bool
  public private(set) var rateLimitSeconds: Int        // la cuenta atrás de un 429; se descuenta con tick() cada segundo
  public var blocked: Bool                             // pending || rateLimitSeconds > 0
  public var isSignedIn: Bool
  public init(host: AccountHost)
  public func tick(); public func start() async
  public func signInWithOxy() async; public func switchTo(_ accountId: String) async; public func signOut() async
}
```

`OxyHostAccount(host: OxyNativeHost)` es el `AccountHost` de Android. Primer contrato entre productos Oxy que toca la app (AGENTS.md):
**pedir confirmación** antes de activarlo.

### 5. Manifiesto (hecho en `Package.bloom`)

`permissions:` `so.oxy.permission.IDENTITY` y `so.oxy.permission.DEVICE_SESSION`; `queries:` seis `<provider>`:
`so.oxy.commons.identity`, `so.oxy.commons.dev.identity`, `so.oxy.commons.devicesession`, `so.oxy.commons.dev.devicesession`,
`so.oxy.accounts.devicesession`, `so.oxy.accounts.dev.devicesession` (los valores de `withOxySharedPermissions` y de `HOST_AUTHORITIES`
de `OxyDeviceSessionModule.kt`). Comprobado en el APK con `aapt2 dump xmltree`. **Falta a propósito `declaredPermissions:`**: cada app de Oxy las
declara, pero una declaración bajo otra clave no se instala junto a Commons (`INSTALL_FAILED_DUPLICATE_PERMISSION`) y es exactamente el
incidente que cuenta `docs/android-signing-and-app-scaffolding.md` de oxy; el id de pruebas no lleva la clave del ecosistema. Con
`declaredPermissions` en un paquete de prueba, `bloom build android --target native --generate` escribe los dos `<permission …
android:protectionLevel="signature" />` y `--store` sin `BLOOM_ANDROID_CERT_SHA256` se rechaza antes de Gradle con
«this app declares permissions … a store release must name the certificate it is signed with».

### 6. Por qué el Pixel rechazará al llamante (esperado) y cómo firmar para probar

Dos comprobaciones distintas en el provider (`OxyCallerPolicy.kt`, `services/android`; la de Commons es idéntica):

1. **El paquete tiene que estar en `OXY_PACKAGES`**: están `ai.gemies.app` y `ai.gemies.app.dev`; **`ai.gemies.app.nativedev` no está**, así
   que aunque se firmara bien lo rechazaría. Una prueba real necesita que la app se instale con uno de esos ids, o añadir
   `ai.gemies.app.nativedev` a las dos listas (la de `@oxy.so/services` y la de Commons): es un cambio de contrato, no lo hago.
2. **El certificado tiene que ser el del ecosistema** (SHA-256 `b8ab3746466ce4569d7a6a0ffa1eed91bc375174d503613987ca09cb33d6a58d`, según
   `docs/android-signing-and-app-scaffolding.md`), y el permiso `signature` solo se concede entre apps con ese certificado.

Hoy, en el Pixel (Commons 1.4.0 instalado), la app firmada con la clave debug no recibe los permisos de firma: `ContentResolver.call`
lanza `SecurityException` (deducido del código de `OxyPlatform` y de cómo Android protege un provider con permiso de firma; **no lo he observado**: no puedo iniciar sesión ni desbloquear el Pixel), `OxyPlatform` lo devuelve como `failed:SecurityException`, el puerto lo trata como «no disponible» y la pantalla mostraría
«Commons no está instalado» aunque lo esté (el motivo real solo está en el registro). Es esperado y conviene saberlo.

Cómo firmar para probar (solo descripción; no he tocado claves ni secretos):

1. Cambiar `id` de `Package.bloom` a `ai.gemies.app.dev` (instalarlo **sustituye** la app RN de desarrollo con ese id) o añadir el id nuevo a las listas.
2. Compilar con la clave del ecosistema: `BLOOM_ANDROID_KEYSTORE=<keystore del ecosistema> BLOOM_ANDROID_KEYSTORE_PASSWORD=… BLOOM_ANDROID_KEY_ALIAS=oxy` y,
   para que Bloom lo compruebe, `BLOOM_ANDROID_CERT_SHA256=<el SHA-256 de arriba>` con `--store` (la clave está fuera de línea y en la máquina de
   compilación de seldon; en el portátil, solo si ya hay una copia).
3. Añadir `declaredPermissions:` a `Package.bloom` (con esa clave sí se puede) y comprobar con `adb shell dumpsys package <id>` que los dos permisos
   de firma quedan concedidos.
4. Nunca desinstalar ni limpiar Commons en un dispositivo con identidad real (oxy, `AGENTS.md` y `docs/engineering/platform-features.md`).

**Cuando el dueño pruebe el inicio de sesión real**, lo que debería ver: Activity/Gemies/Alia pasan de «sesión cerrada» al estado con sesión tras
«Sign in with Oxy»; si no lo hacen, `adb logcat` y `dumpsys package <id>` dicen cuál de las tres cosas falla (id fuera de la lista, certificado, `<queries>`).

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
| `expo-haptics` | hápticos | material de Bloom (haptic de pulsación) | hápticos de pulsación hechos; el interruptor de apagarlos espera a `.haptics` de Bloom |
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

**Estado con Bloom `a60bf349`** (el resto de esta sección conserva el texto original, escrito contra `ce354145`; las reproducciones de lo cerrado ya no fallan):

| Hueco | Estado | Cómo se comprobó |
|---|---|---|
| 1 tema de toda la app | **cerrado**, salvo hápticos (26) | `.colorPreset`/`.colorScope` en `App`; compilado, instalado y capturado en claro y oscuro con tres presets |
| 2 `Storage` sin enlazar | **cerrado** | `bloom build android --target native` enlaza `KeyValueStore`; los ajustes persisten |
| 3 `MainActivity` no personalizable | **cerrado** (ya no hace falta tocarla); sigue faltando `.haptics` (26) | sin `sed` ni Kotlin propio |
| 4 `--target native` | **cerrado** (`--release` probado; `--store` completo no lo ejecuté, solo su rechazo sin `BLOOM_ANDROID_CERT_SHA256`) | |
| 5 `@oxy.so/bloom-language/text` | **abierto** | ver abajo |
| 6, 7, 9, 11 | abiertos según las notas de Bloom; no los he vuelto a reproducir | |
| 8 `.onBack` roba el gesto | **cerrado**; además la pantalla apilada dibuja Back sola | gesto desde el borde en el emulador (`shots/v3/10`, `11`) |
| 10 el DOM no dibuja `.colorPreset`… | **abierto**: `bloom build web --renderer dom --view Settings/GeneralSettingsPage` con `.colorPreset(prefs.colorPreset).colorScope(prefs.colorScope)` en la página: `.colorScope` `not drawn by the DOM renderer` | |
| 12-17, 18, 20-25 | sin cambios / no los he vuelto a probar | |
| 19 `.safeAreaInset` | ya no hace falta: la toolbar inferior (`.bottomToolbar`) es el camino | |

Nuevos (hito 3):

26. **No hay `.haptics(Bool)`** (nombre propuesto): nada en `.bloom` puede decir que el dispositivo no vibre; la actividad generada no se
    puede envolver para dar un `LocalHapticFeedback` sin vibración. Reproducción: no hay API que escribir; el efecto de `Preferences.haptics = false` es
    nulo. Bloom ya lo tiene anotado (`docs/native-gaps-2026-12-04.md`, «Haptics off from the declaration»).
27. **G3, importar un paquete por ruta**: ver «Sesión de Oxy», apartado 1 (comando y error exactos).
28. **`bloom build android` no enlaza `Concurrency`** (`Task`): apartado 2 de «Sesión de Oxy» (reproducción mínima y errores de Gradle).
29. **El host de Android de oxy (`OxyHost`, `OxyPlatform`) no es un paquete**: apartado 2 de «Sesión de Oxy» (de oxy, no de Bloom, con G2/G3 detrás).

**Hueco 5 sigue abierto** (comando y error, en el paquete fuera de este repositorio, sin `node_modules` por encima):
`cp -R packages/native /tmp/x && cd /tmp/x && bloom build web --renderer dom --release --view Settings/GeneralSettingsPage` →
`error: Could not resolve: "@oxy.so/bloom-language/text". Maybe you need to "bun install"?  at …/.bloom/build-dom/.bloom/std/Bloom/Core.bloom.ts:1:51`.
Dentro de este checkout el build sale porque `/Users/nate/Developer/OxyHQ/Gemies/node_modules` (el del monorepo) está por encima: no es una solución,
es una coincidencia de dónde está el árbol de trabajo; en CI o en una copia fallará.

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
  APK**: Bloom no publica `bloom`/`bloom-native` (se compilan de las fuentes Rust). Con `a60bf349` el builder oficial ya
  construye la app (huecos 2 y 4 cerrados). Lo que falta para construir en CI: (a) que `bloom`/`bloom-native` de esa versión
  estén en seldon; (b) JDK 17, Android SDK y Gradle 9.4.1 (ya están en seldon).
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
  `--target native` ya existe (hueco 4 cerrado); falta comprobar que `play-track` no publica sobre `ai.gemies.app` hasta decidir
  el reemplazo.
