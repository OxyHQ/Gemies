# El sidebar de Codex, auditado y portado a `.bloom` (2026-12-05)

Rama `claude/sidebar-port` (sale de `claude/gemies-native`). Fuente viva: `.worktrees/ask-alia-integration`
(`packages/app/src/shell/*`, `packages/app/src/features/agents/*`, tests) y `Bloom` (`src/avatar/AvatarSelection*`, `src/conversation-sidebar`,
`src/sidebar`). Oráculo: la app RN `ai.gemies.app.dev.aliapreview` con `gemies://__fixtures/sidebar?chat=alia` (fixture de Codex con Pepe, Mira,
Luna, Sol, Noa, Kai y el grupo «Producto y diseño»), cajón abierto, en el emulador propio 5592 (420 dpi). Capturas:
`/Users/nate/Developer/OxyHQ/.android-build/gemies-bloom/claude-check/native/shots/sidebar/` (`s-o-*` oráculo, `s-n*-*` nativo, `gemies-*.png` Codex).

## 1. Inventario de lo que Codex hizo del sidebar

Todo sale de `sidebar.tsx` (1484 líneas), `pinned-gemies.tsx`, `sidebar-selection-actions.ts`, `sidebar-group-avatar.tsx`, `agent-row-avatar.tsx`,
`sidebar-create-options.tsx`, `sidebar-menus.tsx`, `sidebar-gemie-menu.tsx`, `SidebarChatIndex.bloom`, `ConversationDestination.bloom`, `GemiePins.bloom` y de
`ConversationSidebar` de Bloom.

