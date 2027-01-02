# Gemies

La plataforma de gemies de Oxy («Create your Gemies. Let them work together.»): API Express + PostgreSQL, SDK y app Expo, en un monorepo de bun workspaces. Dominio `gemies.ai`, npm `@gemies/*`.

## Estado: separación de Alia en curso (ADR 0034)

Este repo nació el 2026-11-12 de `OxyHQ/Alia`, con todo su historial y sin ser un fork. El plan y sus fases están en [`docs/adr/0034-gemies-and-alia.md`](./docs/adr/0034-gemies-and-alia.md). Mientras la migración no termine, el backend y la app siguen llamándose Alia por dentro (`@alia/api`, `@alia/app`); las apps ya llaman a `api.gemies.ai`; el SDK y el cliente de servidor ya son `@gemies/sdk` y `@gemies/server`.

- **Gemies despliega el backend en producción desde el 2026-11-12** (servicio ECS `alia`, `alia-integrations`, GemiesOS; runbook 65 de oxy-infra). Push a `main` despliega tras CI verde. La API responde en `api.gemies.ai` y en `api.alia.onl`.
- **Los cambios de backend se hacen aquí, nunca en `OxyHQ/Alia`.** La app independiente de Alia (`onl.alia.app`, `alia.onl`) se retiró el 2027-01-01 (`OxyHQ/Alia` está archivado y `alia.onl` redirige a `gemies.ai`); el backend sigue sirviendo a `api.alia.onl` por compatibilidad.
- **La app Gemies nativa es `ai.gemies.app`** (slug `gemies`) y se publica desde aquí como cualquier app de Oxy ([`docs/deployment.md`](./docs/deployment.md#native-app-releases-and-ota-updates)): `android-release.yml` compila en seldon con el workflow reutilizable de oxy cuando `version` de `packages/app/app.json` no tiene release `android-v<version>`, y `publish-update.yml` publica el OTA en Oxy Updates con el client id de `eas.json`. Una versión nueva es un cambio nativo; un cambio solo de JS va por OTA.
- **La web de Gemies (`gemies.ai`) se despliega desde aquí** con `deploy-frontends.yml`: Worker `gemies-app` en `gemies.ai` (`www` redirige al apex). Nunca `alia-app` ni `alia.onl`, que despliega `OxyHQ/Alia`; lo vigila `.github/scripts/check-frontend-worker-targets.mjs`. La app usa la aplicación de Oxy **Gemies** (`oxy_dk_f694…12de`) y `api.gemies.ai`.
- **El SDK (`packages/sdk`, `@gemies/sdk`) y el cliente de servidor (`packages/server`, `@gemies/server`) viven y se publican aquí** (`release-packages.yml`, OIDC). Sustituyen sin paquete puente a `@alia.onl/sdk` y `@alia.onl/server`: componentes `Gemie*` (`GemieChatContent`, `GemieChatSheet`, `GemieAvatar`, `useAskGemie`…) y base URL `https://api.gemies.ai`.
- Vocabulario nuevo: un agente es un **gemie**. Alia es un gemie oficial global (y Codea otro; su CLI y su extensión de VS Code se retiraron el 2027-01-01, el gemie no). Alia es la fila `agents` `ALIA_GEMIE_ID` (`domain/alia-gemie.ts`) y lo que la distingue es su configuración (`memory_store`, `reach`, `mailbox`, `task_authority`, sus grants): decide por esos atributos, nunca por su id ni por un `agentId` nulo.

## Comandos

| Command | Does |
|---|---|
| `bun run lint` | Read-only style and lint checks. |
| `bun run format` | Writes formatting. |
| `bun run typecheck` | Type checks. |
| `bun run test` | Tests. |
| `bun run check` | What CI runs: lint, typecheck and test together, never modifying files. |

Biome es siempre el del repo (`@biomejs/biome`, fijado en el `package.json` raíz): `bun run lint` / `bun run format`, o `./node_modules/.bin/biome check <archivos>` para unos archivos, tras `bun install --frozen-lockfile` en ese worktree. Nunca `bunx biome` ni `npx biome`: sin `node_modules` ejecutan un paquete npm ajeno llamado `biome`. Sin `node_modules`, el hook de pre-push falla y lo dice.

```bash
bun install
bun run --filter @alia/api typecheck && bun run --filter @alia/api test   # un solo paquete
bun run --filter @alia/api test:pg                    # Postgres real; necesita TEST_DATABASE_URL
bun run --filter @alia/integrations test              # también Postgres real (TEST_DATABASE_URL)
bun run dev:api                                       # también dev:app, dev:integrations
```

## Mapa

- Índice: [`docs/index.mdx`](./docs/index.mdx). Quién actúa: [`docs/actors.mdx`](./docs/actors.mdx). Decisiones vinculantes: [`docs/adr/`](./docs/adr).
- Reglas completas con su porqué: [`docs/agent-rules.md`](./docs/agent-rules.md).
- Chat/SSE: [`docs/chat-runtime.mdx`](./docs/chat-runtime.mdx). Tiempo real (un socket, eventos, escribiendo…): [`docs/realtime.mdx`](./docs/realtime.mdx). Agentes: [`docs/agents.md`](./docs/agents.md). Tareas: [`docs/proactive-intelligence.md`](./docs/proactive-intelligence.md). Llamadas de un gemie (herramienta `calls`): [`docs/calls-api.md`](./docs/calls-api.md). Memoria: [`docs/memory-system.md`](./docs/memory-system.md). Despliegue: [`docs/deployment.md`](./docs/deployment.md).
- Soporte al cliente de los productos de Oxy: Oxana, un gemie normal con un permiso de operador (`support:<inquilino>`) que atiende por el motor de chat de siempre, también a visitantes sin cuenta (ADR 0054); `/support/*` es la sesión del visitante, el paso a una persona y la bandeja del equipo: [`docs/customer-support.md`](./docs/customer-support.md).
- Cómo actúa Gemies por las personas en Oxy (sin permisos ni tareas): [`docs/requester-authority.md`](./docs/requester-authority.md).

## Convenciones que difieren de lo habitual

- Usa `bun run --filter <pkg> test`, nunca `bun test` a pelo: los paquetes usan vitest.
- Biome sustituye a ESLint/Prettier; `@ts-nocheck` y `@ts-expect-error` sin descripción los vigila `scripts/check-ts-directives.mjs` en CI.
- Sobre `process.env` en Expo, solo `process.env.EXPO_PUBLIC_*` estático (Metro no inlinea otra cosa); lo hacen cumplir los plugins de `biome-plugins/`.
- `bun.lock` va en el mismo commit que el `package.json` que lo cambia.
- Un `model` o id de proveedor nunca va fijo en código o env; los niveles de potencia los resuelve Kaana ([`docs/model-abstraction.mdx`](./docs/model-abstraction.mdx)).
- Cada one-shot que arranca la imagen de la API nombra `bun`; la imagen es Bun, no Node.
- Una pantalla nunca espera tras un spinner: usa el esqueleto de Bloom (`__tests__/no-loading-screens.test.ts`).
- Los fallos de inferencia son errores tipados (`failTurn`), nunca un mensaje de relleno con `finish_reason: "stop"`.
- Lo first-party nunca pide permisos a las personas: Gemies actúa por la persona con lo que declara el registro de Oxy (`actsForPeople`, ADR 0066 de oxy); los permisos son solo para terceros.

## Límites

Nunca:
- Credenciales de proveedor ni claves de Kaana en Alia, ni claves `alia_sk_*` (retiradas): las claves viven en Oxy Console.
- Un hostname de Kaana distinto de `https://kaana.ai`.
- Otro `server.on('upgrade')`: Bun cierra los sockets ajenos; todo upgrade pasa por `lib/websocket-upgrades.ts`.
- Copiar un componente de conversación a `packages/app`: viene de `GemieChatContent` en `packages/sdk` (ADR 0018).
- Pasar a un agente la memoria de Alia o sus herramientas.
- Exigir un agente para una tarea: sin `actorSelection` es `{ mode: 'fixed', agentId: ALIA_GEMIE_ID }`, el gemie Alia.

Pregunta antes de: cambiar un contrato entre productos Oxy, añadir una ruta WebSocket o tocar `lib/tools/oxy-services.ts`; ver `docs/agent-rules.md` para cada regla.

## Pruebas

- Cambio en `packages/api`: typecheck + test de `@alia/api`; si toca la base de datos, también `test:pg`.
- Cambio en `packages/app` o el SDK: typecheck + test de ese paquete.
- Hecho = `bun run lint` y los tests del paquete tocado en verde (o `bun run check`), con CI verde en el PR.
- Verifica con ejecuciones dirigidas del paquete afectado, no solo con la suite completa.

## PR y commits

- PR contra `main`; no publiques a npm desde un portátil: fusionar el bump de versión en `main` publica (CI + OIDC), ver [npm-releases](https://github.com/OxyHQ/oxy/blob/main/docs/npm-releases.md).
- Formato y lint: [lint-and-format](https://github.com/OxyHQ/oxy/blob/main/docs/engineering/lint-and-format.md). Estándares: [standards](https://github.com/OxyHQ/oxy/blob/main/docs/engineering/standards.md).

## Secretos

Vienen del entorno (`.env`, secretos de ECS), nunca se imprimen ni se commitean; `TEST_DATABASE_URL` solo apunta a una base de pruebas.

Un secreto vive solo en el entorno, SSM o los secretos de GitHub: nunca en un archivo, script, doc, prueba o ejemplo (una prueba que necesita algo con forma de clave lo arma en tiempo de ejecución). El censo de `packages/api/src/lib/security/known-disclosures.ts` falla con cualquier credencial nueva en el historial y GitHub bloquea el push; nunca te saltes ninguno. Si una se filtra, primero se rota y después se limpia.

## El Mac del dueño

- Nunca instales ni arranques emuladores, AVDs, imágenes de sistema de Android ni runtimes del Simulador de iOS, ni navegadores descargados para automatizar (Playwright, Puppeteer, chrome-headless-shell), ni SDKs, toolchains, cachés o herramientas globales que la tarea no necesite y el dueño no haya aprobado. Emuladores, simuladores y navegadores automatizados corren en CI.
- Para probar una app en un dispositivo usa el Pixel 10 Pro del dueño por adb inalámbrico (`adb devices`; si no aparece, pídele que lo conecte; nunca caigas en un emulador). La web se prueba en el Chrome del Pixel por el mismo adb (depuración remota) o se pide al dueño que la mire. Sin dispositivo, di qué no se pudo verificar.
- Lo que crea una tarea (worktrees, servidores de desarrollo, directorios de build, copias de prueba, logs) se nombra, se borra al terminar y se informa.

Owner: OxyHQ. Last reviewed: 2026-11-14.
