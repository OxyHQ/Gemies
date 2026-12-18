# Gemies nativo: sin React Native, sin JavaScript

Programa de migración del host de Gemies a Bloom nativo (Bloom ADR 0004, fase N-P3). Este documento
es el estado, las decisiones, el plan de rebanadas, el inventario de lo que depende de Expo/React
Native y los huecos de Bloom que hay que cerrar.

> La matriz completa de paridad con la app Expo (rutas, funciones, módulos `expo-*`, backlog por olas y huecos de Bloom por
> código original) la genera y comprueba un script: [`native-parity.md`](./native-parity.md) dice cómo leerla y dónde sale. Este documento sigue siendo
> el diario y la lista numerada de huecos.

> **Forma de la app (2026-12-08, ADR 0012 de Bloom).** `packages/native` ya no tiene `Package.bloom`, `Sources/` ni `Tests/`:
> `bloom.json` dice la app y sus dependencias externas, `app/` son las pantallas (rutas por archivo; el enum `Route` lo escribe Bloom
> en el módulo `Routes`), `components/`, `lib/` y `state/` son los módulos (una carpeta, un módulo; sus pruebas `*.test.bloom` al lado),
> `assets/` las fuentes e imágenes y `locales/` las cadenas. `GemiesApp` (`packages/app/bloom`) se fundió en `components/`. Los
> fixtures de capturas y el stub de la tienda se fueron: Bloom no tiene variantes de build. Las rutas antiguas de este diario
> (`Sources/<Módulo>`) son las de su fecha.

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

## Hito 3 (2026-12-04 y 05): el Bloom actualizado y sin rodeos; la sesión de Oxy conectada

Misma rama. La primera parte (hasta «Resultados») es con Bloom `a60bf349` (rama `claude/toolbar-rename` de Bloom, ya con `origin/main`), compilado en
`.android-build/bloom-toolchain/a60bf349-target/release` (`bloom`, `bloom-native`, `--locked`).

**Rodeos que se quitan** (todos eran de los hitos 1 y 2; cada uno apuntaba a un hueco de Bloom que ya está cerrado):