| Comportamiento | Cómo es (fuente) |
| --- | --- |
| **Modo selección: entrada** | **Pulsación larga** en una fila o un tile (`onLongPress: () => onCheckedChange(true)`); en la web además el ítem «Seleccionar» del menú contextual de la fila (`sidebar.selectItem`, `sidebar.selectChat` en los chats compactos). No hay botón propio. |
| **El avatar es el seleccionador** | Una fila de gemie que está elegida cambia su retrato por **`AgentAvatarSelection`** (la silueta del personaje rellena de `primary` con una marca ✓ en `primaryForeground`); un grupo, Alia o un contacto, por **`AvatarSelection` circular** (círculo `primary` + ✓, 60 % del lado). Los retratos **no elegidos se quedan como son**, también mientras otros lo están (`checked ? AvatarSelection : AgentAvatar`). Los chats de solo título muestran un `Checkbox`. Es el mismo estado para el tile fijado y su fila: elegir Mira en un sitio la elige en los dos. |
| Con la selección abierta | un toque alterna (`pressed`/`onPressedChange`), no abre; la fila elegida se lava (`subtle`/`accent`); **la barra contextual** (`contextualTopToolbar`) sustituye al título: ✕ a la izquierda, el nombre de la fila (una) o «N seleccionados» (varias), y a la derecha un menú ⋯ y el ✕ de cerrar el cajón. Buscar vacía la selección (`onQueryChange → clearSelection`). Una fila que desaparece (cambio optimista) deja de estar elegida. |
| Acciones sobre la selección | Una fila: su menú de fila (`GemieRowMenu`: su página, editar, ordenador, compartir, mover a un espacio, pausar, borrar; `ConversationMenu`: renombrar, fijar, favorito, mover a proyecto o carpeta, borrar). **Varias**: «Fijar/Dejar de fijar» (solo si todas son gemies fijables y hay más de una: `batch.canPin`), «Borrar N» con confirmación y los efectos de cada tipo (`confirm` con `deleteEffect.<kind>`; los que no se pueden borrar se cuentan aparte) y «Quitar la selección». Se aplican de una en una (las colecciones reemplazan la misma foto de la cuenta). No hay «crear grupo», «silenciar» ni «mover» en lote. |
| **Gemies fijados** | Sección «Gemies fijados» (`sidebar.pinnedGemies`): **rejilla de 3 columnas** (celdas de 33,3 %, 2 de padding), tile de **76 de alto**, radio 12, retrato de **48**, nombre en `caption-1-medium` (12/16) centrado a una línea; el del chat abierto se lava con el acento (`appearance subtle`, `tone accent`); hasta **6** (`gemiePinLimit` en `GemiePins.bloom`: una rejilla llena rechaza el séptimo, quitar conserva el orden). No hay arrastre para reordenar los fijados (se ordenan por el orden en que se fijan); el arrastre de `SidebarTreeDrag` es de carpetas y proyectos. Se oculta mientras se busca. Pulsar da una reacción al retrato (`reactAgentRow`). |
| «Tus Gemies» | Sección con el grupo primero (retrato de **grupo**: `AvatarGroup(layout: "conversation", motion: "always")` con los tres primeros miembros), Alia (`AliaLightMark`) y los gemies; cada fila: retrato de **36**, nombre, descripción («Ready to help»), que **cambia a la actividad en vivo** («Pepe is typing…») y la insignia de **no leído** (`UnreadBadge`: `Badge` con el número, «99+»). Los fijados siguen estando en la lista. Los espacios son carpetas plegables de gemies. |
| «Chats» | filas de solo título con **glifo de chincheta si están fijados**, **hora relativa** en un chip («2h»), indicador de que **responde** (`StreamingIndicator`) y no leídos; agrupados en favoritos/fijados/historial, proyectos y carpetas (`SidebarChatIndex.bloom`, `sidebarSections`). Los grupos van con los gemies y no entre los chats (`indexSidebarConversations`). |
| Estado activo | la fila del chat abierto tiene la píldora lavada (`aria-current="page"` en el tile); en un grupo, la del grupo. |
| **Búsqueda** | el botón-píldora de lupa (el primero de los tres) abre el campo; filtra en vivo por nombre; vacía la selección; oculta los fijados. |
| **Menú «+»** | botón lima (`solid`, `vivid`): **New chat · Talk to Alia** (`AliaLightMark`), **Create a Gemie · Customize a new teammate** (`AgentAvatar` violeta), **Group chat · Bring your Gemies into one chat** (grupo), **Build your team · A folder where your Gemies work together** (carpeta). Cada opción lleva su retrato de 32, título y descripción (`sidebarCreateOptions`); en Android, `Lens` nativo (`#1657`). |
| Cabecera | logo de 28, «Gemies» y ✕ (cerrar) en móvil; en escritorio acoplado, logo de 26 y colapsar. Los tres botones debajo: **buscar, el catálogo (tienda), «+»**, del mismo alto. |
| Pie | `SidebarBottomToolbarControls` (`app/bloom`): **New** (lima) a la izquierda y la cápsula con **buscar y la cuenta** a la derecha; en la web, fila «Sign In» sin sesión y «Get the app» sobre Support. |
| Cajón «reveal» y gesto | `AiChatShell` de Bloom (`drawer: reveal`): la página es una tarjeta que se desliza sobre el menú; se abre desde el botón de menú o con un arrastre desde el borde (más allá de la zona de Atrás); Atrás cierra el cajón. |
| Acoplado en escritorio | desde 768 px el shell **acopla** el sidebar y la tarjeta de contenido va redondeada (`ed97c49a6`, `ba75e64fd` de Bloom); solo en ancho compacto hay barra inferior (`2c1dd6075`). |
| Teclado y accesibilidad | fila = botón con su nombre; el tile lleva `aria-current`; la marca del avatar está oculta a lectores (`aria-hidden`) y es el `Checkbox` padre el que habla; `onHoverIntent` precarga solo la fila sobre la que descansa el puntero (`#1020`); atajos y paleta de comandos (`keyboard-shortcuts-dialog`, `command-palette`). |

Vídeos y capturas de Codex vistos: `gemies-sidebar-movil.png`, `gemies-sidebar-menu-tintado.png`, `gemies-seleccion.png`, `gemies-menu-web-gemies.png`.

## 2. Estado actual (antes y ahora)

Leyenda: **hecho** = portado en `.bloom` y verificado en el emulador; **parcial**; **falta**; **hueco** = depende de un nodo de Bloom que no existe.

