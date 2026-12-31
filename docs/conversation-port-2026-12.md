# La conversación como la hizo Codex, en `.bloom` (2026-12-05)

> Este documento recoge el diseño del 5 de diciembre. Desde el 31 de diciembre, Gemies y Ask Alia usan los componentes de conversación y el editor de Bloom. Para integrar una aplicación, consulta [la guía vigente del SDK](../packages/sdk/bloom/README.md).

Rama `claude/conversation-port` (sale de `claude/gemies-native`). Alcance: el CONTENIDO de la conversación (hilo, filas, burbujas,
menús de mensaje, escribiendo, citas, fechas); la toolbar no se toca. La especificación viva es el código de Codex
(`.worktrees/ask-alia-integration`, `packages/sdk/src/components/thread/*`), el oráculo es la app RN `ai.gemies.app.dev.aliapreview` con
sus fixtures (`gemies://__fixtures/sidebar[?chat=group|alia]`, `__fixtures/<semilla>-<n>`) en un emulador propio (`emulator-5592`,
420 dpi, 1080x2400) y la referencia estática son las capturas de `Documents/Codex/2026-12-03/v/outputs/`.

Capturas: `/Users/nate/Developer/OxyHQ/.android-build/gemies-bloom/claude-check/native/shots/conversation/`
(`o-*` oráculo RN, `n0-*` nativo antes, `n2-…n7-*` nativo después, `-light`/`-dark`).

## Lo que Codex hizo y lo que NO existe compilado

De Codex SÍ existen como `.bloom` (y el nativo ya los usaba): `ChatTranscript`, `ChatTimeline`, `MessageBubbleGroup`, `ExchangePresentation`
(`ExchangeBubble`, la burbuja de un intercambio), `ComposerPowerControl`, `WelcomeDeck`, `GroupWelcome`, `ChatAttachments`
(`ChatPoll`, `ChatLocation`, `ChatContact`), `Questions`, `GemieCallBody`. Son piezas sueltas con ranuras (`() -> View`): quien arma el hilo
(`GemieThread`, `ThreadRow`, `ChatBubble`, `TurnMenu`...) es TSX con componentes de Bloom para React Native (`AgentReplyBubble`,
`AgentReplyIdentity`, `AiChatAssistantMessage`, `MessageContextMenu`, `ReactionDock`, `TaskList`, `WebSearch`...), y de eso no hay nada
compilado. `ExchangeBubble` es la única burbuja de Codex en `.bloom` (solo lectura, solo texto) y su estructura confirma los valores del
TSX: `.padding(.horizontal, .md)` + `.padding(.vertical, .sm)` con 1 de más dentro (= los 12 por 9 de `AgentReplyBubble`), `.corner(.xl)`
(20), `.padding(.top, continues ? "xs" : "lg")`, el retrato con `.xs` de separación y el nombre `body2` medio en `.muted`.

## 1. Inventario (pieza TSX de Codex, qué hace, equivalente nativo antes y ahora, diferencias)

Leyenda: **portado** = módulo `.bloom` nuevo en `packages/sdk/bloom/components/gemie-thread` usado por la app nativa y compilable al DOM;
**usa** = ya era un módulo de Codex; **falta** = sin equivalente.

