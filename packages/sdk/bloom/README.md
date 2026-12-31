# Usar Ask Alia en una app Bloom

La app aporta la sesión de Oxy, el idioma, las acciones disponibles y, si
procede, el contexto del contenido abierto. El SDK de Gemies monta una
conversación por cuenta. Bloom distribuye la barra, los mensajes, el campo de
escritura y las acciones en el espacio disponible.

## Integración

1. Declara `GemiesSDK` con la ruta a `packages/sdk/bloom` en el `bloom.json`
   de la app. Fija las revisiones de Gemies, Bloom y Oxy que usa la compilación.
   Consulta [la guía de Bloom](https://github.com/OxyHQ/Bloom/blob/main/docs/es/migrar-apps.md).
2. Monta [`AskAliaPresentation`](components/ask-alia/AskAliaSheet.bloom)
   una sola vez en la raíz que se conserva al navegar o cambiar el ancho.
   La presentación resuelve el tamaño, el tirador, la etiqueta accesible, el
   gesto y la transición desde el botón activo.
3. Configura [`AskAliaHost`](components/ask-alia/AskAlia.bloom) en esa raíz.
   Lee la cuenta, el idioma y la sesión al ejecutar cada función. Entrega el
   `TurnAccess` de la sesión para que pueda renovar sus credenciales. Limita
   `context` al contenido que la persona elige consultar.
4. Coloca [`AskAliaButton`](components/ask-alia/AskAliaButton.bloom) en la
   barra. Usa `compact: true` para conservar su nombre accesible y mostrar solo
   el icono. Al pulsarlo sin sesión se abre el inicio de sesión de la app.

Este ejemplo recibe los dos valores ya preparados por la aplicación.

```bloom
import AskAlia
import ChatKit

struct AppAssistant: View {
  let host: AskAliaHost
  let gemies: GemieHostApp

  var body: some View {
    AskAliaPresentation()
      .task {
        GemieHost.shared.configure(gemies)
        AskAlia.shared.configure(host)
      }
  }
}
```

En una barra con poco espacio basta `AskAliaButton(compact: true)`.
Para abrir la misma conversación desde una acción, llama a
`AskAlia.shared.ask()`. Pasarle `prompt:` envía la pregunta al abrir.
Usa `AskAlia.shared.open(draft: text)` si la persona debe revisarla primero.
La app puede limpiar su contexto de selección en `onDismiss`.

## Responsabilidades del diseño

- [`GemieChat`](components/gemie-chat/GemieChat.bloom) conserva la misma
  barra inferior al pasar del saludo al primer turno. El campo animado
  pertenece a toda la vista de bienvenida. El saludo y la pila ocupan el
  espacio libre sobre las sugerencias del campo. Si se minimiza una llamada,
  su señal ocupa el mismo fondo.
- [`AliaChat`](components/gemie-chat/AliaChat.bloom) muestra las tarjetas
  de bienvenida. `GemieHostApp.suggestions` proporciona las preguntas
  rápidas del producto. Las dos opciones preparan un borrador editable.
  El botón de la barra solo propone frases cuando la hoja está cerrada y el
  borrador de Alia está vacío. Si hay texto, archivos o herramientas elegidas,
  volver a tocar el botón recupera lo que la persona estaba preparando.
- [`ChatThread`](components/gemie-chat/ChatThread.bloom) envía las filas a
  `ConversationScreen` y `ConversationMessage`. [`GemieComposer`](components/gemie-chat/GemieComposer.bloom)
  usa `ConversationEditor`. El SDK aporta el texto enriquecido, los archivos,
  la voz y los estados de respuesta. Bloom decide medidas, alineación y
  desplazamiento. Para cambiar el comportamiento común modifica el componente
  en [BloomUI](https://github.com/OxyHQ/Bloom/tree/main/ui/Sources/Conversation).
- Para pruebas sin cuenta, un proveedor local puede crear un
  [`TurnAccess(answerOnDevice:)`](state/chat-kit/TurnRun.bloom). Su función
  recibe la pregunta y devuelve el texto que se añade al hilo en memoria.
  Esta vía permite comprobar el recorrido de la interfaz. La transmisión, el
  historial remoto y la voz requieren comprobar la integración con una cuenta.

## Verificación

Ejecuta `bloom check --platform web,android` y `bloom test` en este directorio
y en la app que lo consume. Repite el recorrido con teclado físico y táctil.

- Abre desde dos puntos de entrada y redimensiona la ventana mientras escribes.
  Debe quedar una sola hoja, con el mismo campo y el mismo borrador.
- Comprueba que el fondo llega al borde inferior con y sin teclado. Despliega
  la pila y comprueba que puedes leer y elegir cada tarjeta.
- Escribe varias letras, mueve el cursor y borra la última. El teclado sigue
  abierto. Una sugerencia se puede editar antes de pulsar Enviar.
- Prueba la primera respuesta y la carga de historial. Al leer mensajes
  anteriores, el hilo debe conservar la posición. Comprueba también el cierre
  con el tirador, con Atrás en Android y con Escape al terminar de componer.