| Pieza | Origen Codex (commit) | Nativo antes | Nativo ahora | Web (DOM) |
| --- | --- | --- | --- | --- |
| Cabecera, 3 botones, «+» con su menú | `ConversationSidebar` de Bloom; `87f493f67` | hecho (`Drawer.bloom`, compuesto: `ConversationSidebar` no es nodo de Kotlin, hueco 77) | hecho + descripciones en las 4 opciones y ancho de 340 | `DrawerChrome.web.bloom` (agente app) |
| Pie New + búsqueda/cuenta | `SidebarBottomToolbar.bloom` (`#1684`) | hecho | igual | igual |
| Gemies fijados en rejilla | `pinned-gemies.tsx`, `9101655c9` | lista vertical rotulada «Pinned» | **hecho**: `SidebarPinnedGrid` / `SidebarPinnedTile` (3 por fila, 76, retrato 48, 12/16), «Pinned Gemies»/«Gemies fijados» | compila al DOM |
| Modo selección: entrada por pulsación larga | `sidebar.tsx:198-290` | falta | **hecho** (`SidebarState`, `onLongPress`) | `onLongPress` compila |
| Retrato elegido = marca de selección | `AvatarSelection*`, `pinned-gemies.tsx` | falta | **parcial**: círculo `primary` con ✓ (`AvatarSelectionMark`) para todos; **falta la silueta del personaje** (`AgentAvatarSelection`) → hueco 1 | igual |
| Barra contextual (✕, nombre/«N seleccionados», ⋯, ✕) | `contextualTopToolbar` | falta | **hecho** (`DrawerSelectionBar`) | igual |
| Fijar/dejar de fijar en lote, límite de 6, orden | `GemiePins.bloom`, `useSidebarSelectionBatch` | falta | **hecho** (`selectionPlan`, `updatedGemiePins`, 6 pruebas; se guarda en el dispositivo: la web lo guarda en la cuenta) | igual |
| Borrar en lote con confirmación | `sidebar-selection-actions.ts` | falta | **falta** (sin `confirm` de Bloom en Kotlin ni endpoint de borrar gemies) | falta |
| Menú de fila (página, editar, compartir, mover, pausar, borrar) | `sidebar-gemie-menu.tsx` | falta | **falta** | falta |
| Fila con retrato 36, nombre, descripción | `ConversationSidebar` | `DrawerGemie` | **hecho**: `SidebarRow` | compila |
| Grupo con retratos apilados | `SidebarGroupAvatar` (`AvatarGroup` conversation) | icono de grupo en «Chats» | **parcial**: fila de grupo primero con tres retratos en racimo (`DrawerGroupMark`, a mano con `.offset`); `AvatarGroup` no es nodo de Kotlin → hueco 2 | igual |
| «Chats» con chincheta y hora | `sidebar.tsx:765-800` | filas de glifo sin hora | **hecho**: `SidebarChatRow` + chip de hora (datos de la vista previa) | compila |
| No leído (`UnreadBadge`) y «escribiendo» en la fila | `sidebar.tsx:1439-1484` | falta | **falta** (la API nativa no entrega `unreadCount` ni actividad de sala) | falta |
| Estado activo | `aria-current` | hecho | hecho | hecho |
| Búsqueda en vivo | `onQueryChange` | hecho (filtra los gemies) | igual + vacía la selección no se hace aún | — |
| Espacios, proyectos, carpetas, arrastre de carpetas | `SidebarTreeDrag`, `use-sidebar-spaces` | falta | **falta** | falta |
| Reveal drawer y gesto | `AiChatShell` | hecho | hecho | docked desde 768 px (agente web) |

## 3. Comparación lado a lado (oráculo RN | nativo antes | nativo ahora)

Capturas: reposo `s-o-rest`/`s-o-drawer-dark2` | `s-n-drawer-dark` | `s-n4-drawer-dark`; selección `s-o-select2` | — | `s-n7-select` y `s-n4-selecting2`; menú «+» `gemies-sidebar-menu-tintado.png` | — | `s-n6-plus2`.
**No medido** (sin captura propia): la búsqueda abierta, el docked a 1280 de la web y el estado con «muchos gemies» (el demo tiene seis). No se marca nada como «igual» sin medir.