| Pieza TSX (`sdk/src/components/thread/…`) | Qué hace | Nativo antes | Nativo ahora | Diferencias que quedan |
| --- | --- | --- | --- | --- |
| `ChatBubble.tsx` | una burbuja: columna de lectura de 16, hueco de 8, acciones al lado, 80 % de ancho, primary propio / `popover` ajeno, `plain` de Alia, cita dentro, reacciones, casilla de selección, marca de destino | `MessageBubble` de Bloom (incoming = `mutedFill`, padding 8, margen de 12, «⋯» fino arriba) y Alia con `AiChatUserMessage` translúcido | **portado**: `ThreadBubble` (+`ThreadSurface`, `ThreadTurnBody`, `ThreadUserBubble`, `ThreadReplyBubble`, `ThreadPlainBubble`) | sin hover (es web), sin deslizar para responder (`onSwipeReply`), sin `ReplyTargetMarker`, ancho máximo 304 fijo (hueco 3), reacciones pintadas pero sin origen de datos |
| `ChatBubble.tsx` → `IconButton touchTarget` / `MessageContextMenu` | el «más» táctil: 44 px con `RiMoreDots` de 16 y menú con reacciones rápidas, responder, leer en voz alta, copiar, me gusta, no me gusta, seleccionar | «⋯» de Bloom, arriba a la izquierda | **portado**: `ThreadActionsButton` (puntos medidos: 6 px y 4 px a 420 dpi) + `Menu` con Responder, Copiar, Seleccionar mensaje | faltan reacciones rápidas, leer en voz alta, me gusta/no me gusta (no hay API nativa; hueco 8) |
| `TurnMenu.tsx` | menú de pulsación larga (`ContextMenu` con las acciones del turno) | `ContextMenu` con Responder/Copiar/Seleccionar | `ContextMenu` con **Copiar y Seleccionar mensaje** (sin Responder: en Codex Responder solo va en el «más» táctil) | filas de Bloom en semibold 16 sobre cristal; RN en regular 18 e iconos en primary (hueco 9) |
| `ThreadRow.tsx` (`continuesMessageAuthor`) | quién continúa a quién | `first/last` por mensaje | **portado**: `continuesAuthor` (`ThreadRows.bloom`, 4 pruebas) y `ChatRow.continues` | `hasWork` siempre falso (el nativo no tiene herramientas aún) |
| `ThreadRow.tsx` (identidad) | nombre con retrato sobre la primera burbuja de una racha, también en Alia | círculo con inicial de 24 | **portado**: `ThreadReplyIdentity` (retrato de 20, 13/18 medio, `marginBlock` 4) con el retrato real del gemie o del miembro del grupo | el retrato sale del preset sin `color`/`accessory` (hueco 2) |
| `ThreadRow.tsx` (cita) | `replyTo` dentro de la burbuja (`ReplyQuote`) | texto suelto encima, sin burbuja | **portado**: `ThreadQuote` dentro de la burbuja (nombre medio + una línea, 5 de padding, radio 12) | el lavado es `.black` al 10 % (el `quoteFill` de Bloom se calcula por contraste); pulsar la cita no salta al mensaje |
| `ThreadRow.tsx` (`bubbleTexts`, `MessageBubbleGroup`, `GemieBubbleArrival`) | un mensaje se reparte en hasta 3 burbujas; entrada animada | `deliveredBubbleTexts` ya usado | igual + **mientras llega**, las burbujas entregadas salen una a una bajo el nombre y el segmento abierto es la línea de escribiendo | sin la animación de entrada (hueco 10) |
| `GemieThread.tsx` (`GemieWorking`, `useStreamWriting`) | «Pepe está escribiendo…» con retrato y tres puntos | `TypingBubble` | **portado**: `ThreadWorking` (retrato 20, 13/18 `muted`, puntos de 4, 10 arriba y 16 abajo) | puntos estáticos; la actividad de sala (socket) no existe en el nativo, solo el flujo local |
| `GemieThread.tsx` (`AgentThinking wave` de Alia) | «Pensando…» antes de la primera palabra | `TypingBubble` | línea «Thinking/Pensando» (`ChatTailPlain`) | sin la onda animada (hueco 10) |
| `ThreadDateStamp` (`ChatTranscript` + `message-days.ts`) | ficha de fecha: «Hoy», «Ayer», «vie, 4 dic» y, en burbujas, la hora | `ChatTranscript` con «Dec 5, 2026», sin ficha para el primer mensaje | `ChatTranscript` con `threadDayLabel` («Today 11:00 AM»), ficha también en el primer mensaje del hilo de burbujas | el hilo de Alia fecha solo el día, como `showTime=false` |
| `GemieConversationCard.tsx` (`GemieConversationLink`) | fila centrada «2 mensajes con Mira ›» con `AvatarGroup` | fila a la izquierda, chevron gris | **portado**: `ThreadExchangeLink` (centrada, 36 de alto, radio 12, 6 de hueco, chevron en primary, puntos si hablan) | `AvatarGroup layout="conversation"` no es de Kotlin: retratos de 24 uno al lado de otro; sin `GemieConversationGroup` plegable |
| `ThreadSkeleton.tsx` | marcador de un hilo que llega | tres barras desiguales propias | **portado**: `ThreadSkeleton` (burbujas a la derecha, líneas a la izquierda, mismas proporciones) | ancho de referencia 360 (no hay porcentajes) |
| `TurnStatusLine.tsx` | «Worked for 5m 32s» → panel de pensamiento | ausente | **portado** el dibujo (`TurnStatusLine`), **sin uso** | falta el dato (tiempos y herramientas del turno) |
| `MessageSelection.tsx`, `message-selection-context.ts` | selección de burbujas, copiar en orden | `ChatSelection` + casilla propia | `Checkbox` de Bloom en la ranura `selectionControl` de `ThreadBubble`, barra «N seleccionados» | la marca es el `Checkbox` de Bloom, no `checkboxCircleFill` de 22 |
| `ThreadCarousel.tsx`, `MessageRail` | tarjetas de resultado en carrusel | ausente | **falta** | |
| `ThreadFindBar.tsx`, `ThreadSearch.tsx`, `useRowJump`, `ReplyTargetMarker` | buscar en el hilo, saltar a una fila, marcar el destino | ausente | **falta** (`ThreadFind.bloom` del SDK tiene la lógica pura) | |
| `GemieChatContent.tsx` («volver al último», `ScrollToBottomButton`, `backToLatest`) | botón redondo de 44 sobre el compositor cuando no se está al final | ausente | **falta**: el `VirtualList` de Kotlin no dice si está al final (hueco 7) | |
| `NewConversationOffer.tsx`, separadores `newStretch`/`UnreadSeparator` | oferta de empezar de cero, «Nueva conversación», «Mensajes nuevos» | ausente | **falta** | |
| `ToolResultCard`, `AgentWork`, `AgentTaskCard`, `AgentResultCard`, `ApprovalCard`, `ActionApprovalCard`, `CommandOutput`, `PlanPreviewCard`, `FileChangesCard`, `TurnDiffComments` | trabajo del turno, herramientas, aprobaciones, salida de comandos, planes, cambios de archivos | ausente | **falta** (S4): el modelo nativo (`ChatMessage`) no lleva `toolInvocations`, `plan`, `turnOutcome` y Bloom no tiene `TaskList`/`WebSearch`/`AgentProgress` en Kotlin (hueco 11) | |
| `TurnRichMedia.tsx` + `ChatPollCard`, `ChatContactCard`, `ChatLocationCard` (módulos `ChatAttachments`) | encuesta, contacto y ubicación dentro de la burbuja | ausente | **usa** los módulos de Codex: `ChatKit/ChatMedia.bloom` lee las partes `poll`/`location`/`contact` de `content` (con prueba) y `Chat/ChatMediaCards.bloom` dibuja `ChatPoll`, `ChatLocation` y `ChatContact` dentro de la burbuja (abrir el lugar y llamar o escribir con `openURL`) | **no se puede votar** (falta el endpoint en `Api`), el mapa es un fondo liso sin la cuadrícula, la barra de porcentaje no se dibuja (solo el número) y «Call» sale en primary igual que «Email» |
| `AskedQuestions`, `QuestionCard` (módulo `Questions`) | preguntas del agente | ausente | **falta** | |
| `TurnAttachments.tsx`, `LinkPreviewMessage` | archivos adjuntos, vista previa de enlaces | fotos propias con `ImageMessage` | fotos del usuario con `ImageMessage` dentro de `ThreadUserBubble` | sin archivos ni vista previa de enlaces |
| `ReplyMarkdown.tsx` / `AiChatCodePanel` | Markdown con panel de código (lenguaje, copiar, números de línea, desplazamiento lateral) | `Markdown` de Bloom (código sin panel) | igual: `Markdown.codeBlock` no compila en Kotlin (hueco 1) | el bloque de código no se parece |

