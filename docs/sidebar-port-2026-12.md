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

`packages/sdk/bloom/Sources/GemieSidebar/` (módulo nuevo; compila al DOM; 6 pruebas en `Tests/GemieSidebarTests`, ADR 0018: los componentes viven en el SDK):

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