| Región | Oráculo RN | Antes | Ahora |
| --- | --- | --- | --- |
| Rótulo de la sección fijada | «Pinned Gemies» (13/18 medio `muted`) | «Pinned» | «Pinned Gemies» / «Gemies fijados» |
| Fijados | rejilla de 3: Pepe, Mira, Luna; Sol en la segunda fila, retrato 48 | 4 filas de lista de 36 | **rejilla de 3 igual** (Pepe, Mira, Luna / Sol); tile de 76 |
| Tile elegido | tile lavado en verde oscuro, retrato = silueta del corazón en verde con ✓ | — | tile lavado igual, retrato = **círculo** verde con ✓ (diferencia 1) |
| Retratos no elegidos con selección abierta | normales | — | normales (corregido tras mirar el oráculo) |
| Barra de selección | ✕ · «2 selected» · ⋯ · ✕(cierra el cajón); los tres botones siguen debajo | — | ✕ · «2 selected» · ⋯ · ✕, los tres botones debajo |
| Menú de la barra | Fijar/Dejar de fijar, Borrar N, Quitar selección | — | **Dejar de fijar Gemies** (o Fijar) y Quitar la selección; sin Borrar |
| Filas | retrato 36 + nombre regular 15 + «Ready to help»; los fijados también aparecen aquí; el grupo primero | `DrawerGemie` en negrita, grupo bajo «Chats», los fijados salían de la lista | `SidebarRow`: grupo primero con racimo, Alia, todos los gemies (también los fijados), nombre `body` medio |
| Retrato del grupo | tres retratos apilados (`AvatarGroup`) | icono | racimo de tres de 20 (aproximado) |
| Chats | glifo de chincheta, título, **chip de hora**; checkbox al seleccionar | glifo de grupo, sin hora | chincheta en el fijado, título, chip de hora, checkbox al seleccionar |
| Menú «+» | 4 opciones con **retrato de 32** y descripción | 4 opciones con icono, sin descripción | 4 opciones con icono y **descripción** (el retrato de 32 no: `Item` solo lleva un glifo → hueco 3) |
| Fila elegida | píldora lavada | — | píldora lavada |

Diferencias que quedan (numeradas):
1. La marca de selección es un círculo; Codex rellena la **silueta** del personaje (corazón de Mira, nube de Pepe…) con su ✓ (`AgentAvatarSelection`).
2. El retrato del grupo es un racimo hecho a mano de tres `AgentAvatar` con `.offset`; Codex usa `AvatarGroup(layout: "conversation")` con movimiento.
3. Las opciones del «+» no llevan el retrato de 32 de Codex.
4. Sin «Borrar» en lote ni menús de fila; sin renombrar/mover/pausar.
5. Sin insignia de no leído ni «escribiendo» en la descripción de la fila.
6. Sin espacios, proyectos ni carpetas.
7. Los gemies y el grupo de la lista y los chats de «Chats» son datos de la vista previa (`PreviewSession`); una cuenta real muestra los gemies de la cuenta y no tiene lista de chats (el nativo aún no lee `conversations` para el cajón).
8. Los fijados se guardan en el dispositivo; la web los guarda en la cuenta.
9. Los avatares de Codex «viven» (`interactive`, reaccionan al pulsar); el nodo de Kotlin dibuja la pose en reposo.
10. Las filas no tienen el espacio de 2 px entre fila y fila medido contra RN; las alturas (36 de retrato, 4 de relleno) son las de Codex pero no se han medido píxel a píxel (el avatar de RN tardó en cargar en la captura).

## 4. Qué se portó

`packages/sdk/bloom/components/gemie-sidebar/` (módulo nuevo; compila al DOM; 6 pruebas en `Tests/GemieSidebarTests`, ADR 0018: los componentes viven en el SDK):

- `SidebarModel.bloom` (puro): `restoredGemiePins`, `updatedGemiePins` (= `GemiePins.bloom` de la app), `toggledKey`, `selectionTitle`, `selectionPlan` (la parte pura de `useSidebarSelectionBatch`: `canPin`/`pin`), `stillChosen`, `sidebarMatches`.
- `SidebarViews.bloom`: `AvatarSelectionMark`, `SidebarSectionTitle`, `SidebarPinnedTile`, `SidebarPinnedGrid`, `SidebarRow`, `SidebarChatRow`, `SidebarTimeChip`.

`packages/native`: `Sources/Gemies/Drawer.bloom` (rejilla de fijados, filas, grupo, chats, barra de selección, «+» con descripciones), `Sources/Gemies/SidebarState.bloom` (selección y fijados, guardados con `KeyValueStore`), `ShellText` (cadenas en/es), `PreviewSidebar.bloom` (datos del demo: último mensaje del grupo y chats con hora).
`bloom check` y `bloom test` en verde (110 en `packages/native`, 10 en `packages/sdk/bloom`); `bloom build web --renderer dom --view Gemies/DrawerPanel` compila sin errores; build de Android con el toolchain `5dd3f153a` y verificado en el emulador 5592 (pulsación larga elige, un toque alterna, ✕ y «Quitar» vacían, «Dejar de fijar» mueve Mira y Luna a «Tus Gemies» y persiste).