## 2. Comparación lado a lado (referencia Codex | oráculo RN | nativo antes | nativo ahora)

Medido sobre PNG a 420 dpi (1 dp = 2,625 px) con una sonda de píxeles (filas, columnas y perfiles de borde). La referencia Codex es la
captura web a 2x (`gemies-conversacion.png`, tema oscuro). El fondo de página es el campo ambiental de RN (`#edffe1` claro) frente al liso
del nativo (`#d5f8c6`): no es de la conversación, es del módulo de fondo de la app (otro agente); por eso cada pieza se compara contra su fondo.

### Hilo de gemie y de grupo (burbujas), claro

| Región / medida | Codex web | Oráculo RN | Nativo antes | Nativo ahora |
| --- | --- | --- | --- | --- |
| margen izquierdo de la respuesta | 16 dp | 42 px = 16 dp | 32 px = 12 dp | **42 px = 16 dp** |
| color de la burbuja ajena (claro) | (solo captura oscura) | `#bfe1b0` | `#b4d6a6` (`mutedFill`) | **`#bfe1b0`** (`popover`) |
| color de la burbuja ajena (oscuro) | `#0f2909` | `#0f2909` | (no medido) | **`#0f2909`** |
| color propio (oscuro / claro) | `#1dfc01` | `#1dfc01` / `#0b7b00` | `#0a7b00` | **`#1dfc01` / `#0a7b00`** |
| altura de una burbuja de 2 líneas | 116 px a 2x = 58 dp | 153 px = 58,3 dp | 148 px = 56,4 dp | **153 px = 58,3 dp** |
| radio de esquina | 20 | 20 dp (2 px adentro a 36 px del borde) | ≈ 18 | **20 dp (mismo perfil)** |
| hueco entre burbujas de una racha | 4 dp | 11 px = 4 dp | 11 px = 4 dp | 11 px = 4 dp |
| ancho máximo de la burbuja | 80 % | 797 px (80 % de 996) | 795 px | 798 px (304 dp fijos) |
| nombre sobre la racha | retrato 20 + nombre 13/18 medio `muted` | avatar x=47, nombre x=106 | círculo 24 con inicial, nombre x=137 | **avatar x=47, nombre x=106** (retrato real) |
| acción de la burbuja | `…` | `…` 6 px con 4 px de hueco, a 80 px del borde de la burbuja, centrada | `…` de 4 px con 7 px de hueco, arriba | **6/4 px, a 80 px, centrada** |
| burbuja propia | primary, 12 por 7, radio 20 | x=242–1038 | x=320–1049 (12 dp de margen) | **x=240–1038** |
| cita | bloque dentro de la burbuja | bloque dentro | texto suelto encima | **bloque dentro** |
| ficha de fecha | «Hoy» | «Today …» | sin ficha en el primer mensaje | **«Today 11:00 AM»** |
| «N mensajes con X» | centrada, chevron verde | centrada | a la izquierda, chevron gris | **centrada, chevron primary** |
| escribiendo | retrato 20 + «Pepe está trabajando…» | «Pepe is typing •••» (puntos de 6 px) | `TypingBubble` | **«Craft is typing •••»** (texto x=117, puntos x=370–420; RN 116 y 372–415) |
| mensaje que llega | burbujas una a una | igual | texto con U+2029 (cuadrado «tofu») | **burbuja a burbuja bajo el nombre** |