| Rodeo | Qué lo sustituye |
|---|---|
| `Native/android/GemiesAppearance.kt` (50 líneas de Kotlin) | `.colorPreset(prefs.colorPreset).colorScope(prefs.colorScope)` en la raíz de `App`; Bloom pone también los iconos de las barras del sistema |
| `sed` sobre `MainActivity.kt` (y que el script fallara si Bloom la cambiaba) | nada: la actividad generada no se toca |
| `emit --std JSON,Storage` y sustituir las fuentes Kotlin del proyecto | `bloom build android` enlaza los módulos de la std que se importan (`Storage`) |
| `build-android.sh` entero | `bloom build android --target native [--release]`; solo queda `scripts/build-fixtures.sh` (el APK de capturas) |
| Botón de volver propio (`.toolbarLeading { Button(Icon(.arrowLeft)) … }`) | una pantalla apilada dibuja Back sola y el gesto predictivo del stack va con ella; la pantalla solo pone `.backLabel(...)` (nombre accesible). No uso `.onBack { dismiss() }`: haría lo mismo que el valor por defecto |
| `.footer { … }` | `.bottomToolbar { … }` (con `{ tabs: true }` para que la barra de pestañas siga debajo; `.replacesBottomBar()` está obsoleto, Bloom #2066) |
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

## Hito 4 (2026-12-05): lo reutilizable, la capa de datos y el chat

Bloom `9653eaabf` (rama `claude/toolbar-rename`, commiteado: G3, `Concurrency`, `ForEach` en vistas Kotlin), compilado en
`.android-build/bloom-toolchain/9653eaabf-target/release`. Rebanadas 1 y 2 del encargo; el resto (Gemies, Ajustes, Skills y
Facturación, Activity con datos, horizontal) sigue por hacer.

### Qué se puede reutilizar y qué no (evaluado)

El «53k líneas del SDK» y los «35k de la app» son TypeScript. Lo que ya es `.bloom` es mucho menos: **1 017 líneas en
`packages/sdk/bloom`**, ~1 360 en `packages/app/bloom` y `packages/app/src/features/*/ui/*.bloom` (los de las islas de React Native).
Las interfaces del chat (burbujas, markdown, llamadas a herramientas, adjuntos con su aspecto) **son TSX, no `.bloom`**.

| Módulo | Qué es | ¿Se importa tal cual? |
|---|---|---|
| SDK `ChatTimeline` | lógica pura: ventana de mensajes, saltos de día (`visitDateBreaks`), mensajes que llegan, índices | **Sí, por ruta.** Usado: `visitDateBreaks` |
| SDK `MessageBubbleGroup` | `deliveredBubbleTexts` (corta una respuesta en burbujas por U+2029) y la vista del grupo | **Sí.** Usado: `deliveredBubbleTexts` |
| SDK `ChatTranscript` | la etiqueta del día (píldora de cristal) | **Sí.** Usado |
| SDK `ComposerSuggestions`, `WelcomeDeck` (`WelcomeHeading/Summary/Detail`), `GroupWelcome`, `ChatAttachments` (contacto, ubicación, encuesta), `Questions`, `GemieCallBody`, `ExchangePresentation` | trozos de vista pensados como islas dentro de pantallas de RN: reciben colores y cierres del anfitrión | **Se importan y compilan a Kotlin** (comprobado con `bloom build android --generate`); aún no usados: sus datos (sugerencias, preguntas, adjuntos) vienen de la capa de datos con sesión |
| SDK `AliaSheet*`, `AliaLauncher`, `AliaCaption`, `AliaNativeControl` | la hoja de «Pregúntale a Alia» de RN | No: son de la superficie de RN. En esta rama aún llevan los nombres viejos (`Header`), así que `bloom-native emit` (carga todo el paquete) falla con `B0202 cannot find Header`; `bloom build android` solo carga lo que se importa y funciona |
| app `GemiesService` | `GET /agents` y el cuerpo de un turno | Reescrito como `Api` (más modelos); su `sendGemiesTurn` delega en el transporte de Oxy de RN |
| app `Notifications` (`NotificationsFeed`) | Activity de Mention, con `VirtualList` | No hace falta: Activity nativa ya está (hito 2) con la misma anatomía |
| app `features/settings/ui/*.bloom` (General, Memoria, Personalización, Proactivo, Modelos locales), `connections/ui/Devices*.bloom` | filas de Ajustes que reciben datos por props | Sin evaluar a fondo: es la rebanada 4 |

El paquete del SDK se llama `Gemies`, igual que esta app, y Bloom lo rechaza (`B0813 Gemies is also a package dependency`): aquí es
`.package("GemiesSDK", path: "../sdk/bloom")` (la etiqueta es libre). La ruta `../sdk/bloom` es del mismo repositorio, así que se resuelve en
cualquier worktree (a diferencia de la de oxy). **No se ha copiado nada.** Si más adelante la rama de integración (los renombres a «toolbar» del SDK, `a36faa403`…`8eca53ec2`)
entra, el SDK de esta rama cambia con ella sin tocar nada aquí.

### Capa de datos (`Sources/Api`, 9 pruebas)

- Modelos `Codable` de lo público y lo autenticado: gemies (`GET /agents`), skills, planes (`/billing/plans`), conversación compartida (`/v1/shared/:token`),
  conversaciones y mensajes, notificaciones. Escritos desde las rutas de `packages/api` y desde respuestas reales de los puntos públicos
  (`https://api.gemies.ai/agents`, `/skills`, `/billing/plans`); campos opcionales y los desconocidos se ignoran. `content` de un mensaje es texto o lista de partes: `messageText`.
- `GemiesAPI` (lecturas públicas con `HTTPClient`) y `AuthedAPI` (lecturas con sesión sobre una función `fetch` que da `Session`, con `authenticatedGet` de `OxyHost` y el `baseURL` de
  `api.gemies.ai`); el módulo no sabe nada de Oxy y compila para la web y las pruebas.
- `SSEParser` y `ChatStreamState`: leen el flujo de un turno (`id:` numerados, trozos cortados a mitad de línea, separador de burbujas U+2029, `[DONE]`, error tipado). Probados con un turno grabado
  partido en trozos de 17 bytes. **Nada los llama**: ver el hueco 35.
- Probado contra la API real (emulador con red): `gemies://shared/<43 caracteres>` hace `GET /v1/shared/<token>` y la API responde `404` (`{"error":"Shared conversation not found"}`); la
  pantalla distingue el 404 («Este enlace ya no funciona») del fallo de red («No se pudo leer la conversación»; `shots/v5/04`, `05`). Un enlace compartido real no lo tengo (haría falta crearlo con una cuenta).

### Chat (`ChatKit`, `ChatRows`, `Chat`)

- `/chat/<id>` (`ChatScreen`): con sesión lee `GET /conversations/:id`; sin sesión, la tarjeta «Inicia sesión para leer tus conversaciones» (`shots/v5/07`). `gemies://shared/<token>` es la pantalla pública
  de solo lectura. La pestaña Alia muestra el hilo si hay conversación y el saludo si no.
- Hilo: `VirtualList` (virtualizado), abre en la línea más nueva (`scrollPosition`), etiquetas de día del SDK, respuestas cortadas en burbujas por `deliveredBubbleTexts`, esqueleto
  de burbujas (nunca un spinner). Burbujas a mano: el backend Kotlin no tiene `MessageBubble` (hueco 34); el texto es plano, sin markdown.
- Fixtures (`Fixtures/ChatSource.fixture.bloom`, 120 mensajes en tres días, `build-fixtures.sh`): `shots/v5/01-03` (el hilo abierto abajo, desplazado hasta la etiqueta «Dec 2, 2026», la ruta de conversación con Back
  nativo). `check-fixtures-absent.sh`: el APK de release limpio, el de fixtures lo detecta.
- **Enviar no está conectado** (hueco 35): el compositor lo dice («Las respuestas aún no están en la app nativa: necesitan una conexión en streaming») en vez de fingir.
- Pruebas: `bloom test` 30 en verde (13 nuevas: API, SSE, modelo del chat). **Las filas del hilo (`chatRows`) no tienen prueba**: viven en `ChatRows`, que importa el SDK, y `bloom test` no puede cargar un módulo
  que importa una dependencia por ruta (hueco 33); se vieron en el dispositivo con los fixtures.
- Binario: release **1,76 MiB** (+0,03 MiB sobre la sesión), pureza en verde. Pixel: instalado con `adb install -r` (el de release, sin fixtures); **no abierto** (misma razón que antes). Capturas en el **emulador**.
- Verificado a medias: `gemies://c/<id>` (la ruta de la web) **no** abre la conversación: los enlaces siguen el nombre del caso (`chat(id:)` es `/chat/<id>`), no el de la web (`/c/<id>`). Para que los App Links de gemies.ai
  funcionen, los casos tendrían que llamarse `c`, `gemies`, `skills`, `subscribe`, `shared`: pendiente.
- Cobertura de pantallas: de ~43 pantallas de la app RN (sin `_layout` ni pruebas), hay 6 nativas de verdad (Alia, Gemies solo el estado «sesión cerrada» y los datos sin cablear, Activity solo «sesión cerrada», Ajustes → General con Cuenta, Chat, Compartido): **~14 %**.
  3 182 líneas de `.bloom` (hace un hito eran 2 050).

## Hito 5 (2026-12-05): Gemies y Ajustes, y el chat envía de verdad

Bloom `b933e5965` (compilado en `.android-build/bloom-toolchain/b933e5965-target/release`; antes `46cc1c97b`). Ya
hay: `Skeleton`, `Badge`, `Chip`, `EmptyState`, `ChatComposer`, `.haptics`, `HTTPClient.stream`, `MessageBubble`,
`TypingBubble`, `Markdown` y `Bundle.main.version` en Kotlin. Se usan todos; lo hecho a mano antes se borró.

### Pestaña Gemies (rebanada 3)

- **La pestaña central abre el chat del gemie predeterminado** (el que la persona eligió en este dispositivo, o el primero que
  creó: `defaultGemie`, la regla de `features/agents/model/default-gemie.ts` de la app RN; probada). Con él, una barra superior fija
  (título = su nombre, botones redondos «explorar gemies» y Ajustes) sobre su hilo; sin sesión, o sin gemies propios, es el
  catálogo público. La elección se guarda **en el dispositivo por cuenta** (`KeyValueStore`): la app RN la guarda en los datos de
  app de Oxy, que la sesión nativa aún no alcanza.
- **Catálogo** (`/agents`): `GET /agents` real, chips de categoría, búsqueda en la barra (cápsula que se despliega). **Página de un
  gemie** (`/agents/<id>`): `GET /agents/:id` real; con sesión y siendo suyo, «Hacer mi predeterminado».
- Los avatares son iniciales (`AgentAvatar` no se dibuja en Kotlin todavía) y los textos no usan `InlineMarkdown`.

### Ajustes (rebanada 4)

- Menú (`/settings`, y `/settings/<página>`): los grupos y páginas de la app RN (`SettingsNavigation.bloom` de RN, copiado porque
  no está en un paquete), solo «General» sin sesión; barra superior del sistema (Back redondo, título, búsqueda que filtra). Una
  página que la app nativa aún no dibuja dice «inicia sesión» o «aún no está en la app nativa» con «Abrir en gemies.ai»: **las
  secciones con datos (Memoria, Personalización, Avisos, Dispositivos, Modelos locales…) no están hechas**: sus `.bloom` de RN
  reciben datos por props de pantallas RN y la API autenticada no se ha podido probar sin cuenta.
- La fila de **hápticos** vuelve, declarativa: `.haptics(prefs.haptics)` sobre toda la app. Sin Kotlin.
- Búsqueda tipo HIG: cápsula entre el botón Atrás redondo y (al desplegarse) el de cerrar; la barra de tres zonas completa
  (un botón redondo al final) solo existe donde hay una acción: el menú no tiene ninguna que no sea inventada.

### Chat que envía (rebanada 1+2, ahora completa)

- Enviar: el mensaje entra al hilo, se crea la conversación si no hay (`POST /conversations/new`), el turno va a
  `POST /v1/chat/completions` con el bearer de la persona, `turnId` (también `Idempotency-Key`) **igual en cada reintento**,
  `stream: true`, `replyLayout: "bubbles"`. La respuesta se lee con `HTTPClient.stream` + `SSEParser`, se pinta con
  `Markdown(...).streaming()` (`TypingBubble` antes de la primera palabra), se corta en burbujas al terminar, y el botón de enviar es
  «parar» mientras corre (cancelar cierra la conexión).
- Fallos tipados (`TurnFailure`: el código de la API si lo da —`insufficient_credits`, `rate_limited`, `turn_interrupted`…—, si no
  `network`, `unauthorized`), con «Reintentar» y «Descartar»; **nunca** una respuesta de relleno. Un 401 se contesta una vez con un
  bearer nuevo. Sin sesión: «Inicia sesión».
- Parar es local: la respuesta sigue en el servidor y está al recargar (no se llama a `/v1/chat/turns/:id/stop`).
- **Probado** (emulador, `scripts/mock-chat-server.py` como API y una compilación de fixtures con sesión falsa, ver abajo): respuesta
  de dos burbujas, Markdown (cabecera, lista, negrita, código), error antes del flujo (402 → «Te has quedado sin créditos»), error
  dentro del flujo (`turn_interrupted`), conexión cortada (`network`), respuesta lenta parada por la persona (el servidor registra que
  el cliente cerró la conexión), 401 (`unauthorized`) y reintento con el mismo `turnId` y el mismo id de mensaje (el log del servidor).
  Capturas: `shots/v7/`.
- **No probado**: ninguna respuesta de un modelo ni del servidor real (no hay sesión), el refresco real tras un 401, `alia.*` (eventos
  con nombre: se ignoran, solo se lee texto), la reanudación de un flujo cortado (`GET /v1/chat/turns/:id/stream`), adjuntos, voz.
- Dos aprendizajes de la API real: las lecturas con sesión de `OxyHost` (`authenticatedGet`) no admiten consulta y escapan el `?`
  (`conversations?limit=20` llegaba como `conversations%3Flimit%3D20`); `Session.fetch` manda la consulta aparte y reintenta tras un 401.

### Cómo se probó el flujo sin cuenta (y lo que no es limpio)

Una compilación de **fixtures** cambia tres fuentes (`Fixtures/fixtures.list`): la URL de la API (`ApiBase`: `http://10.0.2.2:8787`), el
la sesión (`Session.fixture.bloom` en lugar de `Session.bloom`: una persona «FIXTURE» con bearer `FIXTURE`) y el compositor (`ChatSource`:
`draftAfterSend` pone un mensaje de prueba tras otro). Nada de eso está en el release (`check-fixtures-absent.sh`). Dos cosas no se
pudieron hacer sin salirse del flujo oficial, y están como huecos:
1. **Texto plano a `http://` no está permitido** por el manifiesto que genera Bloom y `App(...)` no tiene `usesCleartextTraffic` ni
   `networkSecurityConfig`. Para esta prueba, **solo en una copia de trabajo y no en el repositorio**, se añadió
   `android:usesCleartextTraffic="true"` al manifiesto generado y se reconstruyó con Gradle. Sin eso, la primera petición ni sale.
2. **El campo del `ChatComposer` no recibe el foco al tocarlo** (emulador API 35): el teclado no sube, `uiautomator` ve un `EditText`
   con `focused="false"` tras el toque, y `input text` no escribe nada. El campo de búsqueda de la barra superior, en la misma
   pantalla, sí. Por eso el compositor de la compilación de fixtures se rellena solo (`draftAfterSend`) y se prueba el botón de enviar.
   **Esto afecta al uso real**: hasta que se diagnostique en Bloom, escribir en el chat nativo puede no funcionar (no probado en el Pixel).

### Web (DOM), `46cc1c97b`

Pasa ya: `NavigationStack`, `.title`, `.backLabel`, `.task`, `.haptics`, `.topToolbar`, `KeyValueStore` (localStorage, sin
`PreferenceStorage` en memoria), los catálogos de `Resources` (sin `WebCatalogs.bloom` ni script), el texto de Bloom sin
`node_modules`. Se borró todo eso. **Sigue sin construirse la app entera** (`bloom build web --renderer dom --release`): 13 `EmptyState`,
4 `.replacesBottomBar`, 3 `SkeletonGroup`, 2 `Skeleton`, 2 `Chip`, 2 `ChatComposer`, 2 `Card`, 2 `Avatar`, `Tabs`, `Badge`, `.footerContent`,
`.dot`, `.axis`, `.alignment` y `.colorScope`/`.colorPreset` (B0960 uno a uno). La web sigue siendo `Settings/GeneralSettingsPage`,
sin el tema de la persona. `bloom test` no registra `Resources/Localizable`: una clave se lee como su clave (hueco 39).

### Otros cambios

- **Rutas como las de la web** (`/c/<id>`, `/gemies`, `/agents[/<id>]`, `/notifications`, `/settings[/<página>]`, `/shared/<token>`,
  `/skills`, `/subscribe`): `gemies://c/<id>` abre la conversación (comprobado en emulador).
- **Horizontal**: el compositor de Bloom con `padding` y `frame(maxWidth:)` y centrado; la tarjeta de Alia ya no queda bajo el
  compositor en 2400×1080 ni en 640 de alto (capturas `v6/08`, `09`).
- **Versión**: `Bundle.main.version`; se borró `scripts/check-version.sh` y su paso de CI (hueco 25 cerrado).
- **Gemies en el Pixel** (`ai.gemies.app.nativedev`, release sin fixtures, 1,84 MiB, pureza en verde, 39 pruebas): instalado y
  abierto por mí, sin cierres en logcat. Alia, Gemies (catálogo real de api.gemies.ai), página de un gemie (`Craft`, real), menú de
  Ajustes, General, Memoria (sin sesión), enlace compartido (404 real) y conversación sin sesión: `shots/v6/pixel-*.png`.

### Huecos nuevos

40. **`App(...)` no declara tráfico en texto plano ni configuración de seguridad de red**: no se puede apuntar una compilación de prueba
    a un servidor local. Repro: `HTTPClient(...).get` a `http://10.0.2.2:8787` desde una app nativa: la petición no sale.
41. ~~**El campo del `ChatComposer` no coge el foco al tocarlo en Kotlin**~~: **cerrado** en Bloom `7613099a1` (un `.bottomToolbar` salía del árbol en el fotograma en que su campo tomaba el foco). Comprobado en emulador y en el Pixel: el teclado sube, el texto entra y el compositor queda visible sobre él.
42. **`Icon(.store2)` y otros glifos de la lista de Bloom no existen en Kotlin** (`e: Unresolved reference 'store2'`; el conjunto de Kotlin tiene ~100). Se usó `.group`.
43. **`.task` y `.onAppear` no se admiten donde la raíz del cuerpo es un `if`** (`B0431`), ni `.onAppear` en un `VirtualList`: hay que envolver la
    vista en otra cuya raíz sea la que lleva la tarea.
44. **Un cierre con dos parámetros como argumento con etiqueta no parsea** (`write: { path, body in … }` → `B0101 expected a line break, found ,`): se pasa una función con nombre.
45. **Una propiedad guardada de tipo cierre llamada como función dentro de un método** solo se resuelve si el método no es genérico y
    el nombre no choca con un método (`write(...)` con `self.write` falló hasta cambiar la declaración).

## Hito 5b (2026-12-05): que se vea como la web

El dueño pidió que la app nativa se parezca a gemies.ai (componentes y distribución), que la pestaña central sea el chat directo con el gemie
por defecto y que el contenido pase por detrás de las barras del sistema. Bloom `7613099a1` (rama `claude/toolbar-rename`, compilado en
`.android-build/bloom-toolchain/7613099a1-target`). Referencia: la web real (`gemies.ai`, Chrome headless a 390 y 1280 px) y la app RN de
`ask-alia-integration` (solo lectura: `app/(app)/(own-toolbar)/(tabs)`, `src/shell/sidebar.tsx`, `welcome-intro.tsx`, `locales/{en,es}.json`).
Capturas en `shots/v7/`; la comparación lado a lado es `compare-web-vs-native.png`.

### Qué cambia

- **Menú lateral (cajón)**, los mismos elementos y orden que el de la web: marca y «Gemies» con el botón de cerrar; las tres píldoras (buscar, catálogo de
  gemies, «+» nuevo chat); con sesión «Tus Gemies» (Alia primero, luego los propios con su retrato); Connectors; al pie Support, Privacy Policy,
  Terms of Service, Settings y Sign In (con sesión, la fila de la cuenta). Textos en en/es de la app RN. Lo abre el botón redondo de la barra superior de cada
  pestaña (como el de la web a 390 px). `Sources/Gemies/Drawer.bloom`, estado en `Sources/ShellKit/MenuState.bloom`.
- **Portada sin sesión** (`WelcomeHome`): el trébol, la rana y el clip (la imagen `gemies-welcome.webp` de la app RN), «Create your Gemies», la frase y «Get started»
  (inicia sesión con Oxy). Es la home (pestaña Alia) y también la pestaña central sin sesión, sin compositor, como la web.
- **Pestaña central = chat directo con el gemie por defecto** (el elegido, o el primero que se creó: `defaultGemie`, igual que la RN), con su compositor; el catálogo queda detrás del
  botón del final de su barra y de la píldora del menú. Con sesión pero sin gemies propios: el chat de Alia. El engranaje de las pestañas se fue (Ajustes está en el menú).
- **Ficha y catálogo**: retrato del preset (`AgentAvatar`), una sola descripción en la ficha (la API recorta el `tagline` de la descripción: se muestra solo si la descripción no empieza por él).
- **Escribir en el compositor funciona** (hueco 41 cerrado con `7613099a1`): comprobado en emulador y en el Pixel.

### Lo que no coincide con la web (honesto)

- Tipografía: la web titula con una cara de display condensada (BlomusModernus); la nativa dibuja el titular con la del sistema (la cara de display no se ve en el APK, hueco 51).
- La web anima la portada (campo ambiental, titular que se escribe, «Get started» que aparece); la nativa dibuja el primer fotograma, como la app RN hasta que salga su app nativa.
- La web a 1280 px tiene la barra lateral fija con un «cajón» de tarjeta redondeada; la nativa solo tiene el cajón (el adaptativo ancho/tablet está pendiente).
- El menú no tiene el historial de chats, proyectos ni espacios de la web (la app nativa aún no los lista), ni el menú de cuenta de Oxy; «Connectors» abre su página en gemies.ai.
- Los iconos de Connectors, Support, Privacy, Terms y Sign In son los parecidos que tiene el conjunto de Kotlin (hueco 52).
- Fondo: el verde de la nativa es algo más oscuro que el de la web (la web lleva su campo ambiental encima).
- La barra de pestañas nativa sigue ahí (la web a 390 px no la tiene; la RN nativa sí); el dueño no la ha pedido fuera.
- Con sesión no se ha podido comprobar (sin cuentas): el cajón con «Tus Gemies» se ve con la sesión falsa de la compilación de fixtures (`shots/v7/c-drawer-fix.png`).

### Edge-to-edge (diagnóstico)

Las páginas de las pestañas van de borde a borde (el contenido pasa bajo la barra de pestañas y la de gestos, `Navigation.kt` `TabPages`). **Las páginas empujadas no**: el
`PushedLayer` del runtime de Bloom aplica `windowInsetsPadding(WindowInsets.navigationBars)` (`Navigation.kt:446`) y `Screen` el de la barra de estado (`Navigation.kt:424`), así que
su contenido se corta en seco en el borde de la barra de gestos y la franja de la barra se ve del color de la página, que en oscuro es casi negro (`shots/v7/f-edge-to-edge-pushed-clip.png`,
la tarjeta «Writing Style» cortada en la raya de la barra). No es de `.bloom`: no hay modificador que lo evite (`.ownScreen()` quita el de arriba pero no el de abajo).

### «Get the app» y `/download` son solo de la web

Por decisión del dueño el menú nativo no tiene «Get the app» ni existe la pantalla `/download` (se borraron la ruta, la pantalla y sus textos; la rebanada 5 ya no la incluye). La web sí lo lleva.
Bloom no tiene un modificador en línea para «solo web» (`.when(.web)`): lo más cercano es una alternativa por archivo, `Drawer.web.bloom` junto a `Drawer.bloom` (el build DOM lee `X.web.bloom`),
que no se usa mientras la app entera no se construya para la web (hueco B0960 de arriba). Hueco 54.

### El cajón «reveal» de Bloom (no se puede usar todavía)

El dueño pidió el cajón de revelado de Bloom (el contenido, una tarjeta de esquinas muy redondeadas, se desliza a la derecha sobre el menú). Estado real en Bloom `7613099a1`
(y en ninguna rama ni worktree de Bloom que he podido leer, ni en Mention `origin/main`):
- `AppLayout(...).drawer(.reveal).sidebar(Sidebar(...))` **no compila a Kotlin**: `AppLayout (the app's shell) outside an island, until the native host (ADR 0004) is not supported by this backend yet`.
- `AiChatShell(content, { mobileSidebar: panel })` **sí compila y es exactamente ese cajón** (`AiChatShell.kt`: tarjeta con esquinas de 32 dp que se escala y desplaza, gesto horizontal, Atrás predictivo),
  pero el compilador no deja pasar `navOpen` (`AiChatShell option navOpen is not supported by this backend yet`, aunque el runtime tiene `navOpen: Binding<Boolean>?`), así que **ni la hamburguesa ni la
  navegación de una fila pueden abrirlo o cerrarlo**: solo el gesto. Y el gesto empieza en los primeros 32 dp del borde, que es la zona del gesto Atrás del sistema: en el emulador con navegación por gestos,
  un arrastre desde ahí sale de la app en vez de abrir el cajón (`shots/v7/g-reveal-gesture-probe.png`).
Por eso la app sigue con su cajón propio (un panel sobre un velo, que se abre con la hamburguesa y se cierra con la X, el velo o al elegir una fila): es lo único que cumple lo que el dueño usa hoy. Cuando el compilador pase `navOpen`
(o `AppLayout` compile a Kotlin) se cambia por el de Bloom: el panel es la vista `panel(...)` de `Drawer.bloom`, sin cambios.

### Huecos nuevos

46. **Una página empujada por `NavigationStack` recorta su contenido a las barras del sistema** (arriba y abajo). Repro: `NavigationStack(root: A)`, A empuja B, B es un `ScrollView` de 60 filas: la última fila se detiene en el borde de la barra de gestos; en una pestaña pasa por debajo.
47. **El backend Kotlin no puede empaquetar una imagen como recurso**: `Image` lee una URL, un `data:`/`file:` o un id que resuelve la app. Las dos imágenes de la app (la portada y la marca) van como `data:` en el código (`Sources/Shell/WelcomeArt.bloom`, 52 KB): funciona, pero no es un recurso.
48. **Una vista dibujada sobre el `NavigationStack` queda por debajo de la barra de pestañas flotante, y Atrás no la cierra**: el cajón reserva el sitio de la barra al pie y el botón Atrás del sistema vuelve a la pantalla anterior en vez de cerrarlo. Repro: `ZStack { NavigationStack(...) { ... }; Overlay() }` con `tabs:`.
49. **`.safeAreaPadding(...)` no existe en Kotlin** (`Unresolved reference 'bloomSafeAreaPadding'`): el cajón usa `@Environment(\.safeAreaInsets)`.
50. **`Sidebar`/`NavItem`/`AiChatShell` no están en el backend Kotlin**: el cajón es una composición propia de `ZStack` + `VStack`.
51. **La cara de display (`BlomusModernus`) no se ve en el APK**: `.font(.display4)` sale en la del sistema. Sin diagnosticar la causa (¿no se empaqueta el recurso?).
52. **Faltan glifos en el conjunto de Kotlin** (unos 100): plug, store, smartphone, headset, shield, file-text y login (se usan `link`, `group`, `download`, `information`, `lock`, `bookmark`, `user`).
54. **No hay «solo web» en línea**: ver arriba; `Drawer.web.bloom` sería la vía (sin probar: la app entera no se construye para la web).
55. **`AiChatShell` y `AppLayout`**: el compilador no pasa `navOpen` a `AiChatShell` y no compila `AppLayout` a Kotlin (ver arriba); además el arrastre de apertura cae en la zona del gesto Atrás del sistema.
53. **`AgentAvatar` solo dibuja presets**: 7 de los 10 gemies del catálogo real tienen un carácter con forma y ojos propios (sin `preset`) y se ven con su inicial; los que nombran un preset y cambian partes se dibujan como el preset.

## Hito 5c (2026-12-05): lo que Codex ya hizo, reutilizado

Regla del dueño: las capturas de Codex (`/Users/nate/Documents/Codex/2026-12-03/v/outputs/`) **solo verifican**; se reutiliza el código `.bloom` que ya existe
(importado por ruta, G3) y lo que no compila se informa, no se redibuja. Esta sección es el inventario y lo adoptado.

### Inventario (pieza de Codex · fuente · ¿compila a nativo? · estado)

| Pieza (captura) | Fuente reutilizable | ¿Compila a Kotlin? | Estado en la app nativa |
| --- | --- | --- | --- |
| Composer de la conversación (`gemies-composer-*`, `alia-composer-pixel`) | nodo `Composer` de Bloom (`layout("pill")`, `expandOnFocus`) | sí | **Adoptado**: `ChatComposerBar` (`Sources/Chat/ChatScreen.bloom`) en Alia, la pestaña central y `/c/<id>`; el `ChatComposer` propio se borró. Falta el «+», el micrófono y la voz (ver abajo) |
| Selector de potencia («High ▾», deslizador) | `packages/sdk/bloom/components/composer-power-control` | sí (`PowerSelector`, `KeyboardOverlay`) | **Adoptado** sobre el compositor; el nivel se guarda en `Preferences.power` y viaja como `model` del turno (`Auto` no manda nada). Comprobado en emulador (`shots/v8/emu-23-power-selector.png`) |
| «Ask Alia» (`ask-alia-*.mp4`) | `packages/sdk/bloom/components/alia-native-control` (+ `AliaLauncher`) | `AliaNativeControl` sí; `AliaLauncher` compila pero no se usa | **Adoptado a medias**: el botón de cristal «Ask Alia» en la barra de la pestaña central abre una `BottomSheet` con la conversación de Alia (`emu-21`, `emu-22`). **Sin la luz ni el borde animados ni la transición matched-geometry**: están en `AliaLightCanvas.kt`, `AliaRimHost.kt` y `AliaLauncherHost.kt` (puentes RN, ~880 líneas de Compose que pintan con `Canvas` y dependen de `SimpleViewManager`); para el host nativo hay que portarlos a un nodo de Bloom (o un `AliaLauncher` con su `light` en Kotlin) |
| Hoja de Alia (`AliaSheet*`) | `sdk/bloom/components/alia-sheet-presentation`, `AliaSheetHeader`, `AliaSheetHeaderActions` | `AliaSheetPresentation` sí; **`AliaSheetHeader` no**: `cannot find `Header` in scope` y `.scrollEdge(.none)`: `which type's case is `.none``; `AliaSheetHeaderActions` no probado | La hoja es la `BottomSheet` de Bloom con el contenido de Alia, sin su cabecera |
| Botones inferiores del sidebar (`gemies-pixel-tres-botones`, `gemies-barra-pixel`) | `packages/app/bloom/Sources/AppNavigation/SidebarFooter.bloom` (en esta rama; `SidebarBottomToolbar.bloom` solo en `ask-alia-integration`) | **no importable**: `module `ExchangePresentation` of the package `GemiesApp` has the name of another module of the program` (el paquete `GemiesApp` enlaza por symlink el `ExchangePresentation` del SDK, y los dos paquetes se importan a la vez) | Sigue la fila de tres botones propia del cajón (buscar, catálogo, «+»). Pendiente: que `GemiesApp` dependa del SDK en vez del symlink, o que el módulo se llame distinto |
| Actividad (`Notifications`) | `packages/app/bloom/Sources/Notifications` | bloqueado por el mismo choque | La pantalla de Actividad es la mía (de Mention); se sustituirá cuando se pueda importar |
| Menú de cristal (`Menu`) | nodo `Menu` de Bloom + `Item(...).checked` | sí, pero el host nativo lo dibuja como **hoja de cristal inferior**, no anclado al botón con su morph (`shots/v8/pixel-11-select-menu.png`) | **Adoptado** en los selects de Ajustes (idioma, apariencia, color) en lugar de `SettingsSelect`; la opción actual va marcada. Los demás menús (el «+», el «⋯» de la cabecera, los de fila del cajón) no están: nada que hacer detrás todavía |
| Tarjetas de Alia («Hey, night owl») | `sdk/bloom/components/welcome-deck` (`WelcomeHeading`, `WelcomeSummary`, `WelcomeDetail`) | sí (compilan en una prueba) | No adoptadas: las tarjetas de la web son contenido de demostración y no hay un punto de la API que las dé; no se inventan |
| Bienvenida de grupo, llamadas | `sdk/bloom/components/group-welcome`, `GemieCallBody` | sí (compilan en una prueba) | No adoptadas: la app nativa no tiene grupos ni llamadas (faltan datos y una sesión de voz) |
| Cabecera de chat y de grupo (`gemies-cabecera-*`), pila de tarjetas (`gemies-pila-*`) | `ChatTimeline`, `MessageBubbleGroup`, host de scroll de la pila | `ChatTimeline` ya se usa (fechas); la pila es un host RN | Sin hacer |
| Barra de pestañas inferior con blur, Ajustes | **la propia** (Bloom `NavigationStack(tabs:)`) | sí | Se conserva tal cual (decisión del dueño) |

El composer completo de Codex (el «+» con Archivos, Encuesta, Contacto y Ubicación; el micrófono; el botón de voz) usa opciones que el `Composer` independiente
no admite (`.model`, `.effort`, `.voiceState`, `.surface`, `.frosted` dan «the standalone Composer modifier») y adjuntos que el turno aún no envía: no se han dibujado botones sin función.

### Huecos nuevos (reportados al agente de Bloom)

56. **`GemiesApp` y `GemiesSDK` chocan**: `.package("GemiesApp", path: "../app/bloom")` junto a `GemiesSDK` falla al compilar: `module `ExchangePresentation` of the package `GemiesApp` has the name of another module of the program` (`packages/app/bloom/Sources/ExchangePresentation` es un symlink al del SDK). Impide importar `AppNavigation` (`SidebarFooterControls`), `Notifications`, `GemieExchange`.
57. **`AliaSheetHeader` no compila**: `bloom build android --target native` con `import AliaSheetHeader`: `error[B0202]: cannot find `Header` in scope` (`AliaSheetHeader.bloom:6`) y `error[B0212]: which type's case is `.none`?` (`:11`).
58. **`Menu` en el host nativo es una hoja de cristal inferior**, no un menú anclado al disparador con su morph. Repro: `Menu(Button(...)) { Item("A").checked(true) }` en una página empujada; captura `shots/v8/pixel-11-select-menu.png`.
59. **`Composer` independiente**: sin `.busy`/`.onStop` como modificadores (solo en el registro de opciones) y sin modelo, esfuerzo ni voz; el «+» y el micrófono son `accessoryLabel`/`onAccessory` y `microphoneLabel`/`onMicrophone`.
60. **`AliaNativeControl` sin luz**: `light: { … }` se compila pero la luz y el borde animados de Codex son Kotlin de host (`AliaLightCanvas.kt`, `AliaRimHost.kt`).
61. **`.sheet(...)` en Kotlin** pide `BottomSheet(...)` como contenido y un `Bool`, no un `Binding`; sin `onDismiss` probado (el sistema la cierra con Atrás).
62. **Un cierre que devuelve `HStack {}`** como valor de una vista se emite como `HStack({ })` y no compila (`Argument type mismatch: actual type is 'Function0<Unit>', but 'VAlign' was expected`): se usa `Spacer()`. Un `Text(...).font(.sm)` dentro de un cierre de vista: `Unresolved reference 'font'`.

## Sesión y estado de la cuenta (g-session, 2026-12-06)

Trabajo de `feat/g-session` sobre la paridad de sesión (`platform.session-restore`, `sign-in-native`, `oxy-provider`, `sign-in-web`,
`account-lifecycle`, `api-client-auth`, `app-identity`, `/c/:id`). Convertido del original: `app/_layout.tsx` (OxyProvider, `useAccountColor`),
`src/shell/account-lifecycle.ts` (`resetAccountSession`, `useAccountLifecycle`) y `logout-section.tsx` (confirmar antes de salir).

- **`Session` es una capa fina sobre UNA `OxyAccount`** (paquete `OxyHost` de oxy, 2026-12-08; `docs/auth/bloom-client-sign-in.md` de oxy): la cuenta
  arranca, entra con Oxy, sale, refresca el bearer y lee `GET /users/me` (`OxyNativeHost` en Android, `OxyWebHost` en la web); `Session` solo la nombra
  como la leen las pantallas y pone encima la vista previa. Client id: el de la aplicación de Oxy Gemies (`gemiesOxyClientId`, el de `app.config.ts`).
  Se borraron `SessionBackend.bloom`, `SessionBackend.native.bloom`, `SessionSource` y `OxySessionCalls`. `Tests/SessionTests` prueba la capa sobre una
  cuenta sin servidor (arranque sin sesión, «Sign in with Oxy» sin Commons, una sesión comprometida y su cierre) y las lecturas puras (`sessionProfile`,
  `sessionErrorKey`, `writePayload`). La rama «con cuenta» no se ha visto en pantalla ni contra una cuenta real.
- **Color de la cuenta** (`useAccountColor`): `SessionProfile.color` (`color`, si no `themePreference.colorPreset`) se aplica con `Preferences.setAccent`
  cuando el perfil lo trae; Preferences rechaza lo que la app no ofrece.
- **Cambio de cuenta** (`account-lifecycle`): lo que la app guarda de una cuenta es de esa cuenta (`AccountScope` de Bloom). Los almacenes van por
  cuenta (`AccountScoped`: hilos, borrador, historial, gemies propios, Ajustes del asistente, conectores, skills, plan y créditos, Activity…), las
  pantallas se dibujan para la cuenta al frente (`PerAccount`) y `Session.api()` es un cliente de esa cuenta (`HTTPClient.scoped()`): una lectura de
  una cuenta que ya no está al frente no sale (`AccountLeft`), y la respuesta de una que ya salió cae en el almacén de quien la pidió, que la lectura
  sostiene. Al volver a una cuenta se encuentra lo suyo; al salir del dispositivo, `OxyAccount` la olvida (`AccountScope.forget`). La llamada en curso
  cuelga al cambiar de cuenta.
- **Cerrar sesión pide confirmación** (`account.signOutConfirm`, el texto del original).
- **Web**: ver más abajo; la cuenta corre sobre `OxyWebHost` de oxy. «Sign in with Oxy» en la web sigue bloqueado en Bloom (sin ventana emergente,
  `postMessage` ni aleatorio seguro; `localStorage` con prefijo: B1–B4 de oxy), así que la cuenta dice `commonsMissing` y nadie entra de mentira. Sin
  pantalla de entrada por correo todavía: `OxyAccountUI` no se puede importar junto a `OxyCore` (B8 de oxy).
- **No hecho**: idioma de la cuenta (`language` de OxyProvider: depende de la regla de `currentLanguage` de services), la clasificación del registro
  (`resolveApplicationSessionLane`), tratar un 401 que persiste tras el refresco como sesión perdida (no he visto cómo lo decide `OxyCredentials` al fallar el
  refresco), `platform.app-identity` (añadir `ai.gemies.app.nativedev` a `OXY_PACKAGES` o instalar con `ai.gemies.app` y `declaredPermissions`: contrato entre
  productos Oxy, se pregunta antes).

### Sesión en la web (`beta.gemies.ai`): diseño

Un origen web es su propio dispositivo (como `createWebSession`): sin cookies, sin ventana emergente, sin redirección, sin FedCM, sin iframe, sin
restauración silenciosa. La credencial del dispositivo (`deviceId`, `deviceSecret`, token tibio) vive en `localStorage` del origen (`SecureStore` de Bloom);
el arranque en frío es `OxySession.boot` (token tibio, si no mint con el secreto, si no «nadie»); la persona entra **dentro de la app** con código por
correo, enlace, contraseña y autenticador (ADR 0029 y 0030) por `OxyAuth`, que manda la prueba del dispositivo y entrega `.session(grant)` a
`OxySession.commit`. Gemies solo aporta las llamadas a su API (`account.client(_:)`: el bearer y un reintento tras 401, iguales en
Android y web). Puntos de contrato: ninguno cambia; usa `POST /auth/signin/*`, `/auth/signup`, `/session/device/token`, `/session/device/signout`,
`GET /users/me` y CORS desde `webOrigins` de la aplicación de Oxy de Gemies (ya admite `https://beta.gemies.ai`).

## Vista previa con sesión (TEMPORAL)

Mientras el inicio de sesión no funciona, Ajustes → General tiene el interruptor **«Vista previa con sesión iniciada»** (en/es, con el aviso «Temporal: datos de
ejemplo»). Encendido, `Session` responde `signedIn` con una persona de ejemplo (`Ana Example`) y las pantallas leen **datos de ejemplo** en lugar de la API:
las pestañas Alia (saludo y compositor), Gemies (el catálogo y la conversación del gemie por defecto, que es el primero de los tres «suyos»), Activity
(dos grupos de filas, dos sin leer), Ajustes (la cuenta con su perfil y las secciones que piden sesión, que siguen siendo las páginas «aún no nativas»), Skills
(dos instaladas), Facturación (plan Go y créditos). Un mensaje enviado en la vista previa **no sale a la red**: se contesta con una respuesta de ejemplo pintada
palabra a palabra; y una etiqueta ámbar «Vista previa · datos de ejemplo» está sobre toda la app mientras dure. Cerrar la sesión de ejemplo apaga la vista previa.

- **Dónde está**: el módulo `PreviewSession` (`Sources/PreviewSession/`: `PreviewState` y `PreviewData`), un único punto de entrada en `Session` (`phase`,
  `profile`, `fetch`, `post`, `authorization`, `signOut`), la sección de Ajustes (`Sources/Gemies/Preview.bloom`) y cuatro lecturas (`loadCatalogue`/`loadDefaultGemie`,
  `syncActivity`, `loadBilling`, `loadSkills`) y el envío (`previewTurn` en `ChatSending.bloom`). Se guarda en `Preferences.previewSession` y sobrevive al cierre.
- **En el APK de prueba del Pixel sí; en uno de tienda nunca**: `scripts/build-store.sh` construye con `Stores/PreviewSession.store.bloom` en lugar del módulo
  (mismos nombres, nunca activo, sin datos) y `scripts/check-preview-absent.sh` falla un APK que lleve la cadena de la cuenta de ejemplo en su dex; la prueba sintética
  del script corre en `native-purity.yml`. Bloom no tiene un destino «store» ni `nativeExclude` por destino, de modo que la exclusión es la sustitución del módulo.
  Comprobado: el APK de prueba «carries the preview» (código de salida 1) y el de tienda «has no preview» (0).
- **Cómo se borra** (un solo commit): quitar `Sources/PreviewSession/`, `Stores/`, `Sources/Gemies/Preview.bloom` (con su uso en `GeneralPage` y `App`),
  los usos de `PreviewState` (`grep -rn PreviewState Sources`), `Preferences.previewSession`, las dependencias `PreviewSession` de `Package.bloom`, los dos scripts
  y la prueba sintética del workflow.
- `check-fixtures-absent.sh` y `check-preview-absent.sh` leen ahora el dex entero (`grep -c`): con `-q` y `pipefail` un acierto temprano se contaba como «no encontrado».

### Portada de Alia con sesión: el mazo de bienvenida (MOCK)

La home de Alia con sesión es `WelcomeHeading` + las tarjetas de `WelcomeDetail` del SDK (`packages/sdk/bloom/components/welcome-deck`), con el saludo y las cinco tarjetas de ejemplo de la
app RN («Hey, night owl 🥱», «The TypeScript 7 migration passed CI», etc.). **Son datos de ejemplo y están en una sola fuente**: `Sources/WelcomeSuggestions/WelcomeSuggestions.bloom`
(`welcomeCards`, con un `TODO(welcome-feed)`: se sustituye por la API cuando el backend exponga el feed proactivo; la pantalla solo lee esa función). Lo que he comprobado en
la app RN: `alia-welcome.tsx` los declara como «Sample feed until the activity and news sources are connected» (cadenas `welcome.feed.*`), los muestra a cualquiera que ya esté dentro
(sin sesión la RN enseña antes su intro, que es mi `WelcomeHome`), y **no hay saludo por franja horaria** en la RN (solo `welcome.feed.greeting`/`subtitle`): el mío («Good evening») y la tarjeta
«Plan your week» inventada se borraron. El mazo con scroll y foco (`SuggestionStack` de Bloom) no es un nodo del backend Kotlin: las tarjetas van en columna. El mock usa las cadenas
de la RN y no lleva la marca `FIXTURE`, de modo que `check-fixtures-absent.sh` lo deja pasar sin excepción; su razón queda aquí.

## Hito 5d (2026-12-05): el cajón de revelado de Bloom y lo de `GemiesApp`

Bloom `5c53f376a` (rama `claude/toolbar-rename`, compilado en `.android-build/bloom-toolchain/5c53f376a-target`).

- **Cajón de revelado**: `AiChatShell(AppStack(), { sidebar: DrawerPanel(), labels: … }).navOpen(…)` envuelve todo el `NavigationStack`; la hamburguesa lo abre y cierra
  (`MenuState` es el binding), la página con su barra de pestañas y su barra superior es la tarjeta que se desliza, y Atrás lo cierra. El panel propio (el velo, el ancho
  fijo, la reserva para la barra de pestañas) se borró. Captura: `shots/v9/pixel-10-reveal-drawer-preview.png`. El arrastre desde el borde y el Atrás predictivo no se han probado.
- **Iconos de la web** en el menú: `plug` (Connectors), `store2` (catálogo), `customerService` (Support), `shield` (Privacy), `fileText` (Terms), `loginBox` (cuenta): se quitaron los sustitutos.
- **`GemiesApp` importable**: el symlink de `ExchangePresentation` se quitó y `GemiesApp` depende de `GemiesSDK` (commit `2067a3a99`); `AppNavigation` se importa por ruta.
  `SidebarBottomToolbarControls` es la barra inferior del cajón. **En el host nativo solo dibuja `createAction`** (el «+» abajo a la izquierda): `ToolbarGroup(searchAction, account)` no aparece
  (repro: el `HStack { createAction; Spacer(); ToolbarGroup(a, b) }` de `SidebarBottomToolbar.bloom`); la búsqueda y la cuenta se alcanzan por ahora con el botón de búsqueda del menú... que tampoco está: pendiente de Bloom.
- **`GemieExchange` no compila** con esta Bloom: `bloom build android --target native` con `import GemieExchange`: `error[B0501]: `VirtualList` has no modifier `.topToolbarContent``
  (`packages/app/bloom/Sources/GemieExchange/GemieExchange.bloom:80:6`; el compilador sugiere `.topToolbar`). Bloom lo conoce en `main` y no en `claude/toolbar-rename`. Por eso la pantalla de
  conversación sigue siendo la mía (`Chat`, `ChatRows`, `ChatScreen`): sustituirla por `GemieExchangeScreen` (con un módulo `ExchangeRows` que porte el mapeo mensajes → `ExchangeRow` del SDK TS) queda **sin hacer**.
- **Sin hacer todavía**: `Notifications` para Activity; los menús «+» y «⋯»; la reverificación en el Pixel de los selects de Ajustes con el `Menu` anclado.

### Hito 5e: `GemieExchange`, `Notifications` y lo que dijo el compilador

- **`GemieExchangeScreen` compila y se ve en el Pixel** (`shots/v9/pixel-20-exchange.png`, referencia `gemies-intercambio.png`), pero **no es la pantalla de la conversación 1:1**: en la app RN
  `c/[id]/index.tsx` decide por `conversationDestination` (`ConversationDestination.bloom`): `kind == "gemies"` → `GemieBetweenGemies` (la conversación entre dos gemies, de solo lectura, ADR 0042, que
  monta `ExchangeThread`); con `memberAgentIds` → un grupo; si no, `ConversationScreen` (`GemieThread`, las burbujas con cabecera centrada, «Today», «2 messages with Mira», «Pepe is working…»,
  el compositor con micrófono: la columna izquierda de la captura). La nativa hace lo mismo: `/c/<id>` carga la conversación y, si es `gemies`, dibuja `GemieExchangeScreen` con las filas de `ExchangeKit`
  (`exchangeLines`, un port de `textExchange` de `sdk/src/components/thread/exchange-rows.ts` sobre las filas del hilo, con 4 pruebas); si no, mi hilo. En la vista previa, `gemies://c/preview-exchange` abre un intercambio de ejemplo.
  Lo que no sigue la captura: la cabecera apila dos botones Atrás (el de la pantalla empujada y el `toolbarLeading` del módulo; el módulo debería poner `.onBack(null)`), sin retratos (el `portrait` es vacío: la API no da el
  carácter del gemie por mensaje) y el grupo y el hilo 1:1 de Codex (`GemieThread`) siguen siendo míos: no hay un `.bloom` equivalente (`GemieThread` es TSX).
- **`Notifications` no compila a Kotlin** (Bloom `5c53f376a`): `bloom build android --target native` con `import Notifications` en Activity: `Notifications.kt:150: No parameter with name 'role' found`
  (`Notifications.bloom:199`: `.role(row.openable || row.unread ? .button : .none)` sobre un `HStack` se emite como argumento del constructor, con `Tokens.button`/`Tokens.none` sin resolver) y
  `Notifications.kt:215-216: No parameter with name 'font' found / 'leading'` (`Notifications.bloom:254-255`: `Skeleton("text").font(.md).leading("20px")`). Activity sigue siendo la mía hasta que Bloom lo arregle.
- **`SidebarBottomToolbarControls` solo dibuja el «+»**: el Kotlin generado de `SidebarBottomToolbar.bloom` es `ButtonGroup(content = { })`: `ToolbarGroup(searchAction, account)` con las dos vistas guardadas como
  propiedades `View` se emite **vacío** (el `createAction` suelto sí se llama). Repro mínima: `public struct T: View { let a: View; let b: View; var body: some View { HStack { Spacer(); ToolbarGroup(a, b) } } }` compilado con
  `bloom build android --target native` y mirando `.bloom/native/android/app/src/main/kotlin/bloom/gemies/<módulo>/T.kt`.
- **Etiqueta de la vista previa**: ahora «Preview» / «Vista previa», dentro de la barra de estado entre el reloj y los iconos; ya no tapa la X del cajón.
- **Sin hacer**: las secciones de Ajustes que piden cuenta con datos de ejemplo (Memoria, Personalización, Proactivo, Dispositivos) con los `.bloom` de `packages/app/src/features/settings/ui`; el menú «+» y «⋯».

### Hilo 1:1 (S1): lo que ya es del SDK y lo que se ha añadido

El hilo ya usaba del SDK `deliveredBubbleTexts` (las burbujas de una respuesta), `visitDateBreaks` y `ChatTranscript` (la etiqueta de día) y los nodos de Bloom `MessageBubble`, `Markdown` y `TypingBubble`; el stream
lo lee mi lector SSE y se pinta en la última burbuja con parar, reintentar y errores tipados. S1 añade lo que dibuja Codex y faltaba: **el nombre del gemie con su retrato sobre la primera burbuja de cada respuesta**
(`bubbleAuthor`, en `ChatKit`, con 2 pruebas) y la línea «<gemie> is typing…» antes de los puntos mientras responde. Captura: `shots/v10/pixel-s1-thread.png` (frente a `gemies-intercambio.png`, columna izquierda).
### Hilo 1:1 (S2): cabecera, «+» y enlace a la conversación entre gemies

Toolchain de Bloom `14f8e65d8` (los tres arreglos y `SuggestionStack` ya están: `Notifications` y `SidebarBottomToolbar` adoptados, ver abajo).

- **Cabecera** (`ChatHeaderTitle` en `Chat/ChatThread.bloom`): el retrato del gemie (o los de los miembros de un grupo, uno al lado del otro) y el nombre en una píldora, como el primer elemento de la lista (se va con las líneas: la lista abre por el final).
  El título de grupo es «Craft + Muse» (los gemies del grupo que el catálogo conoce, en el orden de `memberAgentIds`). Sin miembros (la portada de Alia) sigue el título corto en la barra. Prueba: `emu-s2-header-group.png`; vista previa: `gemies://c/preview-group`.
  Diferencias con `gemies-cabecera-*.png`: el botón de llamada de la derecha no está (las llamadas son S5) y la cabecera no queda fija sobre las líneas (en Codex sí).
- **«+» del compositor** (`AddMenu`): `Menu` de Bloom anclado (Archivos, Encuesta, Contacto, Ubicación, con sus iconos). **Los elementos aún no adjuntan nada**: el turno que envía la app es solo texto y no tiene partes de mensaje, así que cada uno deja la línea
  «Los archivos, las encuestas… aún no están disponibles en la app» sobre el compositor (no hay elementos muertos, pero tampoco tarjetas: `ChatPoll`/`ChatContact`/`ChatLocation` de `ChatAttachments` se usarán al pintar mensajes con esas partes y al poder enviarlas).
- **«N messages with Mira»** (`ChatExchangeLink`, `ChatKit/ExchangeLink.bloom`): el enlace bajo un mensaje a la conversación que su gemie tuvo con otros (retratos, «2 messages with Muse», chevrón); abre la conversación entre gemies. `exchangeCaption`/`exchangeRow` son puras y tienen 3 pruebas (portadas de
  `GemieConversationGroup.test.tsx`). **Falta el dato real**: la API no entrega aún en `ChatMessage` qué mensajes abrieron una conversación (`exchangeWith/Count/Id`); solo la vista previa los rellena.
- **Adoptado de Bloom `14f8e65d8`**: la portada de Alia usa `SuggestionStack` con las cinco tarjetas mock de `WelcomeSuggestions` (hoy con la tarjeta por defecto del nodo, no la de Codex: falta `renderDetail`/`renderSummary`); Activity usa `NotificationsFeed` del paquete app (se borran `ActivityTabs/ActivityCell/ActivityItem/ActivityBadge`
  y la barra de depuración de fixtures; los tipos `mention`/`gemie` pintan la campana por defecto de `NotificationBadge`); el cajón usa `SidebarBottomToolbarControls` (ya con buscar y cuenta).
- Los nodos `AiChatUserMessage`/`AiChatAssistantMessage` aún no existen en Bloom.
- Pixel: instalado (`/tmp/Gemies-release-v31.apk`), pero el dueño lo estaba usando (Instagram en primer plano) y no lo he tocado; capturas en el emulador.

### Hilo 1:1 (S3) y método del oráculo RN

**S3**: seleccionar, responder, copiar. El «⋯» junto a cada burbuja es un `Menu` de Bloom (Responder, Copiar, Seleccionar); pulsación larga también selecciona; con selección abierta cada burbuja lleva un círculo (la marca de `checkboxCircleFill` o un aro vacío) y un toque alterna;
la barra superior pasa a «N seleccionados» con cerrar y copiar (`Pasteboard.general.setString`). Responder deja la cita sobre el compositor (`ChatReplyBar`), el turno envía `replyTo: {messageId, segmentIndex}` (como `use-conversation-stream.ts`) y la burbuja enviada lleva la cita
(`ChatMessage.quote`). Todo lo puro está en `ChatKit` (`toggled`, `selectedText`, `stillSelected`, `replyTo`, `ChatStore.begin(reply:)`) con 8 pruebas, más una de `turnBody` con `replyTo`. **No verificado contra la API real** (sin cuenta): el id de la burbuja es el del mensaje que la app conoce; los mensajes recién enviados llevan
un id local que el servidor podría no resolver.

**Oráculo RN** (el dueño: la pantalla de Codex es la app RN, no una aproximación mía): `ai.gemies.app.dev.aliapreview` (app RN con fixtures, `fixtures/android/local-preview`) en un emulador propio (`gemies-oracle`, puerto 5572; mi app va en el mismo, con `ai.gemies.app.nativedev`),
rutas `gemies://__fixtures/demo-24`, `__fixtures/new-chat`… Las capturas están en `shots/oracle/rn-*.png` y las mías en `my-*.png`; `/tmp/diff.mjs` (con `png.mjs` del harness de Bloom) compara por franjas y escribe el lado a lado. **El APK de fixtures es de las 13:31 del 2026-12-04**; el de `localPreview` (21:19) es la app sin fixtures.

Qué dice el oráculo y qué se hizo:

| Pantalla | Oráculo | Mía | Diferencia (franjas: barra / contenido / compositor) | Falta |
|---|---|---|---|---|
| Portada de Alia con sesión | `rn-04-newchat.png` | `my-01-alia.png` | 97 % / 68 % / 67 % (casi todo es el fondo: ver abajo) | fondo ambiental (olas y velo de color), compositor con «+» dentro, micrófono y voz; la tarjeta del mazo con `renderDetail` |
| Chat 1:1 | `rn-03-chat.png` | `my-02-chat.png` | 91 % / 96 % / 62 % | las respuestas de Alia son texto sin burbuja (hecho para el hilo de Alia con `plain`, falta verlo con datos), pasos de herramientas y fuentes (S4), «⋯» de la barra con las acciones de la conversación |
| Grupo | (sin fixture de grupo) | `my-03-group.png` | — | oráculo de grupo |
| Cajón, Ajustes, Activity | `rn-05-sidebar.png` (cargó la ruta de pruebas) | — | sin medir | capturar con las rutas `__fixtures/general`, `memory`, `devices`, `personalization` |

Los porcentajes cuentan un píxel como distinto si algún canal difiere más de 24/255, y el fondo de la app RN es más claro que el liso mío (`#eaffe1` arriba frente a `#d7f8c6`: es `AmbientField`), así que un 60-70 % es solo eso hasta que llegue el nodo.

Hecho con el oráculo delante: la barra superior es **transparente** (`.topToolbarPlacement(.overlay)` + `.scrollEdge(.auto)`: las líneas pasan por detrás con el borde de scroll de Bloom), el compositor es `.bottomToolbar(…, { placement: "overlay", scrollEdge: "auto", keyboard: "follow" })`
(las líneas pasan por detrás del compositor y del área segura inferior), se quitó «Ask Alia» (`AliaNativeControl` y la hoja), el placeholder es «Ask me»/«Pregúntame» y el título de la barra desaparece en el chat y la portada, como en RN.
**El selector de potencia ya no está fuera del compositor** (en RN va dentro, en `modeControl`): no se dibuja hasta que el `Composer` de Bloom tenga el hueco (la rama `claude/chat-nodes` lo está añadiendo con `leading`, `modeControl`, `trailing`); `Preferences.power` y el envío de `model` siguen.

Huecos nuevos de Bloom (con su repro mínima):
- **63** `Checkbox` no es un nodo del backend Kotlin: `kotlin-compose: the Checkbox node is not supported by this backend yet` (`HStack { Checkbox(Binding(get: a, set: { _ in })) }`).
- **64** `.underlay(View)` no compila en Kotlin: `Unresolved reference 'bloomUnderlay'` (`Text("x").underlay(Text("y"))`); el gancho del fondo (`Shell/AppBackground.bloom`) espera a esto y al nodo del campo ambiental.
- **65** `ContextMenu(content, Item(...))` no está soportado: `the ContextMenu node is not supported by this backend yet` (por eso el «⋯» es un `Menu` con disparador visible, no un menú de pulsación larga).
- **66** Glifos que `bloom check` acepta y Kotlin no resuelve: `Icon(.fileCopy)`, `Icon(.checkboxBlankCircle)` (`Unresolved reference 'fileCopy'`); el icono `.reply` de Android se dibuja como un aro.
- **67** Falta en el `Composer` Kotlin: «+» (`leading`), `modeControl` (selector de potencia), micrófono y voz dentro de la píldora, y el estado expandido con foco (`expandOnFocus` no abre la tarjeta de cristal con «Ask me» arriba y la fila de controles abajo).

### Port de la conversación: origen de cada elemento (Bloom `5f7e8be9d`)

Leído línea a línea: `conversation-screen.tsx`, `GemieChatContent.tsx`, `ConversationInput.tsx`, `GemieParticipants.tsx`, `chat-top-toolbar-actions.tsx` (`agent-thread-screen.tsx` está en `features/agents/ui/`, y solo elige agente y grupo). Lo que dice el TSX y dónde está en `.bloom`:

| Elemento | Origen en el TSX | En `.bloom` |
|---|---|---|
| Alia = compositor píldora, texto sin burbuja; gemie o grupo = compositor `chat`, burbujas | `GemieChatContent.tsx:461` (`usesBubbles`), `:991` (`layout`), `conversation-screen.tsx:301` | `ChatComposerBar(alia:)` y `ChatThread(plain:)` |
| La píldora se expande al enfocar solo en la propia Alia | `GemieChatContent.tsx:992` (`expandOnFocus`) | `Composer({layout: "pill", expandOnFocus: true})` |
| Selector de potencia dentro del compositor, solo en la propia Alia con el permiso `power-selector` | `GemieChatContent.tsx:453` (`allowed`), `:642` (`modes`), `ConversationInput.tsx:503-550` (`modeControl`) | `modeControl: PowerSlot()` (sin comprobar el permiso: la app no lo lee aún) |
| «+» propio del compositor | `ConversationInput.tsx:536` (`addMenu`) | `leading: AddMenu(…)` |
| Cita de respuesta sobre el campo | `ConversationInput.tsx:479-492` (`ComposerBanner kind="reply"`) | `ChatReplyBar` (aún no el nodo `ComposerBanner`) |
| Barra superior transparente, líneas por detrás con borde de scroll, compositor en superposición | `GemieChatContent.tsx:1108-1112` (`floatingChrome`, `composerKeyboard="follow"`, `composerScrimExtent`) | `.topToolbarPlacement(.overlay)`, `.scrollEdge(.auto)`, `.bottomToolbar(…, {placement: "overlay", scrollEdge: "auto", keyboard: "follow"})` |
| Título de la barra: retratos apilados y nombre en cápsula, centrado, siempre visible, pulsable | `GemieParticipants.tsx:84-110` (`titleVisual`, `titleAppearance: 'capsule'`, `titleLayout: 'stacked'`, `titleAlign: 'center'`, `titleReveal: 'always'`, `onPressTitle`) | **Aproximado**: `ChatHeaderTitle` como primer elemento de la lista (el `TopToolbar` de Kotlin no tiene `titleVisual/Appearance/Layout`, solo `titleAlign`, `titleReveal` y un título de vista que se recorta a la altura de la barra: hueco 68) |
| Acciones de la barra: campana, menú de la conversación, llamada | `conversation-screen.tsx:240-253`, `chat-top-toolbar-actions.tsx` | **Pendiente** (menú con buscar, compartir, exportar, borrar, vaciar; llamada = S5) |
| Selección de burbujas, copiar, responder | `MessageSelection.tsx`, `ReplyTargetMarker.tsx`, `useReplyTarget.ts` | `ChatKit/ChatSelection.bloom`, `ChatRowActions` (sin saltar a la burbuja citada ni marcarla) |
| Preguntas de Alia sobre el compositor, barra de aprobación, estado «en cola», pestaña de estado, «volver a lo último», buscar, lista de turnos | `ConversationInput.tsx:589-604`, `GemieChatContent.tsx:1011-1031`, `:1159-1182` | **Pendiente** (S4 y siguientes) |
| Fondo ambiental | `GemieChatContent.tsx:705-727` (`AmbientField`) | `Shell/AppBackground.bloom` (gancho; falta el nodo y `.underlay`) |

Adoptado de Bloom `5f7e8be9d` (rama `claude/chat-nodes`): `Composer` con `leading`, `modeControl`, `trailing` y `emptyAction`. En Kotlin la píldora **colapsada** no dibuja `leading` ni `modeControl` (aparecen en la tarjeta expandida): en RN el «+» está dentro también colapsada (hueco 69). Capturas: `shots/oracle/my-01-alia.png`, `my-01b-alia-focus.png`, `my-03-group.png`. Faltan de esa rama los nodos `AiChat*`, la luz de Alia y el fondo ambiental (hay un `AiChatMessages.kt` sin commitear): adoptarlos cuando lleguen.

### Bloom `84dd9b747` (rama unificada)

Recompilado con `84dd9b747`: los selects de Ajustes son ahora el `SettingsSelect` de Bloom (se borró mi `SettingsMenuSelect`), con el `Menu` de cristal anclado a su control y la opción actual marcada (`shots/oracle/my-05-select.png`; Atrás lo cierra). El «+» pasó a `Menu` con «Compartir» como `Submenu` (`AddMenu`).
**Hueco 75 (regresión de `84dd9b747`, resuelto en `99ea8aae3`; numerado 70 antes de la fusión con la rama de Ajustes, que usa 71 a 74)**: un `Menu` en la ranura `leading` del `Composer` hace caer la app al arrancar, `java.lang.IllegalArgumentException: layouts are not part of the same hierarchy` (con `5f7e8be9d` funcionaba).
Repro: `.bottomToolbar(Composer($draft, {layout: "pill", expandOnFocus: true, placeholder: "Ask me", onSubmit: { _ in }, leading: Menu(Button(Icon(.add))) { Item("Files") }}), { placement: "overlay", scrollEdge: "auto", keyboard: "follow" })` en el hijo de una pantalla con `.topToolbar(...)`; `bloom build android --target native --release`, instalar y abrir; sin `leading` no cae (logcat: `FATAL EXCEPTION: main`).
Mientras no se arregle, el «+» no se dibuja (no lo compenso con otra cosa); el hueco 69 (píldora plegada con «+» y selector) no se puede comprobar por esto, sí el selector «Auto ⌄» dentro de la tarjeta expandida.

### Bloom `911817c18` (integración: menú de cristal, chat-nodes y arreglos)

Recompilado con `911817c18`. Adoptado: el «+» vuelve dentro del `Composer` (`leading: AddMenu`, con «Compartir» como `Submenu`; **hueco 75 resuelto**, sin caída; la píldora plegada lo dibuja: **hueco 69 resuelto**); la cabecera de chat y de grupo es el bloque de título del `TopToolbar`
(`titleAlign(.center)`, `titleLayout(.stacked)`, `titleAppearance(.capsule)`, `titleVisual { ChatHeaderVisual }`; **hueco 68 resuelto**, se borró mi cabecera dentro de la lista y queda un hueco en blanco, `ChatHeaderSpace`, porque la barra flota sin reservar sitio); el hilo de Alia dibuja los turnos con
`AiChatUserMessage` y `AiChatAssistantMessage` (los de un gemie siguen siendo burbujas de mensajería, como en `GemieChatContent.tsx:461`); y el fondo es el campo ambiental de Bloom (`AmbientField`) en `Shell/AppBackground.bloom`.
**`.underlay(...)` sigue sin compilar en Kotlin** (`Unresolved reference 'bloomUnderlay'`, hueco 64): el campo va en un `ZStack` detrás del contenido. Capturas: `shots/oracle/my-01-alia.png`, `my-03-group.png`.

**Barra inferior `.bare` de Codex (hueco 76, resuelto en `a37a60005`; numerado 71 antes de la fusión)**: la barra de pestañas de mi app es la del `NavigationStack(root:, tabs:)` del host, que dibuja `FloatingBottomBar` (cápsula de cristal con etiquetas) y no ofrece estilo; el nodo `BottomBar(...).style(.bare)` existe pero es independiente, y para usarlo habría que sacar las pestañas del `NavigationStack`
y perder el apilado de pantallas empujadas sobre ellas. Falta en Bloom un modificador del `NavigationStack` (por ejemplo `.tabBarStyle(.bare)`) que pase `BottomBarStyle.bare` a `FloatingBottomBar` (`Navigation.kt:548`). Repro: `NavigationStack(root: Route.a, tabs: [Tab(route: Route.a, title: "A", icon: "sparkling"), Tab(route: Route.b, title: "B", icon: "robot2")]) { … }`
no tiene dónde poner `.bare`; y el glifo `robot2` hay que comprobarlo en `Icons.kt`.

### Bloom `e073ba633`: `.underlay`, fuentes e imágenes empaquetadas, contenido bajo las barras

- **`.underlay(AppBackground())`** (hueco 64 resuelto): el campo ambiental ya no va en un `ZStack`, es el fondo de la pantalla (hilo y portada de Alia).
- **Contenido bajo las barras**: `.topToolbarPlacement(.overlay)` + `.scrollEdge(.none)` arriba y `.bottomToolbar(…, {placement: "overlay", scrollEdge: "none", keyboard: "follow"})` abajo, en todas las pantallas de chat: las líneas pasan por detrás de la barra transparente y del compositor y del área segura inferior, y el borde de scroll ya no pinta la barra de estado con el color de la página.
  `ChatHeaderSpace` se queda: es el hueco del bloque de título (retratos y cápsula) sobre la primera línea de un hilo corto, no una compensación del borde. El bloque sigue algo a la derecha del centro de la pantalla en el grupo (Bloom lo centra en lo que queda tras los botones de la izquierda); es de Bloom.
- **Fuentes e imágenes empaquetadas**: `App(fonts:, resources:)` en `Package.bloom` empaqueta Inter (`InterVariable.ttf`), la cara de display (`BlomusModernus-Regular/Bold.ttf`) desde `@oxy.so/bloom/src/fonts/assets` (como la web) y `gemies-icon.png` y `gemies-welcome.webp` desde `packages/app/assets/images`; `Image("gemies-icon", "")`. Se borraron `Shell/BrandMark.bloom` y `Shell/WelcomeArt.bloom` (los `data:` de gaps 47).
  Las fuentes viven en `packages/native/Resources/Fonts/` (copiadas de `@oxy.so/bloom/src/fonts/assets`, las mismas que carga la web) y `App(fonts:)` las nombra con rutas del paquete, así que un clon limpio compila sin `node_modules`. Licencias junto a ellas: `Inter-OFL.txt` (Inter, SIL Open Font License 1.1, © The Inter Project Authors) y
  `Bloom-LICENSE.txt` (la licencia de `@oxy.so/bloom`, la de BlomusModernus, la cara de display de Oxy). Las dos imágenes (`gemies-icon.png`, `gemies-welcome.webp`) están copiadas en `packages/native/Resources/Images/` (son los archivos de `packages/app/assets/images`, byte a byte) y `App(resources:)` las nombra ahí: la app RN que las aloja se retirará cuando la nativa la sustituya y la nativa no depende de sus carpetas.
## Hito 6 (2026-12-05): Ajustes con cuenta, Activity y Connectors

Rama `claude/native-settings` (desde `claude/gemies-native` `3a97df340`). Bloom `e073ba633` (rama `claude/bloom-integration`, compilado en
`.android-build/bloom-toolchain/e073ba633-target`). Emulador propio `gemies-settings` (`emulator-5574`); el Pixel solo recibió `adb install -r`, sin abrir.
Capturas en `.android-build/gemies-bloom/claude-check/native-settings/shots/v11/` (`rn-*.png` es el oráculo, la app RN con fixtures; `b-*`, `d-*`, `k-*`, `l-*`,
`n-land-*`, `o2-*` son la nativa). Todo lo de abajo se vio **con la vista previa** (datos de ejemplo); **nada de lo autenticado se ha probado contra la API real** (sin cuenta):
las formas están escritas desde las rutas de `packages/api` y probadas con 25 pruebas nuevas.

### Ajustes con cuenta (rebanada 1)

- **Se importan los `.bloom` de la app RN, no se copian.** `packages/app/bloom/Package.bloom` declara dos módulos con `path:`
  (`SettingsSurfaces` = `src/features/settings/ui`, `DeviceSurfaces` = `src/features/connections/ui`): un módulo es un directorio de `.bloom`, así que los
  archivos siguen donde los lee Metro. Compilan a Kotlin tal cual (`MemorySettings`, `PersonalizationSettings`, `ProactiveSettings`, `DevicesOverview`, `DeviceDetails`)
  y `bloom check` de `packages/app/bloom` sigue en verde.
- Módulos nuevos: `AssistantKit` (borrador de preferencias con su «cambiado», conjuntos cerrados, store; 10 pruebas), `Assistant` (las páginas), `Api` (formas `ApiMemory`,
  `ApiEmailAlerts`, `ApiDevice`, y las llamadas), `Session` con `put`, `patch` y `remove` (`authenticatedSend` de OxyHost, con el refresco tras un 401).
- **Memoria** (`GET /memory`, `PUT /memory/settings`): el interruptor «Use in AI responses» y «Open Nilo». **Personalización** (`PUT /memory/preferences`, que
  reemplaza el bloque entero): idioma, longitud y personalidad; guardar y cancelar son dos botones redondos de la barra superior que solo aparecen con un cambio. La
  descripción de la personalidad es el saludo del catálogo, no la frase en streaming de la web. **No hay fila de voz**: la API no guarda la voz (`PUT /memory/preferences`
  nombra solo `language`, `tone` y `responseLength`), y una fila que no hace nada es peor que no tenerla. **Notificaciones** (`/notifications/email-alerts`): el interruptor de Alia.
  **Dispositivos** (`GET /devices`, `DELETE /devices/:id`): lista, ficha y «Disconnect device» con confirmación; los permisos y los gemies permitidos se ven y no se cambian
  (`PATCH /devices/:id` exige la clave del propio teléfono) y «Este dispositivo» no está (emparejar es un `extern native`: contactos, llamadas, ubicación, calendario y mensajes).
- **Modelos locales no está**: ofrecer los modelos de este dispositivo necesita el relé por WebSocket (hueco 16) y que el manifiesto admita `http://` del servidor local (hueco 40);
  un interruptor de consentimiento sin eso no haría nada. Sigue la página «aún no está en la app nativa».
- **Skills, Facturación y Cuenta** ya estaban y se miraron con la vista previa (`h-settings*.png`, `m-*.png`): sin cambios salvo el margen. Los textos del catálogo nativo
  coinciden con los de la web salvo `settings.title` («General» frente a «Settings»), `billing.title` y `billing.credits`, que son del modelo propio de cada pantalla.
- Cadenas: las claves `settings.*`, `memory.*`, `common.*` y `gemie.connectors.*` de la web, con los `{{x}}` convertidos a `%{x}`.

### Búsqueda y barras (rebanada 2)

- La búsqueda de una barra superior flotante es una cápsula entre dos botones redondos; el campo medio medía 36 pt entre botones de 44. `Search(...).size(.lg)` (44 pt) la
  iguala: menú de Ajustes, catálogo, Skills, Activity y Connectors (`j-search.png`). Los selects de Ajustes ya eran el `SettingsSelect` de Bloom con el `Menu` de cristal.
- Las páginas de Ajustes toman el margen de 20 pt de la app RN y holgura abajo para la barra de gestos.

### Activity (rebanada 3)

- Lee `GET /notifications` como la bandeja de la web: Chats y Tasks son el `type` de la API, páginas de 30 al llegar al final de la lista (`nextOffset` cuenta lo que mandó la API, descartadas
  incluidas), tirar para refrescar, búsqueda sobre lo cargado (sin acentos), marcar leída al abrir (`PATCH /:id/read`) y abrir su destino (página de Ajustes, gemie o conversación; el
  `data.path` solo si es una ruta de esta app), descartar (`PATCH /:id/dismiss`), «marcar todas» (`POST /read-all`) y el engranaje a Notificaciones. Un fallo de acción abre un diálogo del
  sistema (`alert`); una primera lectura fallida ofrece «Retry»; mientras lee, el esqueleto de Bloom. Se usa `NotificationsFeed` del paquete app, que ahora **sí compila** a Kotlin.
- Las reglas (secciones por día local, edad corta, offset, búsqueda, destino) son un port de `notification-feed.ts` / `notification-center-items.ts` con 10 pruebas; los textos son
  `pages.notifications.*` de la web en lugar de los de Mention. Se borraron `ActivitySource`, su fixture y las filas de Mention.
- Con la vista previa el estado no persiste entre pestañas (cambiar de filtro vuelve a leer los datos de ejemplo): es de la vista previa, no de la pantalla.

### Connectors y pantallas pequeñas (rebanada 4)

- `/connectors` es la tienda (`GET /mcp/registry`: búsqueda, chips de categoría con los recuentos de la API, insignia de confianza, herramientas, «Show more») y Ajustes → Connected
  lista las cuentas (`GET /mcp/installed`: estado, quién la usa) con «Disconnect» (`DELETE /mcp/:id`, que puede dar 502 si el proveedor no revoca). **Conectar abre la web**: el
  inicio de sesión en el proveedor es OAuth y no está en la app. El logo de un proveedor (`Avatar` con la URL de la API) **no se ha visto** (la vista previa no lleva logos).
- Onboarding: las pantallas de `features/onboarding` son de la cuenta de Oxy (clave, invitaciones); la app nativa entra con «Sign in with Oxy», así que no hay equivalente. Skills (importar)
  ya estaba y se ve bien (`m-import.png`).

### Adaptativo (rebanada 5)

- Todas las pantallas de esta rama guardan una columna de 640 pt centrada en horizontal (`n-land-*.png`: Memoria, Connectors, Skills, Facturación); la lista de Activity, que es un
  `VirtualList` y debe ser la raíz de su pantalla, se centra con `Spacer()` a cada lado (`o2-land-activity.png`). **No hay rejilla de dos columnas** (p. ej. los planes) porque no
  encontré cómo leer el ancho de la ventana desde `.bloom`.

### Huecos nuevos de Bloom (`e073ba633`)

71. **Un argumento de vista opcional con un condicional no compila en Kotlin**: `DeviceDetails(..., feedback: cond ? Text("x") : none, ...)` emite `(if (cond) … else null)` y Gradle falla
    con `Argument type mismatch: actual type is 'Unit?', but '@Composable() ComposableFunction0<Unit>?' was expected`. Se pasa siempre una vista (`AssistantNoticeLine`, que no dibuja
    nada con la línea vacía).
72. **`return` dentro de un cierre `Task { }` se emite tal cual y no compila**: `Task { let ok = await confirm(...); if !ok { return }; ... }` da `'return' is prohibited here`. Se reescribe con `if ok { … }`.
73. **`.frame(maxWidth:)` sobre un `VirtualList` lo deja pegado al borde de inicio**, no centrado; hay que ponerlo entre dos `Spacer()` de un `HStack`. No hay `.frame(alignment:)` ni un contenedor que centre.
74. **En un worktree de Git de Gemies, `../../../oxy` cae en `Gemies/.worktrees/oxy`** (hueco ya conocido de «Sesión de Oxy»): para compilar aquí se enlazó ese directorio, ignorado por git
    (`.worktrees/`), al worktree de oxy; no se tocó ningún archivo del repositorio.

### Línea fusionada (`claude/native-merged`), Bloom `f878b0d82`

- **Regresión del cajón** («Your Gemies» solo mostraba Alia): no venía de la fusión. Las gemies propias (`CatalogStore.mine`) solo se leían al abrir la pestaña de en medio, así que con otra pestaña al arrancar el cajón no las tenía (las capturas anteriores se hicieron con esa pestaña ya abierta). Ahora las lee la raíz de la app al arrancar y cuando cambia la sesión o la vista previa
  (`loadMyGemies`, `.task(id:)` de `App`), con `ownGemiesSource` en `CatalogKit` y una prueba que fija de dónde salen. Captura: `shots/oracle/my-07-drawer.png` (Alia, Craft, Muse y Sophos con retratos al abrir en la portada).
- **Barra de pestañas `.bare`**: `.tabBarStyle(.bare)` en el `NavigationStack` (hueco 76 resuelto): tres iconos (destello, robot `robot2`, campana), sin cápsula ni etiquetas, una placa en la pestaña activa. Captura: `shots/oracle/my-06-bar.png`. Sin medir la etiqueta flotante al arrastrar ni minimizar con scroll.

### Dos avisos del Pixel con la v46 (investigados en el emulador)

1. **Teclado y selector de potencia abiertos al arrancar (`shots/v46/01-alia.png`)**: **no se reproduce**. Arranque en frío tras `force-stop`, 3 veces con el tema claro y 2 con el oscuro (`cmd uimode night yes`): la app abre con el compositor plegado, `mInputShown=false` y sin selector. El código no enfoca nada al arrancar (no hay `autoFocus` en `Chat`, `Alia` ni `Catalog`) y `ComposerPowerControl` arranca con `choosing = false`.
   La captura muestra el selector («Power XHigh», el panel de elegir) abierto, que solo se abre al pulsar el control; la hipótesis es un toque que cayó sobre el compositor al abrirla, que lo despliega y abre el teclado (el compositor se expande al enfocarlo, `expandOnFocus`) y el control está dentro de la tarjeta expandida. Si vuelve a pasar sin tocar nada, hace falta el `logcat` de ese arranque.
2. **Compositor plegado sin «Ask me» ni selector (`02-gemies.png`)**: en el emulador el plegado **sí dibuja el placeholder** «Ask me», en claro y en oscuro (`shots/oracle/cold-dark.png`, `my-06-bar.png`); no lo dibuja en la captura del Pixel, que no consigo explicar con el mismo APK (¿el texto, de color atenuado, sobre el fondo ambiental de ese momento?).
   **Hueco 77 (cerrado: el dueño no quiere el icono plegado)**: lo que sí faltaba era el icono del selector de potencia en la píldora plegada. El `Composer` de Kotlin dibuja `compactModeControl` (una vista) junto al «+» cuando se le da, pero no dibuja `modeControl` plegado, y el SDK no tiene una forma compacta de `ComposerPowerControl` (RN dibuja ✦). Repro: `Composer($d, {layout: "pill", expandOnFocus: true, placeholder: "Ask me", modeControl: Text("High")})` plegado muestra solo «+», el campo y enviar.
   No inventé un icono propio: hace falta que Bloom defina qué es el selector plegado (o que el SDK dé `compactModeControl`).

**Selector de potencia plegado**: se probó un modo `compact` de `ComposerPowerControl` (el destello ✦ en `compactModeControl`) y el dueño lo descartó: el selector ya está con su texto («Auto ⌄») en la tarjeta expandida. La píldora plegada queda «+ Ask me … enviar» y el modo compacto se borró del SDK (la app RN no cambia).

### Color de fondo medido (claro y oscuro), contra el oráculo RN

Muestreado con `png.mjs` en regiones vacías (`/tmp/px.mjs`) sobre capturas a 1080x2400 del mismo emulador (`shots/oracle/rn-dark-*.png`, `my-dark-*.png`) y de las referencias de Codex (`gemies-bienvenida-web-abierta.png`):

| Zona (oscuro) | Referencia Codex | Oráculo RN | Mía (Bloom Kotlin) |
|---|---|---|---|
| Página (región vacía) | `#20381b`–`#253e1f` | `#203b19` | `#001200` |
| Tarjeta del mazo | — | `#34512b` | `#25411d` |
| Botón redondo de la barra | — | `#37572e` | `#1b321b` |
| Compositor plegado | — | `#38592f` | varía con el campo (`#867b4a`/`#6d7035`) |

En claro coincide: la página lisa es `#d5f8c6` en las dos (token `background` del preset `gemies`); en el hilo de RN sube a `#eaffe1` (tono de `card`, `#edffe1`, más el velo del campo).
**Causa**: en el esquema oscuro del preset `gemies` el token `background` es `#001200` (`tokens.json`, `color/gemies/dark/background`, el mismo en el `@oxy.so/bloom` 24.3.0 de RN y en Bloom) y `card` es `#203b19`; lo que pinta la pantalla de RN en oscuro es `#203b19` (el token `card`), y el runtime Kotlin pinta `background`.
No lo pisa la app (`AppBackground` solo pone el campo, sin colores propios). Pendiente de Bloom: decidir cuál es el fondo de página en oscuro del preset (la referencia pide `#203b19`) y cómo lo resuelve `Colors.page`/`screenBackground` en Kotlin; repro: `Text("x").colorPreset(.gemies).colorScope(.dark).screenBackground(.background)` sobre `#001200` frente a la `bg-background` de RN en `#203b19`.
**Antes/después**: sin cambios todavía (`#001200`); no apliqué `.screenBackground(.card)` por pantalla para no esconder el hueco en la app.
**Toolbar y burbujas (punto 4)**: en el oráculo RN el contenido pasa por detrás de la barra transparente sin difuminado ni borde (el código del chat se ve bajo los botones); así que el choque de la cápsula del título con el texto es el comportamiento de RN: no hay `.scrollEdge(.auto)` que lo evite sin teñir la barra de estado. El compositor de RN sí desenfoca el contenido de detrás (cristal esmerilado); el nuestro deja pasar los colores del campo sin desenfocar (Bloom).

### Cámara en el menú «+» y adjuntos

- **Menú «+»** como en RN (`add-menu.tsx`): Cámara, Fotos, Archivos y «Compartir ›» con Encuesta, Contacto y Ubicación. «Cámara» abre `CameraSheet` (`Chat/CameraSheet.bloom`): un panel inferior negro con atrás, disparo (desactivado) y «⋮», que dice «La cámara aún no está disponible en la app». **Diferencias con la captura del dueño**: el panel sale con el asa y los márgenes del `BottomSheet` de Bloom
  (no a todo el ancho con solo las esquinas superiores redondeadas) y los botones salen como cuadrados redondeados con `shape(.circle)` dentro de un `frame` cuadrado. Falta el nodo de vista previa de la cámara, el permiso y el panel (los hace Bloom, rama `claude/dom-web`).
- **Modelo de adjuntos**: `ChatKit/Attachment.bloom` (`ChatAttachment`, `attachmentVerdict`, `withAttachment`, `withoutAttachment`, portado de `attachment-intake.ts`: vacío, más de 20 MiB, imagen o documento) con 2 pruebas. **Cómo envía RN los adjuntos**: no hay ruta de subida: una imagen se mete en la petición como parte `image_url` con una URL `data:` (`attachment-utils.ts`; 20 MiB como tope por el base64 en memoria) y los documentos no se incluyen de la misma forma.
  El turno nativo envía solo texto (`turnBody`: un `content` de cadena): hueco para enviar partes (`content` como lista de `{type: text}` e `{type: image_url}`); repro: elegir una foto y enviar, la foto no viaja.
- **Estados del compositor de las capturas de ChatGPT (reposo, expandido con adjuntos, grabando)**: lo que Bloom no da en el compositor píldora de Kotlin: (1) fila de miniaturas de adjuntos con ✕ (`ChatComposer` tiene `attachments`, pero solo con `id/name/caption/progress`, sin imagen, y el pulsador no lo admite: `Composer({layout: "pill", attachments: …})` no está entre sus opciones); (2) sugerencias contextuales sobre la píldora (existe `suggestions` solo en `ChatComposer`);
  (3) estado de grabación con ondas (puntos sin voz, barras con el volumen), cancelar ✕, parar ■ y enviar; (4) placeholder centrado en reposo; (5) la cápsula de la barra superior con dos iconos (voz y chat temporal) y la píldora verde con el micrófono al grabar. No dibujé nada de eso en la app.

### Bloom `a931debc4` (v49)

Adoptado el commit `a931debc4` (página oscura con `card`, hueco de 8 dp entre la barra que sigue al teclado y el teclado, el `underlay` bajo la barra de estado y el recorte de cámara, `.aliaLight()`, `ContextMenu`, medidas del menú de cristal). Medido en el emulador con `shots/oracle/v49-*.png`:
página oscura `#203b19` (antes `#001200`; el oráculo RN y la referencia: `#203b19`), la tarjeta del compositor plegado sobre ella sin franja negra arriba (el recorte de cámara no se mide en el emulador: no tiene recorte), hueco entre el compositor y el teclado ≈ 22 px (8 dp a 2,6 px/dp, `v49-dark-keyboard.png`).
La app no tenía rellenos de color ni de hueco que quitar. `.aliaLight(.xl)` va en el compositor píldora de Alia (la pestaña Alia). **No gobierno `paused`**: ninguna modificación de vista dice a un compositor que su pantalla dejó de estar delante (`.onScreenFocus/.onScreenBlur` solo existen en pantallas, `B0501` en un `HStack`); la luz descansa sola con las animaciones del sistema apagadas.

### Bloom `61384e8a2` (v50, integración definitiva)

Adoptado: `.menuWidth(361)` en el menú del «+» (la medida de la web); el `CameraSheet` a sangre (`.edgeToEdge()`, `.presentationCornerRadius(40)`, `.presentationBackground(.card)`, `.dragIndicator(.hidden)`) con botones circulares (`.corner(.full)`): se acabó el asa y los márgenes (`shots/oracle/v50-camera.png`; sigue sin vista previa, dice que la cámara no está disponible);
`ContextMenu` (pulsación larga) en cada burbuja con Responder, Copiar y Seleccionar, como el `TurnMenu` de RN (`v50-longpress.png`), que sustituye a mi pulsación larga que iniciaba la selección; el `Checkbox` real en la selección y el glifo `fileCopy` en Copiar; `replyLine` para Responder. Los huecos de Bloom resueltos y ya cerrados en esta línea: 63 (`Checkbox`), 64 (`.underlay`), 65 (`ContextMenu`), 66 (glifos), 68 (bloque de título), 69 (píldora plegada), 75 (menú en `leading`) y 76 (`.tabBarStyle(.bare)`); el 67 sigue en lo que aún falta del compositor (adjuntos, grabación, sugerencias, placeholder centrado).
`bloom test`: 98 pasan. Una mejora que sigue siendo nuestra: el panel de la cámara no cubre la franja bajo la barra de navegación del sistema (queda una tira clara abajo).

### Micrófono y voz en el compositor (v51)

El compositor de Alia lleva a la derecha el micrófono (`onMicrophone`, el dictado) y el botón de voz en coral (`emptyAction`, el `GemieVoiceButton` del SDK en `placement: composer`, tono `action`: `GemieChatContent.tsx:945-953`, `ConversationInput.tsx:571`), que cede su sitio al envío al haber texto, como en RN (`shots/oracle/v51-alia.png`).
Los chats de un gemie y de un grupo llevan el micrófono de la barra de mensajes; la llamada de un gemie es el botón del teléfono de la barra superior (S5) y un grupo no tiene voz (`GemieChatContent.tsx:902-908`). **Ninguno hace nada todavía**: tocarlos deja el aviso «El dictado y la voz aún no están disponibles en la app» sobre el compositor.
Huecos: el dictado necesita el permiso del micrófono y la transcripción (`useDictation`, `/v1/audio`); la voz, la sala de llamada (S5). El glifo del botón de voz de RN (`VoiceModeIcon`, un altavoz con rayos) no está en el juego de Kotlin: uso el megáfono, el más cercano.

### Cajón: los tres botones de arriba y el «New» de abajo (v54), y Bloom `17ccd35ae`

Medido en el oráculo RN (`shots/oracle/rn-drawer-dark.png`, el cajón abierto en el emulador): bajo logo, «Gemies» y ✕ hay una fila de **tres botones de la misma altura** (≈113 px, 43 dp; 200 px de ancho cada uno y 22 px, 8 dp, entre ellos): buscar y catálogo en cristal oscuro, y «+» en lima (`#1dd406`) que abre el menú de crear
(Chat nuevo «Habla con Alia», Crear un Gemie, Chat de grupo, Crear tu equipo); después «Connectors». **Abajo**: «Support, Privacy Policy, Terms of Service, Settings» y el pie `SidebarBottomToolbarControls` con **«New» en lima** (lápiz y texto, cápsula) a la izquierda y la cápsula buscar|cuenta a la derecha.
Hecho: la fila superior (`DrawerActions`: búsqueda, catálogo y «+» con su `Menu`), «New» en lima en el pie (`createAction` del mismo `SidebarBottomToolbarControls`) y fuera mi fila «Gemies» del cuerpo del cajón (el catálogo es el botón de arriba). Lima = `.tint(.vivid)` (`#22da0a` medido frente a `#1dd206` del oráculo; `.action` y `.primary` salían magenta).
**Hueco 77 (Bloom)**: `ConversationSidebar`, el componente que en RN dibuja esa fila, el listado y el pie, **no es un nodo del backend Kotlin** (`kotlin-compose: the ConversationSidebar node is not supported by this backend yet`; repro: `ConversationSidebar([Item(id: "a", title: "A")], $active, {})` en cualquier vista y `bloom build android --target native`), así que la fila está compuesta con `Button`/`Menu` de Bloom en `Drawer.bloom`
(el aviso del dueño pedía «esos componentes»: hay que pedir el nodo). Las tres opciones de crear distintas de «Chat nuevo» abren `gemies.ai` en el navegador (no hay pantalla nativa de crear gemie, grupo ni equipo).
Con Bloom `17ccd35ae` (contenido bajo la cámara): las burbujas pasan bajo la barra transparente y se ven desde la parte alta de la pantalla al hacer scroll (`v54-cutout-scroll.png`), pero **no pude medir y=0..172 con el recorte alto**: el emulador pone encima una banda del sistema de 192 px («No internet connection») que tapa justo esa zona; lo ha de ver el dueño en el Pixel.

### Botón de voz: glifo y color (v55)

- **Glifo**: ya no es el megáfono: es el de `VoiceModeIcon.tsx` (el altavoz con rayos que lleva el botón en RN y en la captura de Codex), el mismo contorno renderizado en blanco a 96 px (`Resources/Images/voice-mode.png`, empaquetado con `App(resources:)`, dibujado con `Image("voice-mode")`). Comparado con el recorte de `gemies-bienvenida-web-abierta.png`: la misma forma y rayos.
- **Color**: el token es el que usa RN, tono `action` (`GemieVoiceButton`, `placement: composer`; en la app, `.tint(.action)`). Medido: el botón de la referencia de Codex es `#a63875` (web, oscuro) y el mío en el Pixel `#c4408b` (v54, oscuro) y `#c04a8f` en claro en el emulador: es la misma familia (magenta), no coral; la diferencia viene de cómo Bloom Kotlin rellena el tono sólido (más claro) y del fondo, no de un color puesto a mano.
  Si el dueño quiere el tono más oscuro de la referencia, es del relleno `solid` de `.action` en Kotlin (hueco de Bloom); no lo he tocado.
- **Altura de la píldora**: ≈46 dp en el Pixel (y=2018–2145 a 2,75x): no la ajusto; se adopta con el hash de Bloom que la sube a 52 dp (`ComposerPillBase`).

### Bloom `b0a83182a` (v56): la píldora a 52 dp

Adoptado: la píldora del compositor mide 52 dp con los controles (+, micrófono, voz) de 36 dp a 8 dp del borde (`ComposerPillBase.tsx`). Medido en el emulador (`shots/oracle/v56-alia.png`): píldora ≈134 px de alto a 2,6 px/dp ≈ 51 dp; disco de los controles ≈92 px ≈ 35 dp. El «+», el micrófono y el botón de voz quedan en la misma fila, con la misma forma que RN.
Color del botón de voz: se mantiene el tono `action` que RN pasa a `GemieVoiceButton` (la referencia de Codex mide `#a63875`, magenta, no coral; no hay otro tono con el que RN lo dé).

### Cámara real (v57, Bloom `487e08732`)

`CameraSheet` es ahora el panel real (`CameraPanel`, `Chat/CameraSheet.bloom`): `CameraController` + `CameraPreview` de Bloom en un `BottomSheet` `.detached(false).dragIndicator(.hidden).material(.flat).presentationCornerRadius(34).bleed()` (el `.edgeToEdge()` desapareció), con los controles encima y `.safeAreaPadding(.bottom)`: atrás (círculo con flecha), disparo y «⋮» (Linterna con marca, Girar la cámara).
Al abrir pide el permiso (`Permissions.request(.camera)`): `.blocked` o `.denied` dejan un aviso sobre la vista previa («La cámara está bloqueada: permítela en los ajustes del sistema»); **no hay botón que abra los ajustes** (la API de Bloom no ofrece un `openSettings`, el ejemplo del repo lo usa como pseudocódigo). El manifiesto recibe `CAMERA` solo (`aapt dump permissions`: `android.permission.CAMERA`).
Verificado en el emulador `gemies-oracle` (cámara trasera emulada): la hoja del permiso del sistema, el panel con los controles (`v57-camera.png`) y el disparo: la foto vuelve como un `ChatAttachment` y sale como una miniatura con ✕ sobre el compositor (`v57-after-shot.png`), que es una fila compuesta aquí (`AttachmentStrip`: el compositor píldora de Kotlin no tiene fila de adjuntos).
Cosas por hacer o que no pude comprobar: (1) **el envío**: el turno nativo sigue enviando solo texto; falta mandar la foto como parte `image_url` con una URL `data:` (necesita leer el archivo en base64: no he encontrado API de lectura de ficheros en la biblioteca estándar de Bloom para eso), así que la miniatura no viaja todavía; (2) la vista previa salió en blanco en el emulador (la escena emulada no se distingue en esta captura) y no la he podido ver con imagen real: lo ha de mirar el dueño en el Pixel; (3) la miniatura sale centrada en lugar de empezar en el borde izquierdo; (4) el glifo de «Girar la cámara» es `repeat2` y el de la linterna `lightbulb` (no hay glifos de cámara frontal/linterna en el juego de Kotlin).

### Foto con el mensaje, ajustes y glifos de la cámara (v58, Bloom `169aed7b3`)

- **Envío de la foto**: la foto se convierte con `await photo.dataURL(maxSide: 2048, quality: 0.85)` en `ChatAttachment.dataURL` (nunca se dibuja como texto), el borrador de adjuntos es `ChatKit/ChatDraft.bloom` y el turno lleva la parte de imagen: `turnBody` pone en `content` el texto y, detrás, una parte `{type: "image_url", image_url: {url}}` por foto (como el SDK de RN), y un turno con foto vale sin texto. Un reintento conserva las fotos (`ChatStore.lastImages`).
  Pruebas: `ApiTests` (el cuerpo con dos fotos: la parte `text` y las dos `image_url`, y el cuerpo sin fotos sigue siendo una cadena) y `ChatTests` (el borrador entrega sus imágenes en orden y se vacía). **No lo he comprobado contra un servidor**: la vista previa no manda nada a la red y no tengo un backend local con sesión; solo está probada la construcción del cuerpo, no que la API acepte esa foto.
  La burbuja enviada no enseña todavía la foto (solo el texto). Los documentos adjuntos no viajan (RN tampoco los mete como `image_url`).
- **Cámara bloqueada**: el aviso lleva el botón «Abrir ajustes» con `Permissions.openSettings()`; **no lo he podido probar** (no tengo cómo dejar el permiso en `.blocked` en el emulador).
- **Glifos del menú «⋯» de la cámara**: `.cameraSwitch` (girar) y `.flashlight` (linterna).
- **Cámara en el emulador**: con la escena virtual la vista previa se ve (cuadros de colores); el disparo vuelve como miniatura con ✕ (`v58-after-shot3.png`; si se toca el disparo antes de que la cámara esté lista no pasa nada). **La miniatura sale vacía** (el color de fondo): el `Image` no pinta la copia reducida (`file:`) que da `CapturedPhoto.thumbnail`; no está resuelto.
- El `compactModeControl` no existe ya en mi código (se retiró con el destello); el «+» único y la barra sobre las pestañas son de Bloom `669ad46f0`.

### Estados del compositor y burbuja con foto (v59, Bloom `ba6a3fdd2`)

- **Adjuntos del compositor**: borré mi fila de miniaturas (`AttachmentStrip`) y uso las opciones del `Composer` píldora: `attachments` (mosaicos con ✕: `DraftTile{id,name,kind,src}`, con `src` = la copia local de la foto, no la URL `data:`) y `onRemoveAttachment`. **La miniatura sigue saliendo vacía** (`v59-attached.png`): con la imagen de la cámara en el emulador el mosaico no pinta la foto
  (probé con la copia reducida `CapturedPhoto.thumbnail` y, si no hay, con `CapturedPhoto.url`). Repro para Bloom: `attachments: [Tile(id: "a", name: "p.jpg", kind: "image", src: photo.url.absoluteString)]` tras `await camera.capture()` (con `-camera-back virtualscene`): mosaico gris sin imagen.
- **Sugerencias** sobre la tarjeta cuando hay adjuntos (`suggestions` + `onSelectSuggestion`): «Extract the text» con uno; con dos fotos también «Compare the images» y con dos adjuntos «Compare the files» (los textos de las capturas de ChatGPT, en/es). Elegir una **rellena el borrador** con su texto (no envía).
- **Grabación**: el micrófono pide el permiso del micrófono (`Permissions.request(.microphone)`) y avisa («El dictado necesita el permiso del micrófono» / «aún no está disponible»), pero **no entra en el estado `recording` ni inventa niveles**: la biblioteca estándar de Bloom no tiene grabadora ni nivel de audio (`Permissions.microphone` es lo único; no hay `AudioRecorder`, ni `levels`, ni transcripción).
  Repro para Bloom: no existe un `AudioRecorder`/`MicrophoneLevel` en `Bloom` que dé niveles `[Double]` y el audio grabado; hace falta eso (y la transcripción vía `/v1/audio`, que es de la API) para alimentar `levels` y `onSendRecording`.
- **Placeholder centrado en reposo**, «+», micrófono y voz coral: como en el oráculo (`v59-attached.png`).
- **Burbuja con la foto enviada**: `MessageBubble` admite contenido de vista; un mensaje con fotos se dibuja con las fotos (la copia local, 180 dp) sobre el texto en una sola burbuja (`ChatMessage.pictures`). Probado en la construcción del mensaje (`ChatTests`); **no la he visto en pantalla** (en la vista previa un envío no toma las fotos de la cámara porque el mosaico vacío no deja ver si se envió).

### Toolbar transparente, navegación del cajón y un solo compositor (v60, Bloom `e58c1a9ae`)

- **Toolbar superior transparente en todas las pantallas** (Activity, Settings y sus páginas, Skills, Connectors, Catálogo, Facturación, detalle de gemie, portada sin sesión…). La causa era que solo el chat y la portada llevaban `.scrollEdge(.none)`: sin él, Bloom pinta su *scroll edge* por defecto (el color de la página sólido sobre la barra de estado y degradado sobre la fila de la toolbar), que es lo que se veía opaco. RN lo hace global (`BloomProvider scrollEdge="none"`, `packages/app/app/_layout.tsx:132`); el nativo no tiene ajuste de aplicación, así que cada pantalla lleva `.scrollEdge(.none)` (19 sitios). El contenido pasa por detrás de los botones de cristal sin barra ni línea (`shots/oracle/v60-settings-scrolled.png`). La fila de pestañas de Activity (`All/Chats/Tasks`) forma parte de la lista (`NotificationsFeed`, igual que en RN), no de la toolbar. **Límite**: sin ninguna capa bajo el título, el texto que pasa por detrás se solapa con él (`Settings` sobre «Connected accounts»); lo resuelve `.scrollEdge(.soft)` de Bloom, que aún no existe (no hay token `soft` en `e58c1a9ae`).
- **Cajón: un gemie abre su chat** (`Route.gemie(id:)`, pantalla `GemieChatScreen`: su última conversación, o un hilo vacío que empieza el primer mensaje; su propio `ChatStore`, la pestaña del medio no cambia). Alia sigue siendo la pestaña Alia. El gemie abierto queda marcado en el cajón (`MenuState.gemie`, fijado por `.onScreenFocus` de la pestaña Alia, de la pestaña Gemies, de `GemieChatScreen`; Activity lo borra). Los fijados no existen aún en el nativo. Ruta solo nativa: la del web es `/@handle`, que una `enum` de rutas no puede escribir.
- **Toolbar del chat de un gemie: el botón del final es su retrato** (círculo de cristal con `GemieMark`, 32 dp) y abre el detalle (`Route.agents(id:)`, el `AgentDetailScreen` nativo). Sustituye al icono «personas» que llevaba la pestaña Gemies. También en `ChatScreen` cuando la conversación es de un gemie propio. En RN el botón análogo es el libro «Contexto» de `chat-top-toolbar-actions.tsx`; el retrato es la regla del dueño. El catálogo sigue yendo al detalle al tocar un gemie, como en RN (`agent-catalogue-screen.tsx:48`; allí hay además una acción «Chat» que el nativo no tiene).
- **Un solo compositor, `GemieComposer`** (`Sources/Chat/GemieComposer.bloom`), con `mode: ComposerMode` (`ChatKit/ComposerMode.bloom`): `.attached` = `layout: "pill"` (botones dentro de la píldora; Alia, con `expandOnFocus`, selector de potencia en `modeControl`, voz y luz de Alia) y `.detached` = `layout: "chat"` (la píldora del campo con «+» dentro y los botones de acción fuera: enviar/micrófono en círculos propios; gemie y grupo). La asignación es la del SDK (`GemieChatContent.tsx:991`, `usesBubbles ? 'chat' : 'pill'`) y la decide `composerMode(agentId:, members:)` (4 pruebas). Alia, chat de gemie, grupo y la pestaña Gemies usan solo este módulo (`ChatComposerBar` ya no existe). Bloom ya expone ambos modos como `layout` de `Composer` (`composerLayout`: `chat | pill`), así que no hay hueco que reportar; lo que Bloom no ofrece es un tercer modo (p. ej. «attached» sin selector de potencia): las diferencias entre modos son solo las opciones que cada uno recibe.
- **Esquina del compositor de Alia** (emulador, `v60-alia.png`, `v60-alia-expanded.png`, `/tmp/radius.mjs` sobre la columna izquierda): en reposo es píldora completa (el borde llega al extremo a ~½ de los 135 px de alto); expandido, esquina de ~80 px (~30 dp) concéntrica con los botones. Coincide con las capturas de Codex salvo que el nativo ya no dibuja el ✦ compacto (el dueño lo quitó).
- **Menús**: todos los disparadores son `Menu`/`Submenu`/`ContextMenu` de Bloom puestos directamente (`AddMenu` del compositor, «+» del cajón, `⋯` de cada burbuja, `⋮` de la cámara, `SettingsSelect`): ninguno envuelve el disparador en una vista propia; `AddMenu` y `DrawerActions` son structs que solo devuelven el `Menu`. Lo único propio es `.menuWidth(361)`.
- Probado: `bloom test` 103 en verde (`MenuState.focusGemie`, `composerMode`); emulador `emulator-5572` (noche): Activity y Settings sin barra, cajón → Muse abre su chat con el retrato a la derecha y el compositor separado, retrato → detalle. Detalle de un gemie que no está en el catálogo cargado y sin red: ahora lo busca también entre los propios (`CatalogStore.mine`) y no se queda en el esqueleto. Sin ver en el Pixel (lo prueba el dueño).

### La conversación de Alia como el chat normal de ChatGPT (v74)

Alia es como el ChatGPT normal y los gemies como los «dots» (capturas del dueño en `shots/chatgpt/`: `03-chat.png`, `05-dot.png`). El hilo de Alia (`plain`) usa ahora `ChatPlainTurn` con las superficies de BloomUI `AiChatUserMessage` (el mensaje del usuario en una burbuja discreta a la derecha) y `AiChatAssistantMessage` (la respuesta como texto plano a todo el ancho de la columna, SIN burbuja, SIN nombre ni retrato: eso es de los gemies) y, bajo cada respuesta, una fila de iconos con copiar y «⋯» (reacciones rápidas, responder, seleccionar). La pulsación larga lleva el menú completo. `GemieThread` queda solo para gemies y grupos (mensajería con burbujas). Verificado en `gemies://c/preview-alia` (`v74-alia.png`); compila para el DOM. **Faltan** (por esta orden): «Me gusta/No me gusta» (no hay ruta de voto en `Api`), «Leer en voz alta» (no hay síntesis de voz en Bloom), compartir un mensaje y «Sources» con favicons (no hay ese dato en el modelo), el botón circular «bajar al final» (no hay API de desplazamiento de `VirtualList` desde la app) y la cápsula trailing de la toolbar con voz y «⋮» (hoy: «⋯» suelto). No he hecho la comparación lado a lado ChatGPT | Alia con medidas.

### Burbujas que se ajustan al contenido y el compositor por islas (v73)

**Burbujas.** La causa de las burbujas de 304 dp fijas no era el `maxWidth`: `Markdown` es un bloque que ocupa todo el ancho que se le da, así que una respuesta de una palabra medía lo que la más larga (el `Text` de las burbujas del usuario ya se ajustaba). `hasMarkdown` (`ChatKit/PlainText.bloom`, con prueba) decide: palabras sin formato, enlaces, listas ni saltos van como `Text` y se ajustan; con formato, `Markdown`. El máximo sigue siendo fijo (304 dp): Bloom no tiene «fracción del padre» (`.frame(maxWidth: "80%")` es B0502; `claude/frame-fraction`), y no hay ancho de ventana como `Length` sin trucos. Medido a 411 dp (`v73-fit-411.png`) y a 360 dp (`v73-fit-360.png`; 304 dp caben en 360 − 2 × 16): «Ya puedes probarlo.» mide 418 px (antes 798), dos líneas llegan al máximo y envuelven. No medido contra el oráculo RN (`o-pepe-light.png`) ni en Alia (hilo plano, sin burbuja) ni en el grupo.

**Compositor por islas (`.detached`) frente al de una pieza (`.attached`): la diferencia es de Bloom.** `PortableComposer.bloom` tiene dos ramas con constantes distintas (`ComposerBar.bloom`): la píldora (`layout: "pill"`) mide como mínimo `compactInputHeight` = 52 dp, con los controles de `controlSize` = 36 dp a `pillInset` = 8 dp del borde (en el emulador, 131 px = 50 dp); la rama `chat` pone el campo en una cápsula de `outerDiscSize` = 44 dp (`.padding(.all, .xs)` = 4 dp, `minHeight: outerDiscEdge`) y el círculo de acción FUERA con `outerDiscEdge` = 44 dp, a `.xs` de distancia (medido en `v60b-muse.png`: campo 116 px = 44 dp, círculo 114 px = 43 dp). Diferencias: (1) alto del campo 44 frente a 52 dp, (2) margen interior 4 frente a 8 dp, (3) círculos de acción 44 dp fuera frente a 36 dp dentro, (4) separación entre islas `.xs` (4 dp) frente a los 8 dp pedidos; las esquinas (`.full`) y la tipografía son las mismas. El oráculo RN en un chat de gemie (`__fixtures/demo-24`, `rn-demo24-top.png`) dibuja UNA píldora de 133 px (≈ 51 dp) con micrófono y enviar dentro, es decir `pill`, no `chat`. **Arreglo: Bloom** (un modo `islands` de la píldora: `.padding(.all, pillInset)`, `minHeight: compactInputHeight`, círculos de `controlEdge` o 52 dp según RN, 8 dp entre islas); en la app no se emula con medidas a mano. Sin cambio de código en la app; pendiente de decidir si, entre tanto, `.detached` usa `layout: "pill"`.

### Fusión de `sidebar-port` y `bubble-actions`, y los tres puntos fuera (v72)

`claude/sidebar-port` y `claude/bubble-actions` entraron por merge sin conflictos (los fijados del cajón salen de UNA fuente: `previewPinned()` de la demo). Compilan en Android y en el DOM con Bloom `5dd3f153a`; 112 pruebas. Para el DOM: el menú «+» del cajón (`Item.subtitle` y `.menuWidth`, que el DOM no dibuja) es `Shell/DrawerCreateMenu.bloom` con variante `.web.bloom` sin pistas. **Decisión de producto (el dueño, expresa, aunque se aparta del oráculo RN de Codex, que muestra «···» siempre en táctil): fuera los tres puntos de las burbujas en nativo**; toda acción va por la pulsación larga, cuyo `ContextMenu` lleva ahora Reacciones rápidas (submenú), Responder, Copiar y Seleccionar mensaje (`v72-longpress.png`). `ChatRowActions` es una variante: en Android no dibuja nada; la `.web.bloom` es el menú «más» que el puntero revela. **Faltan en el menú** «Leer en voz alta» (no hay síntesis de voz en Bloom) y «Me gusta/No me gusta» (no hay ruta de voto en `Api`). Cabecera 1:1: retrato y nombre del gemie (`ChatScreen`). El parche de colapso web se aplicó a medias: `MenuState.collapsed`/`collapse`/`expand` (con prueba); el botón del glifo, el ☰ plegado y `sidebarCollapsed` de `App.bloom` esperan a que la línea de Bloom lo traiga (en Kotlin de `5dd3f153a` el ancho plegado solo acepta tokens y `0` da `Long` en lugar de `Dp`).

### La demo de conversación de Codex, de vuelta en la vista previa (v71)

Con la vista previa con sesión (Ajustes, temporal) la app tiene los datos de la demo de RN de Codex, todo en `Sources/PreviewSession` (`PreviewData.bloom`, `PreviewDemo.bloom`; la compilación de tienda los cambia por `Stores/PreviewSession.store.bloom`, ahora con los mismos nombres nuevos). Orígenes (worktree `ask-alia-integration`, `packages/app/fixtures`): **gemies** Pepe, Mira, Luna, Sol, Noa y Kai con sus personajes (`blue_beret`, `purple_heart`, `gus`, `alfred`, `lime_frog`, `clippo`) y el grupo «Producto y diseño» (los tres primeros), de `routes/__fixtures/sidebar.tsx` (los cuatro primeros fijados; los chats «Travel plans», «Recipe ideas», «Pinned notes»); **mensajes iniciales** de un gemie, del grupo y del intercambio, de `demo-conversation.tsx` (`fixtureMessages`, `GROUP_LAST_MESSAGE`); **guion** de `demo-script.ts` (`examplePrompt`, `openingLine`, `replyToDemoMessage`, `meetupScript`). Al abrir `gemies://gemie/p1` (o la conversación del grupo, `c/preview-group`) la demo sigue sola como en `demo-playback.ts`: la pregunta «¿Qué queda por comprobar en la demo?», la respuesta en trozos con «Pepe is typing…» entre medias, y el plan de quedada con la encuesta, el lugar y el contacto (`v71-pepe-later.png`: las tarjetas y el cierre). Al enviar un mensaje, la respuesta es `replyToDemoMessage` («Tomo nota para la prueba.» y el segundo párrafo) tras 2,5 s de «escribiendo»; el botón de parar la corta. El cajón muestra «Pinned» (los cuatro), «Your Gemies» (Alia y Noa) y «Chats» (`v71-drawer.png`). **Huecos**: reintentar tras un fallo no se simula (la demo no falla); el color del personaje (Pepe violeta en RN) no se aplica (solo el `preset`); las reacciones 👍 y el vínculo de la página de inicio no se dibujan; las tarjetas de agente/herramienta/aprobación y el panel de código no existen en Bloom Kotlin (S4); votar la encuesta no está conectado. No medido contra el oráculo RN (`demo-24` es otra conversación: la de `Question N`).

### Fusión de `claude/conversation-port` y Bloom `5dd3f153a` (v70)

`claude/conversation-port` (5 commits sobre mi HEAD) entró por fast-forward; `ChatThread` usa `GemieThread`. Toolchain `5dd3f153a` (HEAD de `claude/toolbar-rename` con `TopToolbar.titleAction`; `02c4e4bb` no existe en el repositorio de Bloom). **`titleAction`**: el título entero (retratos, cápsula y nombre) es un botón que abre el detalle del gemie (verificado: tocar la cápsula «Muse» abre su página); sustituye al retrato pulsable de la v69. En un grupo o en Alia (sin detalle) el botón existe y no hace nada: `.titleAction` no se puede aplicar a un valor condicional en Kotlin («not supported by this backend yet»), así que no hay forma de quitarlo sin duplicar la cabecera entera. Cambios para que compile en el DOM: `EmptyView()` (que el DOM no dibuja, B0960) de `ChatThread`/`ChatMediaCards` pasa a `Text("")` (`ZStack {}` como cuerpo de un cierre rompe Kotlin). Pendiente en la web de la copia de pruebas: `/gemie/<id>` muestra el esqueleto (no encuentra el gemie en `mine`/`agents` al pintar: ids o carrera con `loadMyGemies`); en Android abre bien. El `oxy` hermano de `web-check` tiene un manifiesto que `5dd3f153a` no lee: mi copia usa el de `oxy-worktrees/oxy-bloom-native`. No he hecho la medición por regiones de Settings, Activity y cajón contra el oráculo RN.

### Inventario de lo que Codex ya hizo de la conversación y qué usa el nativo (v69)

Alcance (el dueño): el CONTENIDO de la conversación; la toolbar no se toca (solo el avatar central, que ahora abre el detalle y ya no hay avatar pequeño al final). El nativo no puede usar los TSX/RN de Codex (no hay React); lo que sí existe como código de Codex reutilizable es lo compilado de Bloom en `packages/sdk/bloom/Sources` y `packages/app/bloom/Sources` (importados como paquetes `GemiesSDK`/`GemiesApp`, sin copiar: ADR 0018). Fechas y commits: `git log -1 -- <módulo>`.

| Pieza (módulo Bloom o TSX de Codex) | Último commit en Codex | Estado en `packages/native` | Qué se sustituyó |
| --- | --- | --- | --- |
| `ChatTranscript` (sello de fecha) | `130ef2130` 2026-12-04 | lo usa tal cual (`ChatThread`) | nada que sustituir |
| `ChatTimeline` (cortes de fecha locales, índice del hilo) | `52db20b17` 2026-12-04 | lo usa tal cual (`ChatRows`) | nada |
| `MessageBubbleGroup` (grupos de burbujas entregadas) | `a7cc27291` 2026-12-03 | lo usa en `ChatRows` (texto de las burbujas) | nada |
| `GemieExchange`, `ExchangePresentation` (intercambio entre gemies) | `e366b9488` 2026-12-05, `6246204d1` | los usa tal cual | nada |
| `ComposerPowerControl` | `2ddcd300a` 2026-12-05 | lo usa tal cual (`PowerSlot`) | nada (arreglado el `.onPress`, v65) |
| `WelcomeDeck` (`WelcomeHeading`/`WelcomeSummary`/`WelcomeDetail`) | `82e893708` 2026-12-04 | **estaba reescrito** con las piezas por defecto de `SuggestionStack` | **sustituido (v69)**: la portada de Alia pasa a `SuggestionStack(…, { heading:, summary:, detail: })` con las piezas de Codex (`v69-deck-open.png`: títulos `xl` a dos líneas con el adorno, cuerpo `18`, botón «Check compiler resolution» a ancho completo, como la referencia) |
| `GroupWelcome` (bienvenida de un grupo vacío) | `4a3540983` 2026-12-04 | **ausente** (texto de estado vacío) | **añadido (v69)** en `ChatBody` para un grupo sin mensajes (compila para Android y DOM; no visto: la vista previa no tiene un grupo vacío) |
| `ComposerSuggestions` (filas de sugerencias del compositor) | `efd791a93` 2026-12-03 | reescrito con la opción `suggestions` de `Composer` (nodo de Bloom, hecho a partir de las capturas de ChatGPT/Codex) | sin cambio: es un nodo de Bloom y no el módulo; queda para comparar |
| `ChatAttachments` (encuesta, contacto, ubicación) | `0e9136a24` 2026-12-03 | **ausente** (la API nativa no trae esos mensajes) | pendiente: necesita sus tipos en `Api` |
| `Questions` (preguntas del agente y su historial) | `456f609be` 2026-12-04 | **ausente** | pendiente (preguntas y aprobaciones) |
| `GemieCallBody` | `6246204d1` 2026-12-04 | **ausente** | pendiente (S5, llamadas) |
| `GemiesService` (catálogo y turnos enlazados) | `3713db845` 2026-12-04 | **reescrito** en `Api` (`Client`, `Turn`) | no sustituido: usa otro contrato de sesión; queda como diferencia |
| `AliaLauncher`, `AliaCaption`, `AliaNativeControl`, `AliaSheet*` | `969fb2f3c`, `c9e4ab3b4`, `a36faa403` 2026-12-04 | ausentes (son la hoja «Ask Alia» flotante, no la pantalla) | fuera de alcance |
| TSX (la especificación viva, sin portar): `GemieThread`, `ThreadRow`/`ChatBubble`, `TurnMenu`, `GemieWorking`, `ThreadSkeleton`, `ReplyTargetMarker`, `MessageSelection`, `ApprovalCard`/`ActionApprovalCard`/`AgentTaskCard`/`AgentResultCard`/`ToolResultCard`/`CommandOutput`/`AgentWork`, `ThreadFindBar`/`ThreadSearch` | varios, 2026-12-03/05 | burbujas, menú de pulsación larga, escribiendo, esqueleto, citas y selección **reescritos** con nodos de Bloom (`MessageBubble`, `TypingBubble`, `ContextMenu`, `Skeleton`); las tarjetas de agente/herramienta/aprobación, `CommandOutput`, búsqueda en el hilo y «volver al final» **ausentes** | no hay equivalente compilado de estas piezas en Codex (son TSX): hay que portarlas a `.bloom` (S4) |

Nodos que el original de Codex usa y que no están en la línea de Bloom (para el agente de consolidación): los de las ramas citadas por el coordinador (medidor del micrófono #1650, controles de mensaje accesibles #1651, marco reservado de medios #1648, onda de escribiendo #1655/#1656, elevación de la fecha del chat). No los he comprobado uno a uno en este inventario.

**Navegación de la cabecera (v69)**: quitado el botón del avatar al final; el retrato del centro (`titleVisual`) es pulsable (`.role(.button)`, etiqueta con el nombre) y abre el detalle del gemie (verificado en el emulador). La cápsula con el nombre NO es pulsable: `TopToolbar` no tiene acción de título (repro para Bloom: no existe `.onTitlePress`/`titleAction`; hoy solo se puede dar un `titleVisual` pulsable). En un grupo el retrato no abre nada (RN no tiene detalle de grupo en la cabecera).

**Comparación lado a lado**: NO hecha por regiones y con medidas para cada estado de la conversación; solo la portada (baraja) contra RN. No marco ninguna pantalla de conversación como «igual».

### Bloom `77e80d3ff` (v68): el morph del menú viene del host

`GlassMenu.kt:296` pone `view.core.surfaceMorph = true` en cada menú de Bloom, así que **no hay nada que activar en la app**: todos mis `Menu` (el «+» del compositor, el «+» lima del cajón, el «⋯» de la conversación, los selectores) lo heredan. Comprobado en el emulador a 420 dpi con `animator_duration_scale` 10 y capturas seguidas (sin ffmpeg no pude medir rectángulos como `menu-morph-device.mjs`): del «+» del compositor sale UNA superficie que crece desde el rectángulo del botón, con las filas entrando en la segunda mitad (`v68-morph-3.png`, `v68-morph-5.png`); el «+» lima del cajón igual (`v68-lime-3.png`): el botón se apaga en su sitio y la superficie nace de su esquina. El selector de potencia no usa `Menu` en el teléfono (es el deslizador). Sin cambios de código; 108 pruebas. La v68 no se instaló en el Pixel: la app estaba en primer plano con la pantalla encendida.

### Bloom `631037bec` (v67): cápsula, `ImageMessage` y título sin cápsula vacía

Toolchain `631037bec` (`BLOOMC` y `BLOOM_NATIVE` exportados al compilador nuevo). **Píldora de Alia** (`.attached`, emulador a 420 dpi, 1080x2400, medida con `.aliaLight` quitado SOLO en la copia de compilación `native-verify`; el repo lo conserva): ajuste de círculo por mínimos cuadrados del extremo izquierdo (`/tmp/radfit.mjs`, error RMS en píxeles). Plegada, alto 131 px: radio = mitad del alto (66 px) 0,70 px; `xl` de 20 dp (53 px) 6,27 px; 28 dp 4,71 px: **cápsula**. Expandida, alto 232 px: 28 dp (74 px) 1,94 px; `xl` 11,89 px; mitad del alto (116 px) 18,65 px: **≈ 28 dp concéntrica**. Antes (v64, con la luz) el ajuste no era fiable; la constante `Corner.xl` (20 dp) sí lo era. **Burbuja con fotos**: `MessageBubble("outgoing", ImageMessage(row.pictures), texto).mediaFit(.bleed)` sustituye mi composición con `Image` (borrada, y la constante `BUBBLE_PICTURE`); la foto de la cámara virtual llega al borde de la burbuja con el texto debajo (`v67-photo-bubble.png`). El hilo de Alia (`plain`) sigue sin dibujar las fotos de un mensaje del usuario (usa `AiChatUserMessage`, solo texto). **Título vacío**: `.titleAppearance(picked.count > 0 || !members.isEmpty ? .capsule : .plain)`: ya no hay cápsula fantasma en `c/preview-1` (`v67-chat-title.png`).

### Bloom `684c8d7c7` y el nuevo `.scrollEdge(.soft)` (v66)

Toolchain: `claude/toolbar-rename` `684c8d7c7`, que ya lleva la fusión oficial con dom-app (`Viewport` compila en Gradle; `power-selector-device.sh` pasa; 108 pruebas). Sustituye a mi `src-merged` de scratch. `.soft` es ahora el fundido de la ventana: el contenido es transparente en el borde superior e inferior de la ventana y entero a partir de inset + 40 dp, simétrico (el viejo fundido bajo la toolbar es `.softToolbar`). **Sin cambios en la app**: las pantallas siguen con `.scrollEdge(.soft)` e `inset` (la toolbar reserva su sitio y el contenido pasa bajo ella al hacer scroll; no hizo falta `overlay` ni márgenes a mano). Medido en el emulador a 420 dpi con recorte alto (`v66-settings-soft-mid.png`, `v66-chat-soft-mid.png`): arriba «Sign Out» se apaga bajo el título, abajo «Connections» y la última burbuja bajo el compositor se desvanecen hacia la barra de gestos; suave, sin banda ni línea. En este emulador buena parte del fundido superior queda bajo el aviso del sistema («No internet connection»), así que el tramo visible es corto. Defecto que se ve ahí y no es de esta tarea: en una conversación sin gemie (`c/preview-1`) la cápsula del título se dibuja vacía (`title: ""` con `titleAppearance(.capsule)` y `titleReveal(.always)`); hay que no pedir cápsula cuando no hay título.

### Menú «⋯» de la conversación (v65)

`Sources/Chat/ConversationMenu.bloom`: un `Menu` de Bloom puesto directamente en el botón de cristal del final de la toolbar (junto al retrato), solo con una conversación guardada (id en el servidor). Elementos: **Compartir enlace** (`POST conversations/:id/share` con `ttlHours: 24`; el enlace `gemies.ai/shared/<token>` va al portapapeles y un aviso lo dice: Bloom no tiene hoja de compartir del sistema), **Dejar de compartir** (`DELETE …/share`), **Copiar como Markdown** (`conversationMarkdown`, con prueba), **Vaciar** (`DELETE …/messages`) y **Eliminar** (`DELETE conversations/:id`), estos dos tras `confirm(...)` destructivo. Las rutas son las del SDK sin el prefijo `/v1`, como las demás llamadas nativas; **no están probadas contra un servidor** (la vista previa no tiene sesión: allí las acciones dicen «No funcionó»). Faltan, respecto a RN: notificaciones, buscar/encontrar/ir a un turno, exportar a archivo, terminal, editar participantes. **Hueco de Bloom**: el juego de iconos de Android (122) no tiene papelera, borrador ni «compartir sin enlace»; uso `.close`, `.closeCircle`, `.forbid`, `.fileCopy`.

### Regresión del selector de potencia (v64) y su causa (v65)

`402149825` (agente web) movió el chip a una función `chip()` y le encadenó `.onPress { … }` al valor que devuelve. En Kotlin ese `.onPress` no es el del `Button` de dentro: el botón se quedaba sin acción y se comía el toque, así que el deslizador no abría (reproducido en el emulador a 420 dpi: tocar «Auto ⌄» no hacía nada; `v65-pre-selector.png`). **No era `Viewport`**: `viewportRegular()` en Android es `screenWidthDp >= 600` (el Pixel y el emulador miden 411 dp: compacto), y no hay bucle ni fallo del extern. Arreglo: `chip(name, label, press)` pone la acción en el `Button` (`.onPress { press() }`). `scripts/power-selector-device.sh` abre el panel (un `SeekBar` «Power»), arrastra al tercer tope y comprueba que el chip cambia («Power Auto» → «Power XHigh»).

### Paridad con la web DOM a 1280 (v64)

Se compila la app completa para el DOM con el compilador de `claude/dom-app` (`bloom build web --renderer dom`); mi copia de pruebas (`.android-build/gemies-bloom/web-mine`, puerto 4318) usa **dom-app fusionado con `claude/toolbar-rename`** (`src-merged`, `2f7616e8e` + `2c1dd6075`, fusión limpia): la rama necesita ambos, porque `ComposerPowerControl` usa `Viewport` (dom-app) y el dictado/`.soft` están en toolbar-rename. Una copia de scratch quita lo que el DOM aún no dibuja (`.onScreenFocus`, las opciones `attachments`/`recording` del `Composer`, y una clase del mismo módulo en otro archivo que el DOM deja sin definir) para poder medir el resto; el repo no cambia por eso.

- **Mecanismo**: `X.web.bloom` junto a `X.bloom` en el módulo `Shell` (Bloom compila uno por plataforma; el Android deja fuera los `.web.bloom` con `nativeExclude`, que hace falta: sin él, `Conflicting overloads` en Kotlin) y `Viewport.shared.regular` (≥768 px en la web, la misma anchura a la que Bloom acopla el shell) para lo que cambia al acoplar. `.when(.md)` no sirve: el DOM no lo dibuja (B0960).
- **(1) Cabecera del cajón** (`DrawerHeader`, `DrawerChrome.web.bloom`): logo de 26 y, acoplado, el glifo «contraer barra lateral» (`.sideBar`) en lugar de ✕; estrecho, el ✕. **(2) Pie** (`DrawerFooter`): una fila «Sign In» (el nombre de la cuenta con sesión) en lugar de «New» + cápsula; el nativo no cambia. **(5) «Get the app»** sobre Support (`DrawerGetApp`, abre `/download`), solo web. **(3)** `MenuButton.web.bloom`: acoplado no hay ☰; el título de la pantalla en web (`homeTitle`, `HomeTitle.web.bloom`; el nativo sigue sin título sobre el saludo). **No he puesto el botón «…»**: la referencia de 1280 (`web-home-1280.png`) no lo tiene en la portada; irá con el menú «⋯» de la conversación.
- **(6) ✦ plegado**: no está en la referencia de 1280, no se añade.
- **(4) El círculo vacío de Settings no es el avatar de la cuenta**: es el control de búsqueda colapsable (`TopToolbar(...).search(Search(...).collapsible())`). En el DOM el botón `.bl-search-toggle` mide 44×44 pero su `span.bl-tf-action-icon` y el `svg` miden 0×0, así que el glifo no se ve (medido con playwright). Es un fallo del CSS del DOM de Bloom, no del `TopToolbar` de la app. Repro mínima: `Screen { ... }.topToolbar(TopToolbar("X").search(Search($q).collapsible().size(.lg)))` en `--renderer dom`.
- Con el compilador fusionado, el compositor de la web pone el micrófono y el enviar junto a «Ask me» en lugar de en el extremo (con dom-app solo salía bien): regresión de la fusión en Bloom, no de la app.

### Esquina del compositor de Alia (`.attached`): es de Bloom (v64)

La esquina es `Corner.xl` = 20 dp (52,5 px a 420 dpi) y el pill de 52 dp (136 px) pide 26 dp (68 px): `PortableComposer.bloom:134` y `:166` (`.padding(.all, pillInset).corner(.xl).glass()`, copiado a `PortableComposer.generated.kt:85` y `:137`) fijan `xl` en reposo y expandido; el layout `chat` (`:175`, `:187`) usa `.corner(.full)`. En la captura del Pixel (`shots/v63/pixel-now.png`, 1080 px) el extremo derecho mide ≈50 px de radio y el alto 136 px (mitad = 68 px): rectángulo redondeado, no píldora. Mi medida anterior del emulador («píldora completa en reposo») estaba contaminada por la luz de Alia y era incorrecta. El modo `.detached` es correcto: campo con `Corner.full` (desviación de 10 px a 26 px de la cima, la de un radio de 58 px, medida en `v60b-muse.png`) y botones circulares de la misma arista. La corrección está en Bloom: el estado de foco vive dentro de `ComposerFocusLayout`, bajo la tarjeta que lleva la esquina, así que hace falta subirlo o dibujar la tarjeta con el radio animado (`full` plegado, ~26-30 dp concéntrico expandido).

### `.scrollEdge(.soft)` en las pantallas de lista (v62, Bloom `2f7616e8e`)

- Las 20 pantallas de lista/ajustes (Activity, Settings y sus páginas, Skills, Connectors, Catálogo, Facturación, detalle de gemie, portada sin sesión) pasan de `.scrollEdge(.none)` a **`.scrollEdge(.soft)`**: ni banda, ni tinte, ni línea; el contenido se funde hacia transparente bajo el título y la barra de estado queda sin franja (`shots/oracle/v62-settings-scrolled.png`: «Billing» se ve difuminado tras «Settings»; antes se solapaba nítido). **Sin `.topToolbarPlacement(.overlay)`**, a propósito: con `overlay` la toolbar no reserva sitio y la primera fila quedaría bajo ella (habría que reservarlo a mano en cada pantalla); el propio caso `soft` de Bloom (`tests/chrome-behind`) es `inset` con `.scrollEdge(.soft)` explícito, y es lo que uso.
- **v63: el chat (y las conversaciones de gemie/grupo) y la baraja de la portada pasan también a `.scrollEdge(.soft)`**, con su `.topToolbarPlacement(.overlay)`, por petición explícita del dueño (las burbujas se funden bajo los botones y la cápsula del título; el corte duro de RN es lo que no quiere). Comprobado: con scroll una burbuja se difumina bajo los botones (`v63-chat-soft.png`), la barra de estado sin franja; al reposo la primera burbuja empieza bajo el bloque de cabecera (`v63-chat-top.png`, grupo Craft + Muse); en la baraja abierta el saludo ya se había ido por diseño y el fundido no tapa nada (`v63-deck-open.png`; en reposo el saludo queda lejos del borde). Lo que sigue es el análisis de v62, previo a ese cambio: el chat y la baraja estaban en `.none`: el oráculo RN (`__fixtures/demo-24`, `rn-demo24-top.png`) deja pasar el texto bajo los botones con corte duro, sin desvanecer, que es `.none` (el `scrollEdge="none"` global de `BloomProvider`). Las pantallas de lista de RN (`SearchDestination`) son `inset` + el mismo `none` global, y **no hay fixture RN de Activity ni de Settings con la toolbar de Bloom** (`__fixtures/general`, `memory`… usan la cabecera nativa del stack), así que la fusión suave de las listas es la petición del dueño, no una medida del oráculo.
- Las pestañas `All / Chats / Tasks` de Activity son la cabecera de la lista (`NotificationsFeed`, igual que en RN) y se van con ella al hacer scroll; no flotan con la toolbar.
- Activity con los datos de la vista previa cabe entera en pantalla y no se puede hacer scroll: su fusión no se ha visto; sí la de Settings.

### Dictado completo y miniatura de la foto (v61, Bloom `e58c1a9ae`)

- **Miniatura de la foto arreglada** con `e58c1a9ae` (`Image` carga `file:`/`content:` con su EXIF): el mosaico del compositor pinta la foto de la cámara virtual (`v61-photo-tile.png`); el hueco 75 queda cerrado.
- **Dictado como RN** (`useDictation.ts`, `lib/dictation.ts`): el micrófono del compositor (los dos modos) arranca `AudioRecorder(onLevel:, maxDuration: 300)`; `start()` pide el permiso y distingue `.denied` (aviso), `.blocked` (aviso con «Abrir ajustes», `Permissions.openSettings()`) y `.unavailable`. Grabando, el `Composer` recibe `recording: true` y `levels` (los últimos 40, el más nuevo al final: `pushLevel`); ✕ → `cancel()` (suelta el micrófono: `dumpsys audio` registra `rec start` y `rec stop`); ■ → `stop()` y el clip va a `POST /v1/audio/transcriptions` por `HTTPClient.upload` (`Api/Transcription.bloom`: campo `file`, `language` = idioma de la app, `durationMs`, cabecera con el bearer de la sesión y un solo reintento tras 401). El texto vuelve al borrador **una vez** (`appendDictation`); con «enviar» de la grabación, se envía en cuanto está. Errores tipados `transcription-unavailable/-limited/-rejected/-failed`, `too-long`, `not-authenticated`, cada uno con su aviso (en/es) y el clip guardado para **un** «Reintentar». Corte automático a los 5 min (un temporizador de la app: `AudioRecorder` no avisa cuando corta). La lógica vive en `Sources/Chat/Dictation.bloom` y se prueba la parte pura (`transcriptionCode`, `readTranscription`, `pushLevel`, `appendDictation`: 107 pruebas).
- **Vista previa**: la grabación es real (permiso y micrófono del dispositivo, ondas con los niveles del micrófono), y la subida no sale de la app: falla como `transcription-unavailable`, visible («Dictation is not available right now» + «Try again»), no un texto inventado (`v61-recording.png`, `v61-after-stop.png`).
- **Medido en `emulator-5572`**: grabar, ■ → error tipado con «Reintentar»; ✕ → vuelve a reposo y el micrófono se libera. El micrófono del emulador está en silencio, así que las ondas son puntos (nivel 0): la amplitud con voz real no se ha visto. **No probado**: la subida multipart contra el servidor real (no hay servidor ni sesión en el emulador y el APK bloquea HTTP en claro), `.denied`/`.blocked` (revocar el permiso con `pm revoke` mata el proceso; falta el diálogo del sistema), el corte de 5 min y el micrófono del Pixel (no se abre; lo prueba el dueño).

### Portada de Alia: la baraja `SuggestionStack` no es magnética (hueco de Bloom, medido en v60)

El «Hey, night owl» con tarjetas es el nodo `SuggestionStack` de Bloom (`SuggestionStack.kt`, Bloom `e58c1a9ae`); la app solo le pasa las tarjetas (`Sources/Alia/AliaScreen.bloom`, `greeting()`), así que no se arregla en Kotlin de la app. Medido en `emulator-5572` con arrastres `adb shell input swipe` y con `input motionevent` (dedo sostenido) en `shots/oracle/deck-*.png`:

1. **Se queda a medias** (`deck-back-400.png`): abierta la baraja, volver hacia arriba unos 400 px y soltar la deja con el saludo a mitad de pantalla y la primera tarjeta ya abierta debajo. Causa en el código: el snap a los dos extremos solo corre con `!browsing`, y `browsing` pasa a `true` con cualquier toque sobre la baraja abierta (`pointerInput(open)`) y solo vuelve a `false` al llegar exactamente a scroll 0 (`phase == 0`). En el tramo `0 < scroll < stop` ya no hay imán.
2. **Sin velocidad**: la decisión es solo de posición (`at * 2 >= stop`), no del lanzamiento (fling). Además corre cuando `isScrollInProgress` baja a `false`, es decir tras agotarse el fling de Compose, y entonces lanza un segundo `animateScrollTo` (tween 220 ms): son dos animaciones seguidas, que es el «se para y sigue». Lo que pide el dueño (lanzar hacia un lado → estado de ese lado, soltar sin velocidad → el extremo más cercano) necesita un `FlingBehavior` propio que decida el destino con la velocidad al soltar.
3. **Cambio de altura a mitad del gesto**: `fixed` (`!browsing`) alterna entre `Modifier.height(viewport + stop).clipToBounds()` y sin altura; al primer toque sobre la baraja abierta cambia el alto del contenido mientras el dedo está en el scroll (salto o parada).
4. **Textos que desaparecen o se pisan** (`deck-held-1500.png`): la portada de la tarjeta (título y texto en una línea) se desvanece entre `t = 0` y `0.5` y el contenido abierto aparece entre `0.42` y `0.95`, así que alrededor de `t = 0.5` la tarjeta de arriba casi no tiene texto, y los títulos de las tarjetas 2 y 3 se dibujan encima del botón de la primera (cada `Plate` desplaza su contenido `(height - cover) * (1 - t)`).
5. **Fluidez**: `dumpsys gfxinfo` en el emulador no sirve (render por software: p50 de 125 ms con cualquier pantalla, 100 % de fotogramas «janky»); la medida de 60/120 fps necesita el Pixel, que no abro. Pendiente de que lo pruebe el dueño o de grabar con el coordinador.

Repro mínima para el agente de Bloom: `SuggestionStack` con 5 tarjetas (el módulo `WelcomeSuggestions` de este paquete), abrir con un arrastre de 600 px, volver con otro de 400 px en sentido contrario y soltar; o mantener el dedo a ~1/2 de la apertura y capturar. Propuesta: (a) el imán actúa siempre en `[0, stop]`, con `browsing` solo desde `stop` hacia arriba; (b) un `FlingBehavior` que decida por velocidad y posición y anime una sola vez; (c) fundir portada y contenido con un único progreso (`cover = 1 - content`) en vez de dos rampas que se separan, y no desplazar el contenido de las tarjetas bajo la primera mientras esté cubierto; (d) no alternar la altura del contenedor durante un gesto.

## v75 (2026-12-05): ChatGPT frente a Gemies, la página del gemie, el pie del cajón y lo que Bloom no deja hacer

### Comparación con medidas: ChatGPT (capturas `shots/chatgpt/`, 1080x2410) y Gemies (emulador 420 dpi, 1080x2400)

Barra inferior (`01-launch`, `03-chat`, `21-wait-3` contra `oracle/v75-bar.png`):

| | ChatGPT | Gemies | De quién es |
|---|---|---|---|
| Placa de la pestaña activa | 201x130 px (76,6x49,5 dp), `#1f1f1f` opaco sobre negro | 184x121 px (70x46 dp), negro al 30 % sobre el fondo ambiente (se ve parda/verdosa: `#5c534d`) | Bloom: `ChromeMetrics.bareHighlightWidth/Height` y `shade` fijos en `Chrome.kt` |
| Distancia píldora del composer -> placa | 30 px (11 dp) | 7 px (2,7 dp) | Bloom: `bareBottomGap` 6 dp y el alto de la barra que reserva el composer |
| Placa -> borde inferior | 128 px (gesto en y 2358) | 84 px (gesto en y 2369) | Bloom (misma causa) |
| Icono activo | relleno, blanco | relleno, acento (`Colors.primary`, `#1dfc01`) | relleno: ya lo hace Bloom (`Icons.named` da línea y relleno); el color no se puede cambiar desde la app |
| Icono inactivo | contorno gris claro | contorno en `foreground` | igual |
| Tamaño del icono | 58-60 px | 50-55 px (`tabIcon` 21 dp) | Bloom |
| Punto verde de aviso en la pestaña del dot | 20 px arriba a la derecha, aparece al llegar una respuesta | no hay | Bloom: `Tab(route:, title:, icon:)` de `NavigationStack` no tiene `.badge`; el `Tab` de `BottomBar` sí |

Chat normal (Alia) tras enviar (`21-wait-3` contra `oracle/v75-sent1.png`):

- Burbuja del usuario: ChatGPT `#232d02` (oliva oscuro), 771 px de ancho, 216 px de alto con dos líneas, texto blanco; la nuestra `#1b3717` (verde del tema) con texto verde claro. Es el color de la superficie del usuario en `ThreadBubble`; está pendiente decidir si se pasa a un tono del acento.
- Estado de espera: ChatGPT «Thinking» gris bajo la burbuja; la nuestra igual.
- Composer tras enviar: ChatGPT vuelve a la píldora con cuadrado lima de PARAR y «Follow up»; el nuestro vuelve a la píldora con un círculo claro con punto y «Ask me». No se cambió: el composer es el módulo `GemieComposer`/Bloom `ComposerBar`.
- Composer escrito (`11` contra `oracle/v75-typed.png`): ChatGPT texto arriba y abajo «+ · 6.2 Instant · micro · enviar lima rellena»; el nuestro texto arriba y abajo «+ · Auto ⌄ · enviar (círculo de contorno)»: sin micro y sin enviar lima. Pendiente (módulo del compositor).
- Texto: el interlineado de ChatGPT es de 79 px y el nuestro de 53 px con el mismo ancho de pantalla; el teléfono de las capturas parece tener la letra del sistema más grande (la barra de estado no cambia), así que no se ha tocado el tamaño.
- Toolbar: ChatGPT lleva una cápsula de 258x126 px con voz y ⋮; el nuestro un círculo de 115 px con «⋯». El icono de tres puntos VERTICAL no existe en el conjunto de iconos de Kotlin (solo `.more`, horizontal), ni el teléfono de contorno (solo `.phoneFill`). Bloom.
- Menú del mensaje (`30`): ChatGPT cabecera con hora, «Branch in new chat», «Used 6 Pro», «Retry», «Search the web»; el nuestro: reacciones, Responder, Copiar, Seleccionar (pulsación larga). Distinto: no hay ramas ni reintento de una respuesta suelta en nativo.
- Menú de la toolbar (`32`): ChatGPT 10 filas (Nuevo chat, nombre, Compartir, Fijar, Bloquear, Añadir a proyecto, Archivos subidos, Buscar, Añadir al inicio, Archivar, Eliminar rojo); el nuestro 5 (compartir enlace, dejar de compartir, copiar como Markdown, vaciar, eliminar), ahora en el «⋯» de la página del gemie.
- Diálogo de borrar (`33`): misma estructura (título, texto, «Delete» rojo a todo el ancho, «Cancel»); la superficie del diálogo de Bloom sale morada (`oracle/v75-delete.png`) y la de ChatGPT es gris `#2f2f2f`. Bloom: el color de `AlertDialog`.

### El chat de un gemie y su página (petición del dueño)

- Lo que tenía Codex (`conversation-screen.tsx`, `GemieChatTopToolbar.tsx`): en un gemie directo el botón de LLAMADA (`GemieVoiceButton`, `RiPhoneLine`) iba junto al «⋯» de la conversación; el título abría el perfil (`openAgent`), sin menú anclado. Aquí, por decisión del dueño, el teléfono sustituye al «⋯» y las acciones de la conversación pasan al «⋯» de la página del gemie. En grupo y en Alia no hay teléfono (en RN `isGemieCall` es falso sin gemie directo y Alia lleva la voz en el composer).
- El teléfono (`ChatToolbarButtons`, `onCall`): abre la llamada del gemie (`callGemie`, ver «2026-12-17: la llamada de voz»). Hasta entonces abría el aviso «Las llamadas con un gemie aún no están disponibles en esta app».
- La página (`AgentDetailScreen`): ✕ en lugar de la flecha, retrato grande (88 dp, 184 px visibles: ChatGPT 185 px) con el lápiz de editar (solo en los gemies propios; abre `gemies.ai/agents/edit/<id>` porque no hay editor nativo), nombre grande en negrita, manejador, resumen, chips, y debajo los hilos del gemie (`GET /agents/:id/threads`: título, estado «Open/Closed» y edad, y una pieza redondeada de 52 dp a la derecha, con separadores) como las tareas del dot. Arriba a la derecha el «⋯» con las acciones (`GemieThreadActions`, que lee la última conversación del gemie, la misma que muestra el chat). Al vaciar o eliminar, el chat vuelve a leer (`CatalogStore.threadEpoch`). No se dibujó el filtro de ChatGPT: RN no filtra los hilos.
- Pendiente: el estado «Needs attention» de ChatGPT es de las tareas; aquí «Open» va en ámbar. La lista no se pudo comprobar con datos reales (la vista previa no trae hilos).

### La fila «N mensajes con X»

Faltaba el `onOpen` en los chats de gemie (`GemieChat`): el módulo de Codex lo recibe y la pantalla de `ChatScreen` ya abría el intercambio, pero `GemiesScreen`/`GemieChatScreen` no lo pasaban. Ahora `App.bloom` lo pasa (`Route.c(id:)`) y se abre la pantalla de solo lectura (`GemieExchangeScreen`), también por la ruta `gemie/p1` de la demo. Se quitó la segunda flecha de atrás (`navigationBarBackButtonHidden(exchange)`: la pantalla de Codex pone la suya). Faltan los retratos enfrentados en la cabecera: esperan el `AvatarGroup(layout: "conversation")` de Bloom.

### Pie del cajón

Cuatro botones redondos de cristal (36 dp, `.size(.md)`: soporte, privacidad, términos, ajustes; en la web, «Get the app» es el quinto) en una fila sobre «New» lima y la cápsula buscar|cuenta. La web dibuja ahora el mismo pie que el nativo (`DrawerChrome.web.bloom` ya no tiene la fila «Sign In»: el botón de cuenta abre la entrada y el menú de cuenta). Compila en DOM y se ve a 1280 (`oracle/v75-web-1280.png`). Los tres botones de arriba miden 43 dp (`.size(.lg)`) y el pie 36 dp: es la jerarquía de ChatGPT (controles secundarios más pequeños).

### Degradados del cajón: lo que Bloom no deja hacer (con repro)

Se probaron dos cosas en el emulador y se revirtieron:

1. Cabecera como `TopToolbar` y pie como `bottomToolbar(..., { placement: "overlay", scrollEdge: "soft" })` con una `ScrollView` como raíz y `.scrollEdge(.softToolbar)`: el PIE funciona (anclado, la lista pasa por detrás), pero `TopToolbar(view)` coloca la vista como TÍTULO en una cápsula centrada entre los controles y la deja aplastada (los tres botones se apilan en y 270-340 y no se leen). No hay forma de declarar una barra superior con contenido propio.
2. Dejar la cabecera fija y poner `.bottomToolbar(...)` sobre un `VStack { cabecera; ScrollView{...}.grow() }`: la lista desaparece (la `ScrollView` con `.grow()` queda sin alto) y la cabecera baja a y=330.

Repro mínima para Bloom: un `AiChatShell` cuyo `sidebar:` es `VStack { Header; ScrollView { 40 filas }.grow() }.bottomToolbar(Foot, { placement: "overlay", scrollEdge: "soft" })` (lista en blanco), y el mismo `sidebar:` con `.topToolbar(TopToolbar(Header))` (cabecera aplastada). Hace falta o un `TopToolbar` con modo de contenido libre (`titleLayout(.custom)`) o que `bottomToolbar` no rompa el alto de una `ScrollView` hija. El DOM no dibuja `.scrollEdge`. Sin degradado arriba; abajo, hasta que Bloom lo permita, el pie queda fijo y la lista acaba antes de él.

### Geometría del grupo de Codex (para el agente de avatares de Bloom)

Medida en `gemies-sidebar-movil.png` (412 px de ancho = 1 px por dp), fila «Producto y diseño»: el racimo ocupa 29,4 x 31 dp dentro de la casilla de 36 dp (x 22,9-52,3; y 380-411). Tres miembros de 14,5-17 dp en TRIÁNGULO, no en dos filas: el primero (Pepe, 16 dp) arriba y centrado (centro x 38,1; y 388,8), el segundo (Mira, 17 dp) abajo a la izquierda (centro x 31,3; y 402,9) y el tercero (Luna, 14,5 dp) abajo a la derecha (centro x 45,0; y 402,9). Se solapan 2-3 dp; el de abajo tapa el borde inferior del de arriba y el último tapa el borde derecho del segundo (orden de dibujo: primero, segundo, tercero). El nuestro (`DrawerGroupMark`) pone dos arriba y uno debajo: distinto. No se corrige a mano: lo hará `AvatarGroup(layout: "conversation")`. No se pudo medir el oráculo RN con el grupo (la RN del emulador no tiene la demo con grupo en esta ruta).

## v76 (2026-12-05): composer, selección en la web y «Fijar» en la página del gemie

- Composer, «con texto el micro se quita y el modo voz cede al enviar»: ya lo hace Bloom (`PortableMessageAction`: ocupado -> parar; vacío con `emptyAction` -> micro + voz; vacío con micro -> micro; con texto -> enviar), y la app pasa `onMicrophone` y `emptyAction`. Comprobado en el emulador (`oracle/v76-a-rest.png` en reposo micro + voz, `oracle/v76-a-typed.png` con «Hi» solo el enviar) y en la web a 390 (`oracle/v76-web-typed.png`, mismo módulo). El modo `.detached` usa la misma `PortableMessageAction`; no se pudo ver en reposo porque todas las conversaciones de la vista previa con gemies están «escribiendo» (el botón de parar). Para Bloom: `PortableMessageAction` solo mira `message.isEmpty`, así que con un ADJUNTO y sin texto sigue el micro/voz y no hay enviar (RN deja enviar); repro: adjuntar una foto con el borrador vacío. La transición suave no está en el componente.
- Web, selección: el check no se veía porque el DOM pinta el disco (posicionado) sobre el icono (estático) cuando son hermanos de un `ZStack`; ahora el check es hijo del disco (`AvatarSelectionMark`). El último botón de la barra de selección es el de la cabecera (`DrawerCloseButton`, archivo por plataforma): acoplado en la web es el glifo de plegar y no un segundo ×. La etiqueta «Preview» no se dibuja en la web (tapaba el retrato a 390 y rozaba el borde a 1280). El menú «+» sigue sin subtítulos en la web (el DOM no los dibuja; el de `claude/sidebar-port` ya lo declara así).
- Página del gemie: «Fijar/Quitar» (acción real: los fijados del cajón) junto a compartir, copiar, vaciar y eliminar. Con acción real no hay más filas del menú de ChatGPT: «Retry», «Search the web», «Branch», archivar, bloquear, añadir al inicio y archivos subidos no existen aquí.
- Se fusionó `claude/sidebar-port` actualizada (identidad de fila, no leídos, esqueleto, «sin resultados»); `SidebarState` pasó de `Gemies` a `Catalog` para que la página del gemie pueda fijar. No se fusionó `claude/sidebar-port-hover` (necesita `web-app3`) ni se aplicó `gemies-web-check4.patch` (`sidebarCollapsed` y `.onHover` no existen en `5dd3f153a`).

## v77 (2026-12-05): la respuesta de Alia ocupa la columna de lectura

La respuesta plana de Alia ya no lleva el tope de burbuja (`CHAT_BUBBLE_MAX`, 304): ni la terminada (`ChatPlainTurn`) ni la que llega (`ChatTailPlain`, que dibujaba un `ThreadBubble` plano de 304 y daba un salto al terminar) usan el tope; ambas son `AiChatAssistantMessage` en una columna centrada de `CHAT_COLUMN` (640). El tope queda solo para las burbujas de mensajería (gemie y grupo) hasta que llegue `.frame(maxWidth: "4/5")` (`claude/frame-fraction`). Comprobado a 1280 en la web (`oracle/v77-web-alia.png`: columna centrada de 640) y en el emulador (sin cambios en 420 dpi). El rótulo «Preview» no se dibuja en la web (v76), así que lo que el agente web vio con él ya no aparece. Los parches `gemies-web-check4.patch` y `gemies-sidebar-fold.patch` siguen sin aplicar hasta que `web-app3` esté en la línea.

## v80 (2026-12-05): la página del gemie como un perfil de Telegram (rama `claude/gemies-native-next`)

Referencia del dueño (`Downloads/2026-12-05 16.02.11.jpg`). `AgentDetailScreen`: barra transparente con solo la flecha de atrás, el personaje animado grande (120 dp) con su color, el nombre en negrita (insignia «Official gemie» si `isFeatured`) y su `@handle` en gris, una fila de cuatro botones redondos de cristal con su nombre debajo (Chat, Call, Pin/Unpin, More; «More» solo si el gemie tiene conversación guardada y abre el menú de la conversación: compartir enlace, dejar de compartir, copiar como Markdown, vaciar, eliminar), y tres tarjetas agrupadas (`SettingsSection` + `GroupedSection`): Chats (los hilos de `/agents/:id/threads`, uno con el personaje, título, estado y edad; la vista previa trae uno sintetizado de su conversación de ejemplo), Information (usuario, acerca de, propietario, tipo, chats, creado, «tu gemie por defecto») y Actions (editar, hacer por defecto, iniciar sesión, fijar). El ✕, el lápiz y los chips del diseño anterior se fueron; el lápiz es ahora la fila «Edit gemie», que abre el editor propio (`/@handle/edit`, o `/agents/edit/<id>` sin handle: `components/gemie-editor`, sobre `AgentCreator` de BloomUI).

Diferencias con la referencia: los botones miden 44 dp (`.size(.lg)`, el mayor token de control de Bloom; con `.frame` de 56 el cristal se vuelve un cuadrado redondeado), las filas de información llevan la etiqueta a la izquierda y el valor a la derecha (la referencia las apila), y no hay fila roja de eliminar: eliminar la conversación está en «More». «Silenciar», QR, «propietario» con enlace, modelo/potencia no existen aquí. No comprobado en la web ni contra el detalle del gemie de RN en el oráculo.

## v81 (2026-12-05): la página del gemie, afinada (rama `claude/gemies-native-next`)

Filas de Información con la etiqueta pequeña gris arriba y el valor debajo (`DetailInfoRow`); filas rojas «Clear conversation» y «Delete conversation» en la tarjeta de Acciones, con la confirmación destructiva del menú «More» (las dos comparten `clearConversationFlow`/`deleteConversationFlow`, ahora públicas en `ConversationMenu.bloom`); «More» centrado en su columna de 76 dp como los otros tres botones (el `Menu` se alineaba al borde de su columna: va entre dos `Spacer`); etiquetas cortas «Pin/Unpin» (la de `pinGemie`, «Pin to the top», se cortaba). Comprobado con el scroll hasta el final: la tarjeta de Acciones se ve entera con el degradado inferior. El caso oficial, en la vista previa: `gemies://agents/alia` abre la página de Alia con la insignia «Official gemie» (`isFeatured`).

Repro para Bloom, el círculo de cristal de 56 dp: `Button(Icon(.phone)).style(.glass).tint(.neutral).shape(.circle).size(.lg).frame(width: "56", height: "56")` dibuja un cuadrado redondeado (el cristal conserva el radio de 44); `.size(.xl)` es B0502 («`.size` takes controlSize tokens»: solo `xs sm md lg`). Mientras, los cuatro botones miden 44 dp.

## v83 (2026-12-05): la página del gemie usa la cabecera de la conversación (rama `claude/gemies-native-next`)

Se quitó el bloque de avatar grande, nombre y handle montado a mano. La página usa el mismo `TopToolbar` que `ChatThread` (título centrado, siempre visible, apilado, en cápsula, con `ChatHeaderVisual` como `titleVisual`), con la flecha de atrás sola y sin `titleAction`; `ChatHeaderVisual` y `ChatHeaderSpace` pasaron a ser públicos para compartirlos (el contenido empieza bajo la cápsula con `ChatHeaderSpace`). Debajo, como contenido, el `@handle` (y la insignia «Official gemie») y el resto como estaba. Medido por píxeles contra la conversación (`oracle/v83-chat.png` y `oracle/v83-detail.png`): cápsula de x=532, texto desde x=568, personaje de y=218 a 330, cápsula de y=349 a 454: idénticos. Web: mismo módulo, sin comprobar con este toolchain.

## v84 (2026-12-05): un único sitio para los enlaces a gemies, y medidas del composer (rama `claude/gemies-native-next`)

- `Sources/Gemies/GemieLink.bloom`: `gemieChatRoute(id)`, `gemieDetailRoute(id)`, `catalogueRoute()` y `gemieChatRoute(handle:)` (busca el handle en el catálogo con `agentIdForHandle`, que acepta `@pepe`, `pepe` y `alia`). Por ahí pasan el cajón (filas y fijados), las tarjetas, el botón Chat de la página, el detalle y las notificaciones. Hoy dan `gemie/<id>` y `agents/<id>`; cuando llegue el override de ruta de Bloom (`claude/route-override`) basta cambiar estas funciones y los casos de `Route`. Los grupos y Alia siguen en `/c/<id>`, como en producción.
- Composer, gemie (separado) contra Alia (píldora), en reposo y a 420 dpi: píldora del gemie de y=2200 a 2337 (137 px, 52,2 dp); la de Alia de 1976 a 2108 (133 px, 50,7 dp). La isla de acción del gemie mide 144x129 px (55x49 dp): no es un círculo, es un rectángulo redondeado, como el cristal de 56 dp de los botones. Para Bloom: la isla de `layout: "chat"` debería ser un círculo de la altura de la píldora.
- Bloom (toolchain scratch): `crates/lang/src/dom_runtime.rs` no incluye `agent-avatar-account-colors.generated.ts` en la lista de runtime del DOM, así que `bloom test` y `bloom build web` fallan con `becf84019`; se añadió la entrada solo en el scratch y los 115 tests pasan. Con ese arreglo la web sigue sin compilar con este toolchain (`./platform/glass-host` y `./platform/menu-host` no se resuelven desde `@oxy.so/bloom-language/lib`).

## v86 (2026-12-05): la cabecera completa y dónde se centra el título (rama `claude/gemies-native-next`)

Con `claude/avatars` `fd1c184b4` (el velo de la barra de fuera ya no tapa la de dentro) el grupo de la cabecera se ve entero con el atrás y el menú (`oracle/v86-group.png`); el chat 1:1 y la página del gemie, igual. Settings conserva su flecha de atrás y su lupa (`v86-x-settings.png`). En el intercambio de solo lectura siguen DOS flechas (la de la pila y la de la pantalla de Codex, `v86-x-exchange.png`): `navigationBarBackButtonHidden(exchange)` no la quita; pendiente.

Centro del título (cápsula del nombre), a 420 dpi y 1080 px (centro de la pantalla = 540), por filas de píxeles:

| Caso | Cápsula | Centro | Desvío |
|---|---|---|---|
| Chat de gemie (☰ a la izquierda, teléfono a la derecha), nombre corto | 532-686 | 609 | +69 |
| Grupo (☰ a la izquierda, nada a la derecha), nombre largo | 417-798 | 607,5 | +67,5 |
| Página del gemie (← a la izquierda, nada a la derecha), nombre corto | 532-686 | 609 | +69 |

El título queda en x≈608 en los tres, con botones a un lado, a los dos o a uno solo y con nombres de anchos distintos: no se centra en la pantalla ni en el hueco entre botones. Intercambio, segunda línea y la web (390 y 1280) no medidos: el intercambio dibuja el título a la izquierda como texto, `.subtitle` no existe en el backend de Kotlin, y la web no compila con este toolchain. Repro para Bloom: `TopToolbar("Pepe").titleAlign(.center).titleReveal(.always).titleLayout(.stacked).titleAppearance(.capsule).titleVisual { AgentAvatar(...) }` con `.toolbarLeading(Button(...))` y sin `.toolbar`: la cápsula queda en x≈608 con 1080 px, no en 540. El estado en vivo («Thinking…», «Typing…») está escrito (`chatHeaderStatus`) y sin dibujar a la espera de `TopToolbar(...).subtitle(...)` en Kotlin: el compilador responde «the top toolbar's `.subtitle` on the native host is not supported by this backend yet» (`kotlin.rs`).

## v87 (2026-12-05): rutas `/@handle`, botones de 56 dp e isla circular (rama `claude/gemies-native-next`)

- Con `claude/route-override`: `@route("/@:handle") case gemie(handle:)` y `@route("/@:handle/details") case gemieDetail(handle:)`. `GemieLink` decide: `/@handle` si el gemie tiene handle, `/agents/<id>` si no (como `agents/[id]` de producción); `Route.agents`, `settings/*` y `c/<id>` (Alia y grupos) no cambian. `GemieByHandle` (módulo `Catalog`) resuelve el handle con `agentIdForHandle` y, en un arranque en frío, lee antes las listas y enseña el esqueleto; `alia` es su pantalla de inicio y su página oficial. Comprobado en el emulador: `gemies://@pepe` (chat), `gemies://@pepe/details` (página), `gemies://agents/alia` (sigue abriendo la página de Alia, no redirige) y `gemies://@zzz` («This gemie is not here»). Tests: `agentIdForHandle` y `handleForAgentId` (116 en total); no hay tests de navegación de la app (`Route` vive en el módulo de la app, sin pruebas) ni de «atrás desde un deep link».
- Con `claude/chrome-match` `454c363c8`: los botones de la página del gemie son `.size(.xl)`, círculos de 56 dp (147 px); la isla de acción del composer del gemie, de 144x129 px antes, mide ahora 135x137 px (un círculo de 52 dp, la altura de la píldora, que mide 137 px).
- Merge del toolchain scratch: se regeneró `PortableComposer` con `generate-portable-composer.mjs` (no a mano); `structure.generated.ts` y `styles.generated.ts` se tomaron del lado de `route-override` porque su generador necesita dependencias de Node que no se pueden instalar aquí.
- Pendiente: la pantalla «not here» no tiene botón de atrás (no declara cabecera).

## v88 (2026-12-05): el título centrado, la segunda línea de la cápsula y el logo al inicio (rama `claude/gemies-native-next`)

Con `claude/toolbar-title` `a7631c8aa` (y `avatars` `e01230161`):

- Título centrado sin medir. Centro de la cápsula a 1080 px (centro = 540): chat de gemie con ☰ a la izquierda y teléfono a la derecha 469-611 -> 540; página del gemie (solo ←) 452-627 -> 539,5; grupo 346-734 -> 540 (`oracle/v88-title-center-*.png`). Antes 608-609 en los tres.
- `.subtitle` en la cápsula: en la conversación el estado en vivo («Thinking…» antes de la primera palabra, «Typing…» mientras llega, en un grupo la línea que nombra quién escribe); en la página del gemie su `@handle` (el texto suelto bajo la cabecera se quitó). El estado «Working…» no existe: `ChatStore` solo distingue enviando, llegando y fallo, y la API real no manda un estado de herramienta; queda para cuando la haya.
- Intercambio: una sola flecha de atrás. La pantalla «This gemie is not here» y el esqueleto tienen cabecera con la flecha (`GemieByHandle`).
- La cabecera reserva ahora ella misma la banda del título: `CHAT_HEADER_SPACE` bajó de 132 dp a 32 dp (con la segunda línea el contenido bajaba 77 px de más); es una constante, no una medida.
- El logo y «Gemies» del cajón son un único botón (`DrawerHeader`, `onHome`, 44 dp de alto, rol de enlace, etiqueta «Go to home»/«Ir al inicio»): cierra el cajón y va al inicio (la pestaña de Alia). Comprobado en el emulador desde `@pepe`. En web no es un `<a href="/">` real: `Shell` no conoce `Route`; haría falta pasar un `NavigationLink` desde el cajón. Sin test de navegación (la app no tiene).
- Auditoría perf: sin mediciones en tiempo de ejecución en `packages/native/Sources` ni `packages/sdk/bloom/Sources` (ni `GeometryReader`, `onLayout` ni `onSizeChanged`); el hilo es un `VirtualList`; Activity, catálogo y los listados de Settings son `ScrollView` de columnas cortas. Sin cambios ni medidas de `gfxinfo` todavía: espero `claude/perf-declarative`.

## v89 (2026-12-05): pruebas de navegación, «Working…» en la demo y los cuatro botones (rama `claude/gemies-native-next`)

- Pruebas de navegación: `bloom test` no puede probar pantallas ni rutas de la app: un módulo con `Routable` arrastra el runtime DOM de `@oxy.so/bloom-language/lib` (publicado, sin `platform/*-host`) y rompe TODA la ejecución de tests (se probó sacando `Route` a un módulo `AppRoutes` con un `RouteTests` que leía `href(...)`; se deshizo). En su lugar, `scripts/navigation-device.sh` (solo emulador o dispositivo de pruebas) arranca la app por deep link y comprueba el árbol de `uiautomator`: `gemies://@pepe` (chat con Atrás y teléfono), `@pepe/details` (Atrás y las cuatro acciones), `@zzz` («This gemie is not here» con Atrás), el intercambio con UNA flecha, `c/preview-group` con Atrás, Atrás desde un deep link (llega al inicio) y el logo del cajón → inicio. Las 10 pasan en el emulador. Además hay tests de `agentIdForHandle`/`handleForAgentId`.
- Logo como enlace real en web: no se puede aún. `NavigationLink(Route.x) { … }` aparece en `docs/bloom-stdlib.mdx` como ejemplo, pero no es un nodo (B0202 «cannot find `NavigationLink` in scope»). Repro: `NavigationLink(Route.alia) { Text("Home") }` en cualquier vista. Hasta entonces el logo es un botón con rol de enlace (nativo y web).
- «Working…»/«Trabajando…»: `ChatStore.working` (y `ChatTail.working`), que el guion de la demo activa 2,5 s tras «Thinking…» y apaga cuando llegan las palabras; el subtítulo de la cápsula lo muestra (`Pepe / Working…`, `oracle/v89-status-9.png`). En la API real el backend YA emite los eventos: `alia.agent_tool` (una herramienta empieza) y `alia.tool_result` (termina), más `alia.reasoning` («pensando»), `alia.agent_start`/`alia.agent_end` (el turno de un gemie) y `alia.plan_preview` (`docs/chat-runtime.mdx`, `packages/api/src`). Falta que el cliente nativo (`ChatSending`, el lector del SSE) los lea: `agent_tool` -> `setWorking(true)`, `tool_result` -> `setWorking(false)`. No hace falta un campo nuevo en el backend.
- Los cuatro botones de la página del gemie ya eran un grupo centrado de ancho fijo con hueco fijo, no repartidos (columnas de 72 dp con hueco `.lg`; a 720 dp, `oracle/v89-detail-720.png`, el grupo mide lo mismo y queda centrado; 4x72+3x16 = 336 dp caben a 360 dp).
- Iconos de los botones de 56 dp: la tinta del icono mide 36 px (13,7 dp) dentro de un círculo de 147 px (56 dp): 0,25 del botón; el código de la app no fija tamaño de icono. Es de Bloom (`chrome-match`: el tamaño del icono por token para `xl`).

### v90: estado en vivo real, limpieza y puerta de pureza

- **Estado en vivo desde el SSE** (`Sources/Api/Stream.bloom`, `Turn.bloom`, `ChatSending.bloom`). `ChatStreamState` lleva ahora `openTools` (ids de llamadas abiertas) y `reasoning`. Eventos del API (`docs/chat-runtime.mdx`, `stream-runner.ts`, `room/engine.ts`, `turn-replay/fold.ts`):
  - `delta.tool_calls[].id` del modelo y `alia.agent_tool` con `phase: call` (un gemie consultado) abren una herramienta; `alia.tool_result` (`tool_call_id`) y `alia.agent_tool` con `phase: result` la cierran. Mientras haya alguna abierta, `working` es verdadero: varias seguidas mantienen «Working…» hasta el último resultado.
  - `alia.reasoning` con contenido pone `reasoning` (el subtítulo dice «Thinking…»); las primeras palabras del texto lo apagan.
  - `[DONE]` y un error del API lo apagan todo (`settle()`); el fallo, el fin y el descarte (abort del usuario, `turn_cancelled`) lo apagan en `ChatStore` (`finish`, `fail`, `dismiss`).
  - `StreamSink` avisa solo cuando cambia (`onActivity(working, thinking)`), no en cada trozo; `ChatStore.setWorking/setThinking` y `ChatTail.thinking` alimentan el subtítulo. Sin medir nada en ejecución.
  - Tests: 3 de `ApiTests` (dos herramientas en fila, gemie consultado, razonamiento/`[DONE]`/error) y 1 de `ChatTests` (fin, fallo y descarte). Total 120 tests.
- **Limpieza de `packages/native`**: fuera `SettingsButton`, `DrawerGemie`, `DrawerChatGlyph`, `previewReply` (y su stub de tienda), la ruta por handle sin uso de `GemieLink`, las constantes `ALIA_COLUMN`, `CHAT_HEADER_GROUP`, `CAMERA_SHUTTER`, `CAMERA_SIDE`, `CAT_AVATAR_LARGE`, `DRAWER_LOGO`, `RESPONSE_LENGTHS`, `ACTIVITY_FILTERS` y 26 claves de `Localizable` sin uso (en y es). `bloom check`: 0 errores, 0 avisos.
- **Puertas sobre el APK de tienda** (`build-store`: stub de `PreviewSession`, release): `check-preview-absent`, `check-fixtures-absent` y `check-apk-purity` pasan; 6,60 MiB (límite 15). La puerta de pureza fallaba por dos bibliotecas de CameraX (`libimage_processing_util_jni.so`, `libsurface_util_jni.so`, C++ sin JS) que la hoja de cámara arrastra: se añaden a `scripts/apk-purity-allowed-libs.txt` con su motivo.
- **Icono en los botones de 56 dp** (`claude/chrome-match`, `cd8b3ebab`, fusionado en `src-next` como `4795d2482`; conflictos solo en los dos `*.generated.ts` del DOM, tomado un lado). El glifo por defecto de un botón de solo icono es 14, 16, 20, 20, 24 dp (xs…xl). Medido en la página del gemie (`@pepe/details`, 420 dpi, tinta del glifo; el teléfono ocupa 0,745 de su caja): antes 13,7 / 12,2 / 12,6 dp; ahora chat 20,2, llamada 17,9, fijar 18,7, más 17,9 de alto, es decir caja de 24 dp (43 % del botón, referencia Telegram ~45 %); a la vista, proporcionado.
  - Hueco de Bloom que apareció: el botón solo detecta «solo icono» si su contenido es literalmente `Icon(...)` (`native/src/kotlin.rs`, `Button(Icon(.x))`); un `View` propio que envuelve el `Icon` (`DetailActionGlyph`) lo esconde y el glifo cae a `sm`. En la app, `DetailAction` pone `Button(Icon(kind == … ? .chat3 : …))` y el envoltorio se borró. Para Bloom: detectar el icono a través de un `View` propio, o un modificador `.iconOnly()`.
- Pendientes de Bloom, sin cambios: `NavigationLink` (enlace web real del logo), `claude/perf-declarative`.

### v91: `NavigationLink` en el logo del cajón (web)

- Bloom: `src-next` incorpora `claude/toolbar-title` (`c5a5cec3e`, con `NavigationLink`) y el commit `.iconOnly()` de `claude/chrome-match` (`84a62b09a`, cherry-pick: la rama está rebasada sobre `main` y su fusión daba cientos de conflictos con la base vieja; el intento en `src-next2` desde `main` tampoco cerró con `toolbar-title`, que sigue en la base vieja). En la fusión de `toolbar-title` quedaron marcas de conflicto en tres archivos del DOM (`navigator.ts`, `nodes.css`, un test) que rompían `bloom test`; resueltas y toolchain reconstruida.
- Web (`Shell/DrawerChrome.web.bloom`): `DrawerHeader(text:onClose:home:onHome:)`, con `home: Routable` (la app pasa `Route.alia`), dibuja `NavigationLink(home) { DrawerHomeContent }`. Comprobado en Chrome headless sobre el build DOM: `<a class="bl-nav-link" href="/" aria-label="Go to home">` real.
- Nativo (`Shell/DrawerChrome.bloom`): se mantiene el botón con rol de enlace que cierra el cajón y va al home. Con `NavigationLink` en el dispositivo la ruta se empuja pero **el cajón reveal se queda abierto** (captura: Alia detrás, cajón delante) y `navigation-device.sh` ("the logo goes to the home") falla. Es un hueco de Bloom: un `NavigationLink` dentro de un cajón reveal debe cerrarlo, o aceptar una acción (`NavigationLink(route, then:)`/`.onNavigate`). Sin él, el de la app sería una mano de Kotlin o un medidor de ruta. Con el botón: las 10 comprobaciones de `navigation-device.sh` pasan.
- Las puertas sobre el APK de tienda siguen pasando (preview, fixtures, pureza; 6,60 MiB).

### v92: una pantalla, una barra

- `Catalog/GemieByHandle.bloom`: el `.topToolbar(TopToolbar(""))` del `ZStack` exterior envolvía pantallas que ya declaran su barra y su composer (la causa de tres barras apiladas en `/@pepe` en la web). Fuera. Ahora el esqueleto y el estado «This gemie is not here» llevan cada uno su barra (`.topToolbar(TopToolbar("").titleAppearance(.plain).onBack { dismiss() })`); las pantallas de arriba declaran la suya. Lo mismo en `GemieChatScreen` (`agents/<id>`), que no tenía barra en esos dos estados.
- Por qué `.onBack`: en el DOM, la flecha de atrás la pone el navegador (`giveBack`, `navigator.ts`) solo si la raíz de la pantalla es el anfitrión `bl-top-toolbar-screen`; con la barra dentro de una rama del `ZStack` no es la raíz y la barra salía sin flecha (medido en Chrome headless sobre el build DOM: 0 flechas en `/@zzz`; con `.onBack`, 1, igual que antes). Para Bloom: `giveBack` debería buscar el anfitrión a través de un contenedor condicional.
- Revisado el patrón en `packages/native/Sources` y `packages/sdk/bloom`: no hay otro contenedor con `.topToolbar`/`.bottomToolbar` que envuelva pantallas con barra propia (`AliaScreen`, `ChatScreen`, `CatalogScreens`, `Skills`, `Settings`… declaran la suya sobre su propia pantalla; el SDK no declara ninguna).
- Nativo: sin cambio visible (captura de `@zzz` igual a la de v88: flecha sola y el texto; una sola flecha en el árbol de accesibilidad), `navigation-device.sh` pasa las 10 comprobaciones, 120 tests.

### v93: el contenido sin scroll empezaba bajo la barra

- Causa de raíz (Kotlin de Bloom, `ScreenChromeBody`): con `.topToolbarPlacement(.inset)` (la de por defecto) el hueco de la barra solo llega al contenido que lo consume, es decir, a `ScrollView`/listas (`LocalChromeInsets.top`); el cuerpo de la pantalla es una caja a pantalla completa, sin relleno. Un `EmptyState` o unas filas fuera de un `ScrollView` empiezan en y=0, bajo la barra opaca. En `@zzz` el icono y el título (uiautomator: título en y 190-253) quedaban tapados y solo se veía la descripción (y≈285), igual en v88; el esqueleto también tenía su primera fila cortada. No es color ni altura 0.
- Arreglo en la app, como las demás pantallas (todas sus estados vacíos van dentro de un `ScrollView`): `GemieMissingScreen(missing:)` (`Catalog/CatalogScreens.bloom`) envuelve el esqueleto y «This gemie is not here» en un `ScrollView` con su barra; lo usan `GemieByHandle` y `GemieChatScreen`. Después: icono (y≈425), título (y≈497-560) y descripción (y≈592-645) visibles, atrás una sola vez (`v93-notfound-before/after.png`).
- Revisado el patrón: `ChatScreen` (cargando, sin sesión, vacío, no está, falló), `ActivityScreen` (sin sesión, falló), catálogo vacío/falló (dentro del `ScrollView` del catálogo), Skills, Settings, Assistant, Connectors y Billing ya van dentro de un `ScrollView`; `AgentDetailScreen` reserva su hueco con `DETAIL_TOP`. No quedan estados sin scroll.
- Para Bloom (opcional): `docs/screen.mdx` dice que «una pantalla cuyo contenido no ata ningún scroller mantiene su caja de contenido con relleno bajo la barra superior»; en Kotlin no pasa. Repro mínimo: `VStack { EmptyState("Hello").icon(.robot2) }.topToolbar(TopToolbar("T"))` como raíz de una pantalla; el icono y el título quedan bajo la barra. El entorno `contentInsets` existe, pero no lo uso: la app sigue la vía del scroll.

### v94: facturación, planes, catálogo y ficha, convertidos desde el original (rama `feat/g-rest`)

Todo salió del código del original (`packages/app`, árbol `own-toolbar` de esta rama), no de capturas; la matriz (`native-parity.md`) refleja el estado.

- **Facturación** (`/settings/usage`, `UsagePage` en `Billing/UsageScreen.bloom`, de `billing-section.tsx`): tarjeta del plan (de pago con precio y renovación o fin, gratis con recarga diaria, plan de Oxy), bolsa de Oxy con «Gestionar», créditos, cancelar y los 10 últimos movimientos. La decisión de qué plan se tiene vive en `BillingKit` (`planHolding`, `planAction`, `subscribeStep`, `cancellable`; 15 pruebas nuevas).
- **Planes** (`/subscribe`, `Billing/BillingScreens.bloom`, de `subscribe.tsx` y `subscribe-shared.tsx`): el botón de cada plan según lo que se tiene (subir, bajar, reactivar, cambiar de periodo, plan actual), `POST /billing/subscription/change-plan`, confirmación al bajar, Free = cancelar al fin del periodo con confirmación destructiva, un cambio solo avisa si la cuenta sigue siendo la misma. Sin sesión, pulsar inicia sesión.
- **Decisión que sale del original, no mía**: el checkout y los paquetes de créditos solo se venden en la web (`creditsSoldHere`: una app de tienda no puede cobrar bienes digitales fuera de la facturación de la tienda). En Android el botón de un plan sin suscripción queda inactivo con sesión, igual que en la app de hoy; antes abría gemies.ai/subscribe. `BillingKit.creditsSoldHere()` es la única puerta; en la web nueva tampoco vende porque falta el cliente de facturación de Oxy (hueco `oxy-services-billing`).
- **General**: la tarjeta del plan y la fila «Límites» (`Billing/GeneralPlan.bloom`, de `general-section.tsx` + `GeneralSettings.bloom`), sobre el resto de ajustes.
- **Catálogo** (`/agents`, `Catalog/CatalogueScreen.bloom`, de `agents.tsx`, `agent-listing-row.tsx` y `catalogue-items.ts`): resumen con Destacados y una muestra por clase («Ver todo»), búsqueda en descripción, clase y tags, nombres de clase traducidos, filas con «by autor» y Chat, dos columnas con `Grid` de Bloom (`columns(2).minCellWidth(320)`, sin leer el ancho de la ventana), `.refreshable` y «Crear».
- **Crear un gemie** (`startNewGemie`): abre el chat de Alia con el primer mensaje `agents.createViaChat`; lo usan el «Crear» del catálogo y el «+» del cajón (que antes abría gemies.ai).
- **Pestaña Gemies**: sin sesión o sin gemies propios dibuja el catálogo (antes la portada de Alia), con el esqueleto mientras cargan «mis gemies» y «no se pudo cargar» con Reintentar (`CatalogStore.mineState`).
- **Ficha del gemie**: capacidades (las siete familias, nunca un `mcp:<id>`), tags, contrataciones y el interruptor del dueño (`PATCH /agents/:id/status`).
- **No hecho y por qué**: diálogo de límite de uso (hay que leer el cuerpo del 402/429 en el turno y apagar el compositor: es del chat), cuadrícula de actividad y reseñas/valoración (Kotlin de Bloom no dibuja `ActivityHeatmap`, `Rating` ni `RatingInput`), editor del gemie (`ag-creator`), conectar cuenta (`sc-auth-session`), push y tiempo real (`native:fcm`, `platform-websocket`). Huecos nuevos en la matriz: `settings-plan-card`, `oxy-services-billing`, `settings-display-currency`.
- **Verificado**: `bloom check` (0 errores, 0 avisos), `bloom test` (139 pruebas), `bloom fmt --check`. **No ejecutado**: ninguna compilación de Android, ningún dispositivo ni la web; las pantallas nuevas están leídas, no vistas.

### v94: la calidad del hilo (rama `feat/g-thread`)

Convertido del SDK (`ThreadRow`, `use-conversation-stream`, `resumable-stream`, `QuestionCard`, `ReplyMarkdown`, `use-thread-history`), con las pruebas de `bloom test` y la generación de Kotlin (`bloom build android --generate`, sin compilar en dispositivo):

- **Fallos** (`Api/Failure.bloom`, `Chat/ChatText.bloom#failureWords`): el sobre de error del API (código, reintentable, referencia, traza, función, límite) y la tarjeta del SDK: «no pudo responder» o «interrumpido» si ya había texto (que se conserva), «Inténtalo de nuevo» solo si es reintentable, `código · Ref …` debajo. La puerta de función bloqueada devuelve las palabras al compositor. El reintento va con `turnId` y `assistantMessageId` nuevos (el servidor guarda un recibo del turno fallido y lo contestaría igual).
- **Parar** pide `POST /v1/chat/turns/:id/cancel` y solo corta la lectura si el servidor dice `cancelled`; lo ya escrito se conserva.
- **Reanudar** (`Api/Turn.bloom#streamTurn`): si el flujo se corta sin `[DONE]` se reabre `GET /v1/chat/turns/:id/stream` desde el último fotograma; `alia.snapshot` sustituye el estado.
- **Menú del turno**: Volver a generar (la última respuesta), Me gusta y No me gusta; la respuesta se guarda con el id con que se dibuja.
- **Hilo `/@handle`**: `GET /agents/thread/:handle` (o `/agents/:id/thread`), historial por páginas con la separación «Nueva conversación» y una línea «Cargar mensajes anteriores».
- **Mensajes**: imágenes `image_url` del historial; palabras sin las etiquetas de Telegram ni el título (`processMessage`); bloques ricos; llamadas de herramienta con «Trabajó N min»; tarjeta de preguntas sobre el compositor.
- **Huecos de Bloom** nuevos (en `items-chat.json`): `VirtualList.onStartReached`, `Questionnaire` y la ranura `question` del Composer en Kotlin, `TaskList`/`WebSearch`/`Collapsible`, glifos `thumbDown`/`refresh` y `Rating`, `Toast`, navegador interno.
- **Método**: el compilador de este entorno (`stable-view`) es más viejo que lo que la app pide (`.subtitle` de la cápsula y `accountColor` del avatar no los baja a Kotlin), así que `bloom build android --generate` falla sobre la app entera; para leer lo que se genera de mis cambios se copia el árbol a un directorio temporal sin esas dos construcciones.

## Decisiones

- **Id**: el nativo sustituirá a `ai.gemies.app` con el mismo id. Mientras tanto el test es
  `ai.gemies.app` (en `Package.bloom`, el mismo id que la app RN: sustituye a la app RN, no convive). Al sustituir:
  cambiar `id`, y poner `version`/`build` con la regla de oxy (`build = major·10⁶ + minor·10³ + patch`),
  por encima de todo versionCode que Play tenga (la app RN va por 1.1.0 = 1001000); el 2.0.0 sería el
  siguiente razonable. Requiere confirmar la clave de firma del ecosistema (la de `android-release.yml`).
- **Rutas sin migrar abren la web** (`gemies.ai`): `ComingScreen` («Abrir en gemies.ai»), como el de Mention.
  Las rutas de `Route` ya siguen los paths de la web (`/c/<id>`, `/gemies`, `/skills`, `/subscribe`,
  `/shared/<token>`), y el esquema `gemies://` abre la ruta.
- **Sesión de Oxy**: rebanada 3, conectada con `OxyNativeHost` (ver «Sesión de Oxy» más abajo), sin probar con una cuenta real; el manifiesto
  declara los permisos y consultas, pero no `declaredPermissions` (más abajo).
- **Prioridad**: Android y web. iOS/OxyOS después; el `.bloom` ya declara `.iOS(17)` pero no se ha construido.
- **Nombres**: «toolbar» (`.toolbarLeading`), nada de header/footer en el código propio.
- **Sin JavaScript en `packages/native`**: ni `package.json` ni fuentes JS/TS ni enlaces a `node_modules`. Lo vigila el workflow
  `native-purity.yml`.
- **Nada de rodeos**: lo que Bloom no soporta bien se documenta como hueco con su reproducción mínima y no se rodea (ni `sed` sobre
  lo generado, ni reescribir `MainActivity.kt`, ni enlaces simbólicos, ni copias de versiones).

## Qué hay en `packages/native`

- `Package.bloom`: `.app` (Gemies, `ai.gemies.app`, 0.1.0, build 1000, esquema `gemies`, permisos y consultas de la
  sesión de Oxy), los módulos (`Activity`, `Alia`, `Catalog`, `Session`, `Settings` y sus `*Kit`) y las pruebas.
- `Sources/Gemies/App.bloom`: `NavigationStack` con las pestañas y `Route` (alia, gemies, activity, settings y las rutas pendientes),
  y el tema de la app (`.colorPreset`/`.colorScope`). `Screens.bloom`: `ComingScreen`, `GeneralPage`.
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
# Bloom be8491abb (o posterior): bloom y bloom-native en PATH; JDK 17+, Android SDK, Gradle 9.4.1 ($BLOOM_GRADLE o $GRADLE_HOME)
# y el checkout de oxy (con packages/core/bloom-android) al lado de Gemies: ../../../oxy desde packages/native (ver «Sesión de Oxy»)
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

## Sesión de Oxy (rebanada 3): conectada, sin probar con una cuenta real

Bloom `be8491abb` (la rama `claude/toolbar-rename`, con G3 `27779661c` y `Concurrency` `be8491abb`; compilado en
`.android-build/bloom-toolchain/be8491abb-target/release`) y el paquete importable de oxy (rama `claude/oxy-bloom-native`,
`packages/core/bloom` = `OxyCore` y `OxyDeviceSession`; `packages/core/bloom-android` = `OxyHost`, con `OxyNativeHost` y la `extern native`
`OxyPlatform`). Ya no hay ningún bloqueo del hito 3 salvo los dos de abajo.

### Cómo se importa y qué pide a otra máquina o a CI

`Package.bloom` de `packages/native`:

```swift
.package("OxyCore", path: "../../../oxy/packages/core/bloom"),
.package("OxyHost", path: "../../../oxy/packages/core/bloom-android"),
```

Bloom lee una dependencia por ruta **relativa a `packages/native`**. La relación estable que elegí es la del árbol de trabajo normal de
OxyHQ: `OxyHQ/Gemies` y `OxyHQ/oxy` **uno al lado del otro** (y el checkout de `oxy` con esos paquetes, que hoy solo están en la rama
`claude/oxy-bloom-native`: en `main` de oxy todavía no existen). No uso rutas absolutas (no valen en un repositorio compartido) ni enlaces.
Consecuencias, comprobadas:

- Si el hermano no está, `bloom check`, `bloom test` y `bloom build android` paran con
  `error[B0810]: the package OxyCore at <…>/oxy/packages/core/bloom does not evaluate: a manifest is let package = Package(…)`.
  (`bloom build web --view Settings/GeneralSettingsPage` sigue funcionando: no lee el código de Oxy.)
- **En un worktree de Git de Gemies (`Gemies/.worktrees/<x>`) la relación no se cumple** (`../../../oxy` cae en `Gemies/.worktrees/oxy`), que es
  el caso de este. Para verificarlo aquí construí desde una copia de `packages/native` cuyo `Package.bloom` solo difiere en esas dos rutas, que
  apuntan al worktree de oxy (`/Users/nate/Developer/OxyHQ/oxy-worktrees/oxy-bloom-native`); lo demás es idéntico byte a byte. Bloom acepta ahí
  una ruta absoluta. Lo que se instaló en el emulador y en el Pixel salió de esa copia.
- CI (seldon): el workflow que construya la app necesita `oxy` clonado como hermano de `Gemies` (o ejecutar `bloom` desde un directorio donde
  lo esté) y `bloom`/`bloom-native` de `be8491abb` o posterior. `native-purity.yml` no construye la app y no cambia.
- La alternativa que Bloom documenta (`.package("OxyCore", npm: "@oxy.so/core")`) no se lee en el build nativo y exigiría `bun install`.

### Qué hay

- `Sources/Session` (sin vistas: las pruebas que dependen de él compilan para el DOM): `Session` (`@Observable`), con los nombres de `AccountFlow`
  (`phase`: `.resolving`/`.signedOut`/`.signedIn(id)`, `profile`, `pending`, `commonsMissing`, `error`, `start()`, `signIn()`, `signOut()`).
  Lo que contesta es una `OxyAccount` de oxy (`OxyNativeHost` en Android: arranque en frío con la credencial del Keystore o la sesión del
  dispositivo, «Sign in with Oxy» probado por Commons, `GET /users/me`, cierre de sesión compartido; `OxyWebHost` en la web).
- `Sources/Account`: `AccountSection`, la sección «Cuenta» de Ajustes: sin sesión, una fila «Sign in with Oxy» (con la razón si Commons falta); con sesión, el nombre (o `@usuario`)
  y «Cerrar sesión»; mientras arranca, una fila muda (nunca un spinner).
- Alia, Gemies y Activity: estado «sesión cerrada» ya diseñado (ahora solo cuando el arranque ya decidió que no hay sesión), esqueleto mientras se resuelve, y el botón llama a
  `Session.signIn()` (antes abría gemies.ai en el navegador). Con sesión y sin datos (aún no hay red de actividad ni de gemies) muestran su estado vacío, nada inventado.
- `App.bloom`: `.task { await Session.shared.start() }` en la raíz.
- Cadenas `account.*` copiadas de las de Oxy (`accountSwitcher.commonsNotInstalled`, `common.errors.signOutFailed`, `signin.errors.generic`…) a `Resources/Localizable/{en,es}.json`.
- Sin «Get Commons» como acción: no hay una URL de la ficha de Commons decidida (no la he inventado); el texto de Oxy ya dice «Get the app».

### Resultados

- `bloom check` 0 errores, `bloom test` 17 pruebas, `bloom fmt --check`, `check-version.sh`, `gen-web-catalogs.sh --check` en verde (desde la copia para las que leen Oxy).
- `bloom build android --target native --release`: APK de **1,73 MiB** (1 816 906 bytes; 1,70 MiB antes de la sesión: **+33 KiB**), `check-apk-purity.sh` en verde (un dex, el
  único `.so` permitido). El tope es 15 MiB. `Conformance` no entra: Bloom solo compila los módulos que la app importa (y los que estos importan), `Conformance` no es
  uno; no hay código muerto que medir. `check-fixtures-absent.sh` en verde.
- Manifiesto: los dos permisos, las seis consultas, sin `<permission>` declarado.
- Emulador API 35 **sin Commons** (`shots/v4/`): arranque en frío, `Activity` en «sesión cerrada» (`01`); al tocar «Sign in», `commonsMissing` y el texto
  «Don't have Commons? Get the app to sign in with your Oxy ID.» (`02`, `03`); Ajustes → «Cuenta» con la fila «Sign in with Oxy» y la misma razón (`04`);
  logcat: `Failed to find provider info for so.oxy.commons.identity` (y `.dev.identity`), que es la consulta al provider; ningún cierre de la app.
- Pixel: instalado con `adb install -r` (Success). **No lo he abierto**: estaba desbloqueado y con la pantalla encendida, y el arranque de la app consulta los
  providers de Commons y Accounts del dispositivo (el arranque en frío une la sesión compartida): con una app firmada con la clave del ecosistema y un id de la lista adoptaría la
  cuenta del dueño, y el encargo es no iniciar sesión con sus cuentas. Con esta firma y este id el provider la rechaza, pero no quise comprobarlo a ciegas.

### Qué no se probó

Un `ContentResolver` real contra Commons (el emulador no tiene Commons y el Pixel no se abrió), el permiso de firma y la comprobación del certificado, el Keystore con una credencial real,
la llamada a `api.oxy.so` (el emulador estaba en modo avión), la rama «sesión abierta» de la interfaz (`AccountSection` con perfil, «Cerrar sesión», pantallas con sesión: el código está y compila, no se ha
visto en pantalla), ni `AccountFlow`.

### Lo que falta

- **`AccountFlow` de `OxyAccountUI`**: no se puede importar junto a `OxyCore` (G11 de oxy: ambos declaran los tipos de inicio de sesión, `B0807`; `OxyHostAccount` está en su propio paquete
  por eso). `Session` usa los nombres de `AccountFlow` (más abajo, su contrato) para delegarle el trabajo el día que se pueda; hoy el cambio de cuenta (`accounts()`, `switchTo`) tampoco existe (en oxy tampoco: `[]` y `.unavailable`).
- `declaredPermissions` y firma del ecosistema (siguiente apartado). Confirmar con el dueño el contrato entre productos Oxy (AGENTS.md) antes de publicar: el encargo lo autorizó para esta rama.

Contrato exacto de `AccountFlow` (`OxyAccountUI`, `AccountFlow.bloom`), para cuando sea importable:

```swift
public protocol AccountHost {
  func resume() async -> String?                       // id de la cuenta, o none; nunca inicia sesión
  func signInWithOxy() async -> AccountOutcome         // .done | .unavailable | .failed(code?, status, retryAfter?)
  func profile() async -> AccountProfile?              // id, username?, displayName?, avatarUrl?
  func accounts() async -> [AccountOption]             // hoy [] en Android
  func switchTo(_ accountId: String) async -> AccountOutcome   // hoy .unavailable
  func signOut() async -> Bool
}
@Observable public final class AccountFlow {
  public private(set) var phase: AccountPhase          // .resolving | .signedOut | .signedIn(String)
  public private(set) var profile: AccountProfile?
  public private(set) var accounts: [AccountOption]
  public private(set) var pending: Bool
  public private(set) var error: FlowMessage?          // { key, args }
  public private(set) var commonsMissing: Bool
  public private(set) var rateLimitSeconds: Int        // se descuenta con tick() cada segundo
  public var blocked: Bool; public var isSignedIn: Bool
  public init(host: AccountHost)
  public func tick(); public func start() async
  public func signInWithOxy() async; public func switchTo(_ accountId: String) async; public func signOut() async
}
```

`OxyHostAccount(host: OxyNativeHost)` (`packages/services/bloom-android`) es el `AccountHost` de Android.

### Manifiesto (hecho en `Package.bloom`)

`permissions:` `so.oxy.permission.IDENTITY` y `so.oxy.permission.DEVICE_SESSION`; `queries:` seis `<provider>`:
`so.oxy.commons.identity`, `so.oxy.commons.dev.identity`, `so.oxy.commons.devicesession`, `so.oxy.commons.dev.devicesession`,
`so.oxy.accounts.devicesession`, `so.oxy.accounts.dev.devicesession` (los valores de `withOxySharedPermissions` y de `HOST_AUTHORITIES`
de `OxyDeviceSessionModule.kt`). Comprobado en el APK con `aapt2 dump xmltree`. **Falta a propósito `declaredPermissions:`**: cada app de Oxy las
declara, pero una declaración bajo otra clave no se instala junto a Commons (`INSTALL_FAILED_DUPLICATE_PERMISSION`) y es exactamente el
incidente que cuenta `docs/android-signing-and-app-scaffolding.md` de oxy; el id de pruebas no lleva la clave del ecosistema. Con
`declaredPermissions` en un paquete de prueba, `bloom build android --target native --generate` escribe los dos `<permission …
android:protectionLevel="signature" />` y `--store` sin `BLOOM_ANDROID_CERT_SHA256` se rechaza antes de Gradle con
«this app declares permissions … a store release must name the certificate it is signed with».

### Por qué el Pixel rechazará al llamante (esperado) y cómo firmar para probar

Dos comprobaciones distintas en el provider (`OxyCallerPolicy.kt`, `services/android`; la de Commons es idéntica):

1. **El paquete tiene que estar en `OXY_PACKAGES`**: `ai.gemies.app` ya está. La app nativa usa ese id (decisión del dueño: la identidad no
   cambia, ni `.nativedev` ni otros ids de prueba), así que no hace falta tocar ninguna lista ni ningún contrato.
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
| `react-native-audio-api`, `expo-audio`, LiveKit | voz, llamadas | `AudioStream` de la std (la llamada), `AudioRecorder` (el dictado); sin LiveKit (el original lo retiró) | hueco 15 cerrado para la llamada; falta un reproductor para los sonidos y el tono |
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
27, 28, 29: **cerrados** con Bloom `be8491abb` y el paquete `OxyHost` de oxy (G3 `27779661c`, `Concurrency` `be8491abb`); ver «Sesión de Oxy».
30. **El backend Kotlin no dibuja una propiedad `View?` guardada** (`let top: View? = none` y `top` dentro de un `VStack`): `kotlin-compose: this expression as a view is not supported
    by this backend yet` (`GeneralSettings.bloom`, al intentar que Ajustes recibiera la sección «Cuenta» como hueco, que es lo que la especificación dice que se puede, `docs/bloom-lang-spec.mdx`
    §7.1). Rodeo sin truco: `GeneralSettingsSections` y dos páginas que las envuelven.
31. **`X.native.bloom` no sustituye a `X.bloom` en la compilación nativa**: con `SessionBackend.bloom` y `SessionBackend.native.bloom` en un módulo, Gradle falla con
    `e: …/session/SessionBackend.kt:24:7 Redeclaration:` y `…/SessionBackend.native.kt:14:7 Redeclaration:` (ambos declaran `final class SessionBackend`). El README de `OxyHost` y
    `bloom-toolchain.mdx` («platform alternatives») dicen que lo sustituye. Se resuelve con `nativeExclude: ["SessionBackend.bloom"]` en el módulo, como `Settings` con `PreferenceStorage`.
32. **`bloom test` necesita un `node_modules` por encima** (hueco 5, ahora también en las pruebas): en una copia aislada falla con
    `Cannot find module '@oxy.so/bloom-language/text'` y 0 pruebas; dentro de este árbol pasa porque el del monorepo está por encima.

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
25. ~~La versión de la app no se lee desde `.bloom`~~: **cerrado** con `Bundle.main.version` (hito 5).

33. **`bloom test` no carga un módulo que importa una dependencia por ruta**: `Cannot find module '../../../sdk/bloom/components/chat-timeline/DateBreaks.bloom' from '…/.bloom/test/<pid>/Sources/ChatKit/ChatModel.bloom.ts'`
    (el carril TypeScript escribe la ruta del import mal; el Android, la web de `bloom build android` y `bloom check` sí lo resuelven). Repro: un módulo que haga `import ChatTimeline` (SDK por `.package("X", path:)`)
    y un `.tests` que dependa de él.
34. ~~**El backend Kotlin no dibuja**~~ (`MessageBubble`, `TypingBubble`, `Markdown`, `Skeleton`, `Badge`, `Chip`, `EmptyState` ya sí; faltan `InlineMarkdown` y `AgentAvatar`). Texto original: **El backend Kotlin no dibuja**: `MessageBubble`, `TypingBubble`, `InlineMarkdown`, `Markdown`, `Skeleton`, `Badge`, `Chip`, `EmptyState`, `ChatEmptyState`, `AgentAvatar` (`kotlin-compose: the \`MessageBubble\` node is not supported by this backend yet`, uno por nodo;
    repro: `MessageBubble("hi")` y `bloom-native emit --target kotlin-compose`). Sí dibuja `Composer(...).layout("chat")`, `VirtualList` (con `headerContent`, `footerContent`, `emptyState`, `onEndReached`, `scrollPosition`) y `Avatar`.
35. ~~**Sin streaming HTTP**~~ (cerrado en Bloom `2d4a2adc9`; usado en el hito 5). Texto original: **Sin streaming HTTP**: `HTTPClient` devuelve cuando el cuerpo está completo (`HttpExterns.kt`: `stream.use { it.readBytes() }` antes de volver; `HTTPReply` solo tiene `text`). La respuesta de un turno de chat
    (`POST /v1/chat/completions`, `stream: true`) es SSE, así que no hay nada que leer «según llega»: el lector (`SSEParser`) está hecho y probado, la conexión no. Pedir la respuesta con `stream: false` sería un rodeo (no lo hago).
    Repro mínima: cualquier endpoint SSE con `HTTPClient.get`: la llamada no vuelve hasta que el servidor cierra.
36. **Kotlin: un `let` opcional asignado en el `init` no compila**: `final class S { public let id: String?; public init(id: String?) { self.id = id } }` emite `val id: String? = null` y `init { this.id = id }` →
    `e: …/ChatStore.kt:40:10 'val' cannot be reassigned`. Rodeo sin truco: quitar el campo (no se usaba).
37. **Un `VirtualList` dentro de un `VStack` de pantalla cuelga la app**: `IllegalStateException: Vertically scrollable component was measured with an infinity maximum height constraints` (la pantalla ya es un desplazador).
    El `VirtualList` tiene que ser la vista raíz de la pantalla, con lo de encima en `.headerContent`. Repro: `VStack { Text("t"); VirtualList(rows, { r in Text(r.item) }) }` como cuerpo de una pantalla de `NavigationStack`.
38. **`bloom-native emit` carga todos los módulos de una dependencia por ruta; `bloom build android` solo los que se importan**: con el SDK de esta rama, el primero falla por `AliaSheetHeader` (`Header` ya no existe);
    el segundo compila. Solo molesta si se usa `emit` suelto.

**Fuera del primer hito (necesarios después)**

12. Bloom Updates (OTA nativo): la app RN usa Oxy Updates; la nativa no tiene OTA hasta que el VM de IR (ADR 0004 D4) exista.
13. Push (FCM): sin módulo nativo en Bloom.
14. WebView: sin nodo.
15. Voz y llamadas: ~~sin LiveKit ni captura de audio~~. Cerrado para la llamada por `AudioStream` (Bloom #2165) y `CallUI` (#2155); quedan un reproductor de audio (tono, sonidos, lectura en voz alta) y los huecos de `platform-audio-stream-events`, `platform-call-ui`, `platform-call-dock-tabs` y `platform-ambient-wave` de la matriz.
16. WebSocket y SSE: `HTTP` de la std no tiene streaming ni socket.
17. Permisos en tiempo de ejecución (cámara, micrófono, contactos, calendario).

## 2026-12-16: sin vista previa y con el API de cada build

- **La vista previa con sesión se fue.** El módulo `PreviewSession` (persona de ejemplo, datos inventados y respuestas
  enlatadas), el interruptor de Ajustes → General, la etiqueta «Preview», `ChatAccount.offline`/`answerOffline` del SDK,
  `check-preview-absent.sh` y su paso en `native-purity.yml`. Cada pantalla lee solo la cuenta real o dice que no hay sesión.
  Los ítems de la matriz con `verified: preview` se vieron con datos de ejemplo, no con una cuenta: siguen sin probar con datos reales.
- **El API sale de la build** (`bloom.json` `config`, ADR 0012 de Bloom, pin `f83a34b`): `BuildConfig.gemiesApi` es
  `http://localhost:4150` en debug (`bun run dev:api`) y `https://api.gemies.ai` en release. La app lo pasa a cada cliente:
  `gemiesAPIBase`/`publicGemiesAPI()` (Session), `gemiesClient(_:)` y `TurnAccess(baseURL:)`, que el SDK usa para el turno, el
  dictado y la conversación compartida. El SDK ya no tiene `GemiesAPI()` sin URL; una app que lo incrusta sin nombrar API
  (Alia en Mention, `TurnAccess` de tres argumentos) sigue en producción. Comprobado: la web `--release` no lleva `localhost:4150`.
- **Sin probar todavía**: entrar con una cuenta real (web y Android) y todo lo que se ve con sesión.

## 2026-12-16: tiempo real (una conexión por cuenta)

- **La conexión** es del SDK (`packages/sdk/bloom/lib/realtime`, `import Realtime`), portada de `realtime/connection.ts` y
  `contract.ts` del original sobre `SocketIOClient` de la std de Bloom (el mismo que usa Mention), sin otro cliente:
  `GemiesRealtime.shared(gemiesAPIBase)` (`Session.shared.realtime`), solo WebSocket, `{ token }` en cada handshake con el
  portador que `Session.authorization()` lee en ese momento, reconexión de 1 a 30 s (`WebSocketBackoff.realtime`), pausa en
  segundo plano. El cursor de la cuenta (`RealtimeLog`: `rt:sync` al conectar, huecos, `reset`, `noteSnapshot`) es puro y lo
  prueban `Realtime.test.bloom` (el `connection.test.ts` del original) y un servidor simulado.
- **Lo que mueve**: el SDK aplica `conversation`, `conversation.deleted` y `collections` a la lista del cajón
  (`ChatRealtime.bloom`, el `store.ts` del original); la app (`lib/app-realtime`, `use-app-realtime.ts`) la fila de cada gemie,
  sus no leídos, la presencia, el saldo, la bandeja de Activity y su punto, las cuentas conectadas, y relee al volver de una
  desconexión y tras `reset`. La raíz la sostiene con `.task(id:)` sobre la cuenta.
- **Fuera, a propósito**: la fusión de mensajes del hilo abierto y las reacciones (cada hilo es el `ChatStore` de su pantalla y
  el turno añade la respuesta sin fusionar por id: `chat.realtime-socket`), la actividad «escribiendo…»
  (`platform.realtime-activity`) y el runtime local (el nativo no tiene esa lista). Tras un handshake rechazado reintenta
  `SocketIOClient` (4 s doblando hasta 30 s) en vez de 5 s hasta 60 s.
- **Sin probar todavía**: eventos en vivo con una cuenta real. Una sonda sin token a `wss://api.gemies.ai/socket.io/` responde
  el `open` de Engine.IO y rechaza el namespace con `44{"message":"Authentication required"}`, que `SocketIOClient` reintenta.

## 2026-12-17: la llamada de voz (AudioStream y CallUI de Bloom)

- **El audio** es el `AudioStream` de la std (Bloom #2165, ADR 0017 de Bloom: una sesión de audio), en lugar de los worklets y
  `react-native-audio-api` del original: `VoiceDevice` (`packages/sdk/bloom/lib/voice`) lo pone bajo la costura `VoiceAudio` de
  `VoiceCall`, PCM16 24 kHz en los dos sentidos, sin convertir nada. El protocolo, la máquina de estados y la puerta ya estaban en
  el SDK; `VoiceCall` dice ahora cada estado (`onState`) a quien la sigue fuera de una vista.
- **La llamada** es una para toda la app: `GemieCalls` (`packages/sdk/bloom/components/gemie-call`, `import GemieCall`), el
  `useVoiceLauncher` y el `VoiceSession` del original: puerta (sesión, `voice-mode`, créditos; `VoiceGate.bloom`), la
  conversación donde vive (la del hilo del gemie por `openThread`; para Alia una nueva si no hay), los avisos al toast, el reloj
  y el `CallDock` de BloomUI. La app la configura en la raíz (`gemiesCallHost`) y termina la llamada al cambiar de cuenta. El
  `VoiceLauncher` por pantalla que se había portado antes se borró: la llamada es una.
- **Una sola conducta para Alia y cada gemie** (decisión del dueño): `CallScreen` de BloomUI (#2155) presentado sobre toda la app
  mientras la llamada está delante (`GemieCallPresentation`: `.sheet` con `BottomSheet(…).sizing(.fullScreen)`, sin ruta), y al
  minimizarla (su control, arrastrar abajo, atrás) sigue y `CallDockPill` la devuelve o cuelga. Lo que dice entra en el hilo de su
  conversación (`callThread`) y la copia guardada lo sustituye. No hay barra de voz en el compositor de Alia.
- **La cara y el color** (Bloom #2219): `CallScreen` recibe la cara del que llama (`GemieMark`; la de Alia, su fila o su preset en
  orquídea) y su color de cuenta (`callColor`, las muestras del creador), silenciar espera a que conteste y el sonido de la llamada
  tiene su control donde no se elige altavoz; aparece cuando `AudioStream` pueda silenciarlo (`setOutputMuted`, Bloom #2231). La
  hoja sigue a `CallDock.screenShows()`, sin estado propio.
- **La píldora**: Bloom solo la coloca en `BottomBar(…).accessory`, y Gemies usa la barra de `NavigationStack(tabs:)`, que no tiene
  accesorio: va sobre el compositor de los chats del SDK (hueco `platform-call-dock-tabs`).
- **Sin probar**: ninguna llamada real. Hace falta una sesión con un plan con `voice-mode` y un micrófono (el Pixel o el Chrome
  de la web); comprobado solo `bloom check`, `bloom test` y el Kotlin de Android contra los pins. iOS en pausa (`AudioStream`
  responde `.unavailable`).

## 2026-12-17: los nodos de BloomUI que le faltaban al chat

Con el pin de Bloom de `bloom-pin/bloom` (Bloom `338736bd`), el chat usa lo que Bloom acaba de fusionar, portado del código original:

- **Ejecución de un agente** (`AgentTaskCard`): el plan con `AgentProgress` y la acción en curso con `AgentThinking` (Bloom #2164); una
  ejecución fallida se avisa con un toast. Mientras Alia piensa sin palabras, `AgentThinking` en lugar del texto «Thinking».
- **Trabajo de una respuesta** (`work-log.ts`): `TaskList` y `WebSearch` de BloomUI (Bloom #2162), con `WorkLog` en ChatKit (puro, con
  pruebas); mientras el turno trabaja, `AgentProgress` y el rastro con «Trabajando».
- **Mercado y FairCoin**: `LineChartCard` con un periodo por serie guardada (Bloom #2162).
- **Toasts del hilo**: `GemieChat` declara `.toastHost()` (Bloom #2177); el voto agradece o avisa con un toast sobre el compositor. Los
  `toast` de las páginas de ajustes no necesitan anfitrión (no están en una hoja): los dibuja la raíz, como antes.
- **Cuentas conectadas**: la marca de WhatsApp y Telegram en su color (`Icon(.whatsapp.brand)`, Bloom #2168 y #2193).
- `catch let e as T` (Bloom #2167) y los métodos sobrecargados de Kotlin (Bloom #2153): no había rodeos ni comentarios que los citaran.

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