## 5. Lo que falta en Bloom (repro mínima)

1. **`AgentAvatarSelection` (silueta del personaje)** no existe en Kotlin ni en el DOM; el nodo `AgentAvatar` de Kotlin solo dibuja las capas de la pose (`AgentAvatar({ preset: "purple_heart" })`) y no ofrece un relleno de silueta: pedir `AgentAvatar(...).selection(.checked)` o `AgentAvatarSelection(preset, checked)`.
2. **`AvatarGroup(layout: "conversation")` y `AvatarGroup` con `AgentAvatar` como elementos**: `AvatarGroup` es nodo de Kotlin pero sus elementos son `Avatar` de imagen/nombre, no personajes (`AvatarGroup(...)` con presets).
3. **`Item(...)` con un retrato propio** (`.leading { View }` en `Menu`/`Item`): solo hay `.icon(glyph)`; las opciones del «+» de Codex llevan `AliaLightMark`, `AgentAvatar` y un grupo.
4. **`ConversationSidebar` no es nodo de Kotlin** (hueco 77): cabecera, tres botones, árbol con secciones, selección y barra contextual se componen a mano en el cajón. Repro: `ConversationSidebar(tree: [...])` → «not supported by this backend yet».
5. **Una `Menu` lee sus ítems una vez**: `Menu(trigger) { if canPin { Item("Pin") } Item("Clear") }` no actualiza `canPin` cuando cambia; se evita con `.id("…-\(canPin)")` en el `Menu`. Debería recomponer su contenido.
6. **Una `flex` en la raíz de una estructura no llega a la `HStack`** que la contiene en Kotlin: `HStack { Cell().flex("1") }` reparte, pero `Cell` con `.flex("1")` dentro de su propio `body` hace que la primera ocupe todo el ancho. Hay que aplicar el `.flex` en el sitio de la llamada.
7. **`Checkbox`**: el nodo es un cuadrado; Codex usa `checkboxCircleFill` de 22 en el hilo y el `Checkbox` de Bloom cuadrado en el sidebar (igual aquí).
8. **`.when("hovered")`, `.onHover`, `.hoverGroup()` y la condición de dispositivo de entrada** (ver `docs/conversation-port-2026-12.md`, huecos 12-14): sin ellos no hay filas con acciones al pasar el ratón ni la fila que reacciona al puntero.
9. **`confirm(...)` / diálogo de confirmación en Kotlin** para «Borrar N» (los efectos de cada tipo) y un endpoint nativo para borrar gemies.

## 6. Qué queda distinto

La lista numerada de la sección 3. Lo más visible: la silueta del personaje al elegir, el racimo del grupo, los retratos de las opciones del «+», y todo lo que depende de datos que el nativo aún no tiene (lista real de chats, no leídos, actividad, espacios, proyectos).

## 7. El avatar que se vuelve casilla (comportamiento exacto de Codex) y la segunda auditoría

Fuente: `Bloom/src/list/ListItemBase.tsx` y `list-style.ts` (`LIST_CSS`), que es lo que dibuja cada fila del `ConversationSidebar` de Gemies; los tests
`SidebarTreeListSelection*`, `ListCompactSelection.web`, `ListLongPressRelease.web` y el uso en `app/src/shell/sidebar.tsx`.