### Alia (hilo plano), claro/oscuro

| Región | Oráculo RN | Nativo antes | Nativo ahora |
| --- | --- | --- | --- |
| respuesta | texto sin superficie, x=75 (16 + 12), `…` al lado, nombre «Alia» con retrato sobre cada racha | texto desde x=32, sin nombre | **x=75**, `…` al lado, nombre «Alia» con retrato |
| mensaje propio | burbuja primary sólida | `AiChatUserMessage` translúcido, sin margen (x=594–1065) | **primary sólida (x=240–1038)** |
| cita | bloque en la burbuja | texto suelto | bloque en la burbuja |
| bloque de código | panel con borde, chip de lenguaje, copiar y números de línea, desplazable | rectángulo gris con el lenguaje | **igual que antes** (Bloom no lo compila) |

### Lista numerada de diferencias que quedan

1. Bloque de código: Codex/RN dibuja un panel (borde, cabecera con chip de lenguaje y botón de copiar, números de línea, resaltado, desplazamiento lateral); el nativo, un rectángulo con el texto cortado (hueco 1).
2. Color y accesorio del retrato (Pepe violeta, Alia orquídea): Kotlin dibuja el preset sin `color` (hueco 2).
3. Ancho máximo de burbuja: 304 dp fijos; en un teléfono de 360 dp el 80 % serían 262 y la burbuja ocupa 276 (hueco 3).
4. Menú de pulsación larga: filas semibold 16 de Bloom frente a regular 18 de RN; en RN el «más» táctil trae «Quick reactions ›», «Leer en voz alta», «Me gusta» y «No me gusta»; el nativo no (huecos 8 y 9).
5. Puntos de «escribiendo» y «Pensando»: estáticos (hueco 10).
6. Sin entrada animada de burbujas, sin deslizar para responder, sin marca del mensaje citado.
7. Sin «volver al último», sin buscar en el hilo, sin salto a mensaje citado, sin separador «Nueva conversación»/«Mensajes nuevos».
8. Sin trabajo del turno (S4): `TaskList`/`WebSearch`/«Worked for…», tarjetas de agente y herramienta, aprobaciones, `CommandOutput`, preguntas, vista previa de enlaces, archivos. Las encuestas, contactos y ubicaciones sí se dibujan (solo lectura, ver el inventario).
9. Fondo ambiental: `#d5f8c6` liso frente a `#edffe1` con campo (módulo de fondo de la app, fuera de la conversación).
10. Selección: casilla `Checkbox` de Bloom, no el círculo con marca de 22.
11. Hora de la ficha en 12 h («11:00 AM»): igual que `Intl.DateTimeFormat('en')`; en `es` sale «11:00».
12. Reacciones: se pintan (`ThreadReactions`) pero la app no las lee ni las envía.

