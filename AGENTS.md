# Gemies

La plataforma de gemies de Oxy («Create your Gemies. Let them work together.»): API Express + PostgreSQL, SDK y app Bloom, en un monorepo de bun workspaces. Dominio `gemies.ai`, npm `@gemies/*`.

## Estado: separación de Alia en curso (ADR 0034)

Este repo nació el 2026-11-12 de `OxyHQ/Alia`, con todo su historial y sin ser un fork. El plan y sus fases están en [`docs/adr/0034-gemies-and-alia.md`](./docs/adr/0034-gemies-and-alia.md). Mientras la migración no termine, el backend sigue llamándose Alia por dentro (`@alia/api`); la app ya llama a `api.gemies.ai`; el SDK y el cliente de servidor ya son `@gemies/sdk` y `@gemies/server`.

**Rama `bloom`: solo queda la app Bloom.** `packages/native` (`.bloom` puro, web y Android, sin React Native ni Expo; [`docs/native-migration.md`](./docs/native-migration.md)) es el único frontend, con la forma de una app Expo (ADR 0012 de Bloom): `bloom.json` (la app y sus dependencias externas), `app/` (las pantallas, rutas por archivo), `components/`, `lib/` y `state/` (cada carpeta es un módulo, sus pruebas `*.test.bloom` al lado), `assets/` y `locales/`. De `packages/app` solo queda un `package.json` sin scripts que sostiene `bun.lock` hasta que se limpien sus dependencias. La app Expo, su release Android, su OTA y su web viven en `main`, que sigue desplegando producción; `bloom` se fusiona en `main` cuando todo funcione sobre Bloom.