| Estado | Qué pasa |
| --- | --- |
| Reposo | la fila dibuja el retrato de **36** apilado con un `Checkbox` en la misma caja (`bloomListIdentity`); el checkbox está a `opacity 0`, el retrato (`aria-hidden`, sin eventos) a 1. |
| **Hover con puntero** (`@media (any-hover:hover)`) | **al pasar el ratón por el propio retrato** (no por toda la fila): `[identity]:hover [selection]{opacity:1}` y `[identity]:hover [portrait]{opacity:0}`. Sin transición: es un cambio inmediato. El «checkbox» es el `renderSelectionIndicator` de la fila: la **silueta del personaje rellena de `textSecondary`** (`AvatarSelection`/`AgentAvatarSelection` con `checked: false`), un círculo en grupos, Alia y contactos. |
| Foco de teclado | `[identity]:has(:focus-visible)` hace lo mismo que el hover (la casilla es un `Checkbox` enfocable con la etiqueta del nombre); la fila entera se lava (`:has(:focus-visible)`, anillo de 2 px en el enlace). |
| Seleccionado | la casilla se queda a `opacity 1` con la silueta en `primary` y un ✓ (`primaryForeground`, 60 % del lado); el retrato desaparece. La fila se lava (`data-active`). |
| Modo selección (hay alguna fila elegida) | **no todas las filas muestran casilla**: `showCheckbox = checked \|\| !leading \|\| (compactCheckbox && selecting)`. Las filas **con retrato** siguen mostrando su retrato y solo lo cambian al pasar el ratón o al estar elegidas; las de **solo título** («Chats», compactas) muestran su `Checkbox` (36) siempre mientras se selecciona. |
| Clic en la casilla | alterna esa fila **sin abrir el chat** (el `Checkbox` es un hermano del enlace, que está debajo a pantalla completa). Clic en cualquier otro punto de la fila **con selección activa** alterna en lugar de navegar (`onPress: if (selecting && onCheckedChange) onCheckedChange(!checked)`); sin selección, abre. |
| Táctil (`useTouchInput`) | **pulsación larga** elige la fila (`onLongPress`, solo si no hay selección ya); no hay hover; las acciones de la fila y la casilla del hover no se dibujan (`@media (hover:none), (max-width:600px)`: acciones fuera, hora dentro). |
| Hover de la fila | fondo `selectedFill` (mezcla del texto al 6 % claro / 9 % oscuro sobre la superficie); **las acciones (⋯ de `GemieRowMenu`/`ConversationMenu`) sustituyen a la hora** (`[meta]` se oculta si la fila tiene acciones); en teclado ocurre al enfocar. |
| Shift/Ctrl-clic y «seleccionar todo» | **no existen** en el sidebar de Gemies: `ListSelectionBar` de Bloom tiene `onSelectAll`, pero `sidebar.tsx` usa `contextualTopToolbar` (✕, título, ⋯) sin él; no hay selección por rango ni Cmd/Ctrl-clic. |
| Tile fijado | **no** cambia al pasar el ratón (`PinnedGemies` es un `Button` con `pressed`): solo se vuelve la marca elegida (`checked ? AgentAvatarSelection : AgentAvatar`). Lo que sí tiene es la pulsación larga y el estado `pressed` al seleccionar. |

### Qué está hecho

- **`claude/sidebar-port`**: `SidebarIdentity` (la caja de identidad: retrato o marca elegida) con `onToggle`, `SidebarRow` con `actions` (las acciones sustituyen a la hora con el puntero), `activity` («Pepe is typing…» en lugar de la descripción) y `unread` (insignia, 99+), `SidebarRowsSkeleton`, y en el cajón nativo: opciones de fila (⋯: fijar/dejar de fijar, elegir), búsqueda que vacía la selección, «No results», sin título de sección vacía, esqueleto mientras cargan los gemies. DOM verde con el toolchain `5dd3f153a`.
- **`claude/sidebar-port-hover`** (sale de la anterior, +1 commit): `SidebarHover.web.bloom`: el retrato pasa a la marca gris sin elegir mientras el puntero está **sobre él** (`SidebarIdentity` web con `.onHover`), una pulsación lo elige sin abrir la fila, y la fila se lava y muestra sus acciones al hover. **Necesita el DOM con `.onHover`** (Bloom `claude/web-app3`, commit `c611fd15f`); con el toolchain `5dd3f153a` el DOM da `B0960`. Con el de `web-app3` (`bloom-toolchain/web-app3-target/debug`) el DOM compila sin errores, y Android lo deja fuera con `nativeExclude`. **No he podido ver el hover en un navegador**: `bloom build web --view Gemies/DrawerPanel` no deja el cajón como página raíz de `index.html` (la página que sirve es la de pruebas del preset), así que la verificación es de compilación. Cuando el integrador fusione `web-app3`, basta fusionar esa rama.
- Tile fijado: sin hover (Codex tampoco lo hace); si el dueño quiere que sí, es aplicar `SidebarIdentity` al tile (una línea).
- Foco de teclado: la casilla web es `role(.checkbox)` y recibe el foco del navegador, pero **el cambio de retrato por foco** (`:has(:focus-visible)`) necesita un `onFocus`/`.when("focused")` que el DOM no dibuja (hueco 10).