## 3. Qué se portó (commits de esta rama)

`packages/sdk/bloom/components/gemie-thread/` (módulo nuevo; `bloom check` limpio, 4 pruebas en `Tests/GemieThreadTests`):

- `ThreadBubble.bloom`: `ThreadBubble`, `ThreadSurface`, `ThreadTurnBody`, `ThreadUserBubble`, `ThreadReplyBubble`, `ThreadPlainBubble`, `ThreadQuote`,
  `ThreadReactions`, `ThreadActionsButton`, `ThreadReplyIdentity`.
- `ThreadStatus.bloom`: `ThreadWorking`, `ThreadDots`, `TurnStatusLine`, `ThreadSkeleton`.
- `ThreadLink.bloom`: `ThreadExchangeLink`.
- `ThreadRows.bloom`: `continuesAuthor`, `quoteExcerpt`, `threadDayLabel` (puro).

Tarjetas: `packages/native/Sources/ChatKit/ChatMedia.bloom` (`mediaParts`, `pollShare`…, 1 prueba) y `Sources/Chat/ChatMediaCards.bloom`, sobre los
módulos `ChatPoll`/`ChatLocation`/`ChatContact` de Codex (`packages/sdk/bloom/components/chat-attachments`).

`packages/native` (reescrituras sustituidas): `Chat/ChatThread.bloom` (`ChatBubble`, `ChatBubbleWords`, `ChatRowActions`, `ChatTailView`,
`ChatExchangeLink`, `ChatSkeleton`) ya no dibuja burbujas con `MessageBubble`/`AiChat*Message` ni con nodos propios: usa `GemieThread`;
`ChatRows` calcula `continues`, la cita partida, las reacciones y las fechas relativas; `ChatKit` gana `quoteParts` (con prueba) y los campos de
fila; `PreviewData` gana la conversación demo de Codex (`gemies://c/preview-pepe`) y un hilo de Alia (`preview-alia`) para mirar; el turno de
la vista previa espera 2,5 s antes de la primera palabra para poder ver «escribiendo».