- **Gemies despliega el backend en producción desde el 2026-11-12** (servicio ECS `alia`, `alia-integrations`, GemiesOS; runbook 65 de oxy-infra). Push a `main` despliega tras CI verde. La API responde en `api.gemies.ai` y en `api.alia.onl`.
- **Los cambios de backend se hacen aquí, nunca en `OxyHQ/Alia`.** Alia conserva su app (`onl.alia.app`, `alia.onl`), su OTA y su Android.
- **La app Gemies es `ai.gemies.app`** ([`docs/deployment.md`](./docs/deployment.md#the-app-on-the-bloom-branch)). En `bloom`, la web Bloom se publica con `deploy-web.yml` (aún borrador) en el Worker `gemies-web` (`beta.gemies.ai`, luego `gemies.ai`). Nunca `alia-app` ni `alia.onl`, que despliega `OxyHQ/Alia`; lo vigila `.github/scripts/check-frontend-worker-targets.mjs`. La app usa la aplicación de Oxy **Gemies** (`oxy_dk_f694…12de`) y `api.gemies.ai`.
- **El SDK (`packages/sdk`, `@gemies/sdk`) y el cliente de servidor (`packages/server`, `@gemies/server`) viven y se publican aquí** (`release-packages.yml`, OIDC). Sustituyen sin paquete puente a `@alia.onl/sdk` y `@alia.onl/server`: componentes `Gemie*` (`GemieChatContent`, `GemieChatSheet`, `GemieAvatar`, `useAskGemie`…) y base URL `https://api.gemies.ai`. La app Alia los consume desde npm. El SDK de verdad es el de Bloom (`packages/sdk/bloom`); el SDK React es el árbol congelado de `main`, que se sigue publicando para la app Alia y otros hosts React hasta que se pasen a Bloom, cuando lo decida el dueño, y que `sdk-react.yml` mantiene en verde en `bloom` ([ADR 0054](./docs/adr/0054-the-react-sdk-is-mains-frozen-tree.md)).
- Vocabulario nuevo: un agente es un **gemie**. Alia es un gemie oficial global y Codea otro. Alia es la fila `agents` `ALIA_GEMIE_ID` (`domain/alia-gemie.ts`) y lo que la distingue es su configuración (`memory_store`, `reach`, `mailbox`, `task_authority`, sus grants): decide por esos atributos, nunca por su id ni por un `agentId` nulo.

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
bun run dev:api                                       # también dev:integrations
cd packages/native && bloom check && bloom test       # la app Bloom (fuera de check); `bloom dev web` la sirve
scripts/link-bloom-pins.sh                            # .worktrees/{Bloom,oxy} a los pins de este worktree (lo hacen los hooks)
```

`bloom check` y `bloom test` funcionan en cualquier worktree `.worktrees/<nombre>`: las rutas de `bloom.json` (`../../../Bloom`, `../../../oxy`) caen en `.worktrees/Bloom` y `.worktrees/oxy`, worktrees separados de los checkouts de al lado en los commits de `packages/native/pins/`. Los mueven los hooks `post-checkout`, `post-merge` y `post-rewrite` (`scripts/link-bloom-pins.sh`): el par es uno para todos los worktrees y tiene los pins del último que lo movió; si otro worktree fija otros commits, el script lo nombra y en ese worktree se vuelve a correr. Nadie edita ahí. El compilador del pin es `.android-build/bloom-origin-check/bin/<Bloom.pin>/bloom` (lo construye `check-bloom-against-origin.sh`).

## Mapa

- Índice: [`docs/index.mdx`](./docs/index.mdx). Quién actúa: [`docs/actors.mdx`](./docs/actors.mdx). Decisiones vinculantes: [`docs/adr/`](./docs/adr).
- Reglas completas con su porqué: [`docs/agent-rules.md`](./docs/agent-rules.md).
- Chat/SSE: [`docs/chat-runtime.mdx`](./docs/chat-runtime.mdx). Tiempo real (un socket, eventos, escribiendo…): [`docs/realtime.mdx`](./docs/realtime.mdx). Agentes: [`docs/agents.md`](./docs/agents.md). Tareas: [`docs/proactive-intelligence.md`](./docs/proactive-intelligence.md). Llamadas de un gemie (herramienta `calls`): [`docs/calls-api.md`](./docs/calls-api.md). Memoria: [`docs/memory-system.md`](./docs/memory-system.md). Despliegue: [`docs/deployment.md`](./docs/deployment.md).
- Cómo actúa Gemies por las personas en Oxy (sin permisos ni tareas): [`docs/requester-authority.md`](./docs/requester-authority.md).

## Convenciones que difieren de lo habitual

- Usa `bun run --filter <pkg> test`, nunca `bun test` a pelo: los paquetes usan vitest.
- Biome sustituye a ESLint/Prettier; `@ts-nocheck` y `@ts-expect-error` sin descripción los vigila `scripts/check-ts-directives.mjs` en CI.
- `bun.lock` va en el mismo commit que el `package.json` que lo cambia.
- Un `model` o id de proveedor nunca va fijo en código o env; los niveles de potencia los resuelve Kaana ([`docs/model-abstraction.mdx`](./docs/model-abstraction.mdx)).
- Cada one-shot que arranca la imagen de la API nombra `bun`; la imagen es Bun, no Node.
- Una pantalla nunca espera tras un spinner: usa el esqueleto de Bloom.
- Una pantalla portada está hecha cuando coincide con la original de `main` lado a lado en móvil y escritorio (capturas y geometría), no cuando compila. Se porta desde el código original, nunca desde capturas.
- Los fallos de inferencia son errores tipados (`failTurn`), nunca un mensaje de relleno con `finish_reason: "stop"`.
- Lo first-party nunca pide permisos a las personas: Gemies actúa por la persona con lo que declara el registro de Oxy (`actsForPeople`, ADR 0066 de oxy); los permisos son solo para terceros.

## Límites

Nunca:
- Credenciales de proveedor ni claves de Kaana en Alia, ni claves `alia_sk_*` (retiradas): las claves viven en Oxy Console.
- Un hostname de Kaana distinto de `https://kaana.ai`.
- Otro `server.on('upgrade')`: Bun cierra los sockets ajenos; todo upgrade pasa por `lib/websocket-upgrades.ts`.
- Copiar un componente de conversación a la app: viene del SDK (`packages/sdk/bloom`, `GemiesSDK`, ADR 0018).
- Pasar a un agente la memoria de Alia o sus herramientas.
- Exigir un agente para una tarea: sin `actorSelection` es `{ mode: 'fixed', agentId: ALIA_GEMIE_ID }`, el gemie Alia.

Pregunta antes de: cambiar un contrato entre productos Oxy, añadir una ruta WebSocket o tocar `lib/tools/oxy-services.ts`; ver `docs/agent-rules.md` para cada regla.

## Pruebas

- Cambio en `packages/api`: typecheck + test de `@alia/api`; si toca la base de datos, también `test:pg`.
- Cambio en `packages/native`: `bloom check` y `bloom test` en `packages/native`. Cambio en el SDK: typecheck + test de `@gemies/sdk`.
- Antes de subir `packages/native` o `packages/sdk/bloom` a `bloom`, `scripts/check-bloom-against-origin.sh` (el pre-push lo corre cuando el push toca la app). Por qué: la beta compila contra los commits de Bloom y oxy que fijan `packages/native/pins/Bloom.pin` y `oxy.pin`, sin node_modules, no contra las copias compartidas de al lado; un nombre que solo existe ahí pasa `bloom check` aquí y rompe cada despliegue.
- Bloom entra en `main` solo por su merge queue (`scripts/ship.sh` de Bloom imprime el número del PR). Si un cambio de la app necesita un cambio de Bloom que aún está en la cola, súbelo con `BLOOM_WAIT_FOR=<PR> git push`: `check-bloom-against-origin.sh` (también `--wait-for <PR>`) espera a que ese PR se fusione (`BLOOM_WAIT_TIMEOUT` minutos, 60 por defecto) y entonces falla si el pin no lo contiene: mueve `packages/native/pins/Bloom.pin` al `main` de Bloom en el mismo cambio. Por qué: subido antes de que Bloom lo tenga en `main`, el check y el CI de la app fallan con nombres que `main` aún no tiene.
- La app (beta, Kotlin de Android, pre-push) compila contra un solo commit de cada repositorio que lee por ruta, `packages/native/pins/<Repo>.pin` (`Bloom.pin`, `oxy.pin`; los lee `.github/scripts/sdk-pins.sh`), nunca contra una rama que se mueve. El `main` de oxy llega a `bloom` solo por el PR que mueve `oxy.pin` (`dep-pin.yml` de oxy, o a mano), cuyos checks corren antes ([los pins de los SDK](https://github.com/OxyHQ/oxy/blob/main/docs/engineering/build-and-deploy.md#the-sdk-pins)). El `main` de Bloom llega a `bloom` solo por el PR `bloom-pin/bloom` que abre `bloom-pin.yml` de `main` (llama al de oxy): los checks corren en él, una migración se sube a esa rama y la beta cambia solo al fusionarlo; se fusiona solo con todos los checks en verde, salvo que un fragmento de Bloom diga `existing: changed` (entonces una persona revisa cada `opt-in`). Por qué: Bloom #2066 cambió en su sitio la barra inferior existente y rompió la de mention.org sin ningún cambio de Mention ([el pin de Bloom](https://github.com/OxyHQ/oxy/blob/main/docs/engineering/build-and-deploy.md#the-bloom-pin)).
- Cuando el push llega a la app Android, el pre-push añade `--android` (`bloom build android --check-only`). Cada compilación Android de esta máquina (la de aquí, la de Mention y `compile-apps.sh` de Bloom) toma un único candado, `.android-build/android-check.lock` (con el pid dentro; el de un proceso muerto se recoge), y compila en un árbol que se conserva (`.android-build/android-check/Gemies`) sobre un solo daemon de Gradle caliente con memoria fija (`ANDROID_CHECK_GRADLE_HEAP` 4g; el daemon de Kotlin toma los argumentos del proyecto generado, su heap y su pila de 8 MB, una sola fuente); un push en cola espera, y tras `ANDROID_CHECK_LOCK_WAIT` minutos (45) falla diciendo quién tiene el candado. Nunca te lo saltes con `--no-verify` ni mates el daemon de otro agente. Por qué: varias compilaciones a la vez en un mismo daemon de Kotlin morían con `GC overhead limit exceeded` y bloquearon todos los push durante una hora.
- El servidor de desarrollo de 4317 (esta app, desde `packages/native`) y el de Mention en 4350 se reconstruyen y reinician solo con `scripts/rebuild-shared-binary.sh` de Bloom, que lanza el actualizador de espejos cuando Bloom o una app se movió: con un candado de toda la máquina rechaza un espejo editado, se niega a bajar de versión, compila el binario desde el espejo de Bloom con un sello (commit, hora) y deja exactamente un servidor por puerto. Nunca arranques `bloom dev web` en esos puertos a mano ni con otro binario. Por qué: servidores reiniciados con binarios viejos servían código viejo del runtime (un `floating.ts` desfasado).
- Hecho = `bun run lint` y los tests del paquete tocado en verde (o `bun run check`), con CI verde en el PR.
- Verifica con ejecuciones dirigidas del paquete afectado, no solo con la suite completa.

## PR y commits

- PR contra `main`; no publiques a npm desde un portátil: fusionar el bump de versión en `main` publica (CI + OIDC), ver [npm-releases](https://github.com/OxyHQ/oxy/blob/main/docs/npm-releases.md).
- Formato y lint: [lint-and-format](https://github.com/OxyHQ/oxy/blob/main/docs/engineering/lint-and-format.md). Estándares: [standards](https://github.com/OxyHQ/oxy/blob/main/docs/engineering/standards.md).

## Secretos

Vienen del entorno (`.env`, secretos de ECS), nunca se imprimen ni se commitean; `TEST_DATABASE_URL` solo apunta a una base de pruebas.

Un secreto vive solo en el entorno, SSM o los secretos de GitHub: nunca en un archivo, script, doc, prueba o ejemplo (una prueba que necesita algo con forma de clave lo arma en tiempo de ejecución). El censo de `packages/api/src/lib/security/known-disclosures.ts` falla con cualquier credencial nueva en el historial y GitHub bloquea el push; nunca te saltes ninguno. Si una se filtra, primero se rota y después se limpia.

## El Mac del dueño

- Excepción aprobada por el dueño (2026-12-10): el Simulador de iOS de Xcode en su Mac, para probar las apps de iOS (un runtime de iOS y un iPhone; nada más).
- Nunca instales ni arranques emuladores, AVDs, imágenes de sistema de Android ni (salvo la excepción anterior) runtimes del Simulador de iOS, ni navegadores descargados para automatizar (Playwright, Puppeteer, chrome-headless-shell), ni SDKs, toolchains, cachés o herramientas globales que la tarea no necesite y el dueño no haya aprobado. Emuladores, simuladores y navegadores automatizados corren en CI.
- Para probar una app en un dispositivo usa el Pixel 10 Pro del dueño por adb inalámbrico (`adb devices`; si no aparece, pídele que lo conecte; nunca caigas en un emulador). La web se prueba en el Chrome del Pixel por el mismo adb (depuración remota) o se pide al dueño que la mire. Sin dispositivo, di qué no se pudo verificar.
- Lo que crea una tarea (worktrees, servidores de desarrollo, directorios de build, copias de prueba, logs) se nombra, se borra al terminar y se informa.
- Los checkouts compartidos (`~/Developer/OxyHQ/{Bloom,Mention,oxy,Allo}` en `main`; Gemies, Peable y FAIRWallet en `bloom`) son espejos de solo lectura de origin: nadie edita, commitea, hace stash ni sincroniza ahí; todo el trabajo va en un worktree. Un único LaunchAgent, `scripts/update-mirrors.sh` de Bloom (se instala una vez con `bash ~/Developer/OxyHQ/Bloom/scripts/install-mirror-updater.sh`), hace fetch y fast-forward de cada uno cada minuto; un espejo con cambios locales, en otra rama o sin fast-forward posible se deja intacto y se nombra en `~/Developer/OxyHQ/MIRRORS-STUCK.txt` (lleva ese trabajo a un worktree). Por qué: agentes que editaban o sincronizaban a mano los árboles compartidos dejaban copias viejas que deshacían en silencio arreglos publicados.
- Nada de archivos: nunca guardes una rama o un worktree como bundle, parche o copia. Una rama sin fusionar o sigue siendo útil (tiene un PR) o está superada o abandonada (se borra). Por qué: los archivos se acumulaban como copias que nadie leía (25 GB).

Owner: OxyHQ. Last reviewed: 2026-11-14.