### Lista completa de lo que Codex tenía y falta (por valor) y qué se hizo

| # | Pieza | Estado |
| --- | --- | --- |
| 1 | Avatar → casilla al hover; clic sin abrir | **hecho** en `claude/sidebar-port-hover` (espera a `web-app3`) |
| 2 | Silueta del personaje en la marca (`AgentAvatarSelection`) | **hueco** (`claude/avatars` aún no tiene commits propios sobre `5dd3f153a`); el módulo usa el círculo con ✓ y el enganche es `AvatarSelectionMark`: cuando exista el nodo, se cambia ahí (un sitio) |
| 3 | No leídos (`UnreadBadge`) | **hecho el dibujo** (`SidebarRow.unread`); falta el dato (`unreadCount` de la API en el cajón) |
| 4 | «Escribiendo» en la fila | **hecho el dibujo** (`SidebarRow.activity`); falta la actividad de sala (socket) en el nativo |
| 5 | Menú de fila (⋯ / clic derecho: página, editar, ordenador, compartir, mover, pausar, borrar; renombrar, favorito, mover a proyecto) | **parcial**: ⋯ con fijar/dejar de fijar y elegir. El resto necesita acciones que el nativo no tiene (editar/compartir/pausar/borrar gemies, renombrar/mover chats) y el clic derecho = `onLongPress` de Bloom (hueco 11) |
| 6 | «Borrar» en lote con confirmación y efectos por tipo | **hueco**: no hay `confirm` en Kotlin ni endpoint de borrar gemies (hueco 9 de arriba) |
| 7 | Espacios, proyectos, carpetas; arrastrar carpetas | **falta**: la API nativa no los lee; `SidebarChatIndex.bloom` ya está en Bloom y se puede importar cuando haya datos |
| 8 | Estados vacíos y esqueleto | **hecho** («No results», `SidebarRowsSkeleton` mientras carga, sin título de sección vacía) |
| 9 | Búsqueda con filtrado en vivo | ya estaba; **ahora** vacía la selección y oculta los fijados |
| 10 | Atajos de teclado (⌘K paleta, ⌘⇧N, `Alt+Shift+flechas` para mover filas) | **hueco**: `.bloom` no tiene manejador de teclado (`onKeyDown`); es de la web |
| 11 | Arrastrar para reordenar | **Codex no lo permitía para los fijados** ni para las filas de gemie (`sidebar.tsx` no pasa `onDrop`; solo carpetas y proyectos, con `Alt+Shift+flechas` y pulsación larga). Confirmado: no hay que portarlo |
| 12 | Tooltips | **hueco**: `Tooltip` no es nodo de Kotlin; en la web los títulos son `label` accesibles |
| 13 | Accesibilidad | filas = botones con su nombre, casilla `role(.checkbox)`; falta `aria-current` en el tile y el estado `expanded` (hueco: el DOM no dibuja `accessibilityState`, B0960) |
| 14 | Hover prefetch (`onHoverIntent`) | no aplica: el nativo no precarga |
| 15 | Reacción del avatar al pulsar la fila (`AgentRowAvatar`, `reactionKey`) | **hueco**: `AgentAvatar` de Kotlin no tiene `interactive`/`reactionKey` |

### Huecos de Bloom nuevos (repro mínima)

10. **Foco de teclado como estado**: `.when("focused")` / `onFocus` no se dibuja en el DOM ni en Kotlin; `HStack { Text("a") }.when("focused") { v in v.opacity("opaque") }` → B0960. Sin él el retrato no se vuelve casilla al tabular.
11. **`.accessibilityState({ checked: checked })` no se dibuja en el DOM** (B0960): una casilla propia no puede decir su estado más que por `role` y `label`.
12. **`onLongPress` como clic derecho en el DOM**: `claude/web-app3` lo trae («take a right click as the hold»), `5dd3f153a` no.
13. **`.subtitle` no se dibuja en el DOM** (B0960): se resolvió con `DrawerCreate.web.bloom`, pero el menú «+» web pierde las descripciones.