Comprobaciones: `bloom check` y `bloom test` en `packages/native` (110) y `packages/sdk/bloom` (4); build de Android con el toolchain Bloom `77e80d3ff`
(`scripts/build-fixtures.sh`, 25 s); `bloom build web --renderer dom --view Chat/ChatThread` solo falla por la opción `attachments` del `Composer`
(`GemieComposer`, preexistente), no por `GemieThread`. No se tocó TypeScript (no se ejecutó la suite de `@gemies/sdk`: sin `bun install`).

## 4. Huecos de Bloom (con su repro mínima)

1. **`Markdown(...).codeBlock` no compila en Kotlin**: `Markdown("```ts\nx\n```").codeBlock({ code, language in Text(code) })` → «kotlin-compose: Markdown's `.codeBlock` is not supported by this backend yet». Sin él no hay panel de código de Codex (Alia, `ReplyMarkdown`).
2. **`AgentAvatar` de Kotlin solo lee `preset`**: `AgentAvatar({ preset: "blue_beret", color: "violet", accessory: "none" })` dibuja el azul por defecto (Pepe violeta y Alia orquídea salen azules).
3. **`.frame(maxWidth:)` sin fracción del padre en `.bloom`**: `frame(maxWidth: "4/5")` y `"80%"` → B0502 «is not a length token» (la lista de tokens de longitud no trae fracciones, aunque la documentación del lenguaje TS sí); en Kotlin solo `MessageBubble` tiene su 0,8 interno. Haría falta `frame(maxFraction:)` o aceptar `"4/5"`.
4. **Un `let` de vista usado en un ternario pierde la declaración en Kotlin**: en un `body`, `let turn = VStack { Text("a") }` y `let surface = mine ? A(inner: turn) : B(inner: turn)` → Kotlin «Unresolved reference 'turn'» (la variable se sustituye en el uso y no se declara). Se evitó con estructuras con parámetros.
5. **Cierres con pilas o modificadores dentro de un argumento** (`avatars: { HStack(spacing: .none) { for a in xs { Foo() } } }`, `content: { Markdown(t).streaming() }`) → «Unresolved reference 'Alignment'» y «'streaming'». Se evitó con estructuras con nombre.
6. **`.opacity` solo admite fichas** (`0.05, 0.1, 0.2…`) y `.onPrimary`/`.foreground` no tienen `.opacity(...)` (B0209 «`Color` has no method `opacity`»): no se puede lavar con el `onPrimary` ni mezclar por contraste como el `quoteFill` de Bloom.
7. **Sin `onLayout` ni «estoy al final» en Kotlin**: `VirtualList` no dice si el final está a la vista, así que no hay «volver al último» (`ScrollToBottomButton` tampoco es nodo de Kotlin y el `Composer` no tiene ranura `accessory`).
8. **Sin `MessageContextMenu` ni `ReactionPicker`** en Kotlin (la barra de emojis del menú táctil y «Quick reactions ›»); y la API de reacciones y votos del hilo (`/v1/conversations/:id/messages/:mid/vote`) no está en `Api`.
9. **Menú contextual**: las filas de `ContextMenu`/`Menu` de Kotlin son semibold 16 sobre cristal (`GlassMenuLook` de la web de Gemies); el `TurnMenu` de RN es regular 18 con iconos en primary. Falta un modificador de peso/tamaño de fila.
10. **Movimiento**: `TypingDots`, `AgentThinking(wave)`, el crecimiento del retrato de `AgentReplyIdentity` y `GemieBubbleArrival` no existen en Kotlin; los puntos de «escribiendo» son estáticos.
11. **S4 sin nodos**: `TaskList`, `WebSearch`, `AgentProgress`, `LinkPreview`, `AvatarGroup(layout: "conversation")` no son nodos de Kotlin (el DOM sí los tiene en la lista del compilador); `MessageBubble` de Kotlin no tiene `shape(.rounded)`, `material`, `replyTo`, `reactions`, `lineFitWidth`.

## 5. Qué queda distinto

Todo lo de la lista numerada de la sección 2. Lo más visible para el dueño: el panel de código, los retratos sin color, las acciones largas del
menú, y de S4 el trabajo del turno (pasos, herramientas, aprobaciones, `CommandOutput`, preguntas), que no se ha portado porque el modelo nativo
no trae esos datos y Bloom no tiene los nodos en Kotlin.

## 6. Acciones por mensaje: qué hay en cada plataforma (Codex, 2026-12-05)

Leído en `thread/ChatBubble.tsx`, `ThreadRow.tsx`, `TurnMenu.tsx` y `sdk/tests/components/thread/ChatBubble.test.tsx` de `ask-alia-integration`, y
visto en el oráculo RN (`o-pepe-light.png`, `o-pepe-more2.png`, `o-pepe-longpress.png`) y en `gemies-sidebar-movil.png` (web con puntero fino:
↩ y ··· junto a una burbuja propia).

| Plataforma / entrada | Qué se ve | Cuándo | Tamaño | Lado | Qué hace |
| --- | --- | --- | --- | --- | --- |
| Web, puntero fino | **tres iconos en este orden: reaccionar, responder, más** (los de una pregunta propia no llevan reaccionar si no hay `onReact`: la captura muestra ↩ y ···) | solo con el ratón sobre la fila, o con el foco del teclado (`opacity 0` y `pointerEvents: 'none'` si no) | botones redondos de **24 px** con glifo de 16, 2 px entre ellos, lavado `backgroundSecondary` al pasar (no hay 36: `IconButton` de `ChatBubble.tsx`) | el propio, antes de la burbuja (hacia el hilo); una respuesta, después | reaccionar: abre `ReactionPicker` (barra de emojis; elegir deja o quita el emoji); responder: cita el turno en el compositor; más: `DropdownMenu` con leer en voz alta, copiar, regenerar, me gusta, no me gusta y «Seleccionar mensaje» |
| Web táctil (puntero grueso) y **Android/iOS de RN** | **un solo «···»**, siempre visible | siempre (`shown = touch \|\| …\|\| Platform.OS !== 'web'`) | objetivo de **44 px** con `RiMoreDots` de 16 | igual que arriba | `MessageContextMenu`: «Quick reactions ›» (barra de emojis), Responder al mensaje, Leer en voz alta, Copiar, Me gusta, No me gusta, Seleccionar mensaje |
| RN nativo, pulsación larga | el mismo menú de acciones del turno (`TurnMenu`, `ContextMenu` de Bloom) | pulsación larga en cualquier punto de la burbuja | filas regulares de 18, iconos en primary | sobre la burbuja | las acciones del turno **sin** Responder ni reacciones (Copiar y Seleccionar mensaje en el oráculo) |
| Selección abierta | los iconos desaparecen y sale una casilla a un lado; la fila entera alterna con un toque | `selecting` | casilla de 22 | la contraria a la burbuja | alterna la selección |

**Hallazgo sobre los tres puntos en nativo**: el oráculo RN en Android **sí muestra «···» junto a cada burbuja** (capturas `o-pepe-light.png`,
`o-demo24.png`): es el «más» táctil de 44 px, y de él cuelga el menú con las reacciones rápidas. No es «solo pulsación larga». Por eso el nativo
lo conserva, como RN, y la pulsación larga abre además `TurnMenu`. Si el dueño aun así lo quiere fuera, es una línea (`touch` de `ThreadBubble`
más no dibujar `ThreadActionsButton` en `ChatRowActions`); no lo he quitado porque contradice a Codex y al oráculo.

### Qué hace ahora el módulo `GemieThread`

- `ThreadBubble` toma `touch: Bool` (la clase de entrada la decide quien lo aloja) y dibuja las acciones con `ThreadActionReveal`; `ThreadActionIcons`
  es el grupo de puntero fino (reaccionar, responder, más: botones de 24, glifos de 16, `ThreadIconButton`).
- Nativo (`touch: true`): el «más» de 44 px con **Reacciones rápidas ›** (👍 ❤️ 😂 😮 😢 🙏), Responder al mensaje, Copiar y Seleccionar mensaje; elegir un emoji lo deja o lo quita
  en el mensaje (`ChatStore.toggleReaction`, con prueba) y, en una conversación guardada, lo envía a la API (`POST conversations/:id/messages/:id/reactions`, como
  `useMessageReactions`; si la API lo rechaza, se retira). En la vista previa se queda en pantalla. Se ven los chips bajo la burbuja (`ThreadReactions`).
- Web: `ThreadActions.web.bloom` es la variante web (Android la deja fuera con `nativeExclude`). **Todavía no oculta los iconos hasta el hover** porque
  el renderizador DOM no dibuja `.onHover`, `.when("hovered")`, `.hoverGroup()` ni `.allowsHitTesting` (B0960) y `.when("hovered")` tampoco compila en Kotlin; el
  grupo del puntero fino no se usa en ningún anfitrión hasta que Bloom tenga una condición de dispositivo de entrada. El DOM compila limpio
  (`bloom build web --renderer dom --view Chat/ChatThread`, sin errores).

### Huecos de Bloom nuevos (repro mínima)

12. **Sin condición de dispositivo de entrada** (puntero fino frente a dedo): `.when("coarse")`, `@Environment(\.pointer)` o `Viewport.pointer` no existen (las
    condiciones son `sm…2xl`, `dark`, `hovered`, `focused`, `pressed`, `disabled`, plataforma y booleanos). Bloom sí lo decide por dentro (`Button` de cristal: 44 con dedo, 36 con puntero fino).
13. **El DOM no dibuja `.onHover`, `.when("hovered")`, `.when("focused")`, `.hoverGroup()` ni `.allowsHitTesting`**: `HStack { Text("a") }.opacity("transparent").when("hovered") { v in v.opacity("opaque") }` →
    «B0960 the DOM renderer does not draw `.when` yet». Sin ellos no hay iconos «solo al pasar el ratón».
14. **Kotlin no soporta `.when("hovered")` / `.when("focused")`** («a variant the view settles as it renders is not supported by this backend yet»), ni `.hoverGroup()` («No parameter with name 'hoverGroup'»).
15. **`Icon(.emotionLine)` pasa `bloom check` y Kotlin no lo resuelve** («Unresolved reference 'emotionLine'», como el hueco 66 de `fileCopy`).
16. **`Item` sin emoji como glifo y `Submenu` sin barra de emojis**: la barra horizontal de `MessageContextMenu` no existe en Kotlin; se emula con un `Submenu` de seis filas (no es la misma pieza).
