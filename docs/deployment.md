# Deployment

The API deploys to AWS ECS Fargate in `us-west-2`, behind the shared Oxy ALB, from the
`linux/arm64` Dockerfile in `packages/api/`. `.github/workflows/deploy-aws.yml` builds,
pushes to ECR and rolls the service out once CI has passed on a push to `main`
(`workflow_run`, never in parallel with CI), authenticating with OIDC — there are no AWS
keys in this repository. Its `scope` job releases only main's current head, and only when
something other than Markdown or `docs/` changed since the last release;
`deploy-integrations.yml`, `deploy-frontends.yml` and `deploy-web.yml` follow the same pattern with
their own path scopes (`.github/scripts/deploy-scope.sh`). `workflow_dispatch` releases main's head
on demand, and still requires CI to have succeeded for it.

Infrastructure — the task definition, the ALB, the target group, ECR, IAM and the SSM
parameter tree — is owned by `oxy-infra`, not by this repository. What lives here is the
image and the environment contract below. Runtime secret values live only in SSM (see
[Secrets](#secrets)).

**Runtime: Bun.** The image's runtime stage is `oven/bun:1.4.3-slim` (Debian), the same
pinned image the dependencies are installed with, and its CMD is
`bun packages/api/dist/index.js`. Every one-shot that overrides the command names `bun`
too: the pre-rollout migrator (`MIGRATION_RUNTIME: bun` in `deploy-aws.yml`, read by
`.github/scripts/deploy-ecs-image.sh`, whose default stays `node` for
`packages/integrations`, still on Node), the post-rollout migrator and seeder, and the
production chat canary. CI's `API image (Bun runtime)` job
boots the built arm64 image against Postgres (`.github/scripts/smoke-api-image.sh`), and
`src/__tests__/dockerfileRuntime.test.ts` holds the Dockerfile and those commands
together. To return to Node, revert the change that made the switch: it moved the
Dockerfile and every one of those commands at once, and they must stay together. The
GemiesOS's control API (`packages/gemies-os/Dockerfile`) runs on Bun the
same way; its workspace image (actors' computers and the browser worker) stays on Node.
## Reviewed image without a deployment

After its smoke test, CI retains `api-image-arm64-<run-id>-<attempt>` for three
days. It contains the OCI archive, its SHA-256 and `provenance.json`: the tested
checkout, reviewed PR head, identical Git trees, platform manifest and configuration
digests. The archive must contain the same configuration that passed the smoke.
The job has no AWS credentials and neither pushes to ECR nor deploys. A reviewed
operator can copy that immutable archive to a unique candidate tag; this does not
replace the release gates, migrations, or an explicit rollout decision. If main
has changed the PR merge tree, rebase and rerun CI before using the artifact.

## Preconditions

- **PostgreSQL, reachable.** `DATABASE_URL` is required. `packages/api/src/index.ts:411`
  calls `connectPostgresOrExit()` before the server listens; without it the process exits.
- **Oxy identity service reachable** at `OXY_API_URL` for token verification.
- **Redis or Valkey, required in production** (the API refuses to boot without `REDIS_URL` when `NODE_ENV=production`; `lib/boot-guards.ts`). Without `REDIS_URL` in development, BullMQ tasks run inline and rate
  limiting fails open. When Redis is down in production, authenticated routes fail open (credits are the spend ceiling) and the public share-link route degrades to a bounded per-instance limit (`onUnavailable` in `lib/sliding-window-limiter.ts`).

PostgreSQL is the only database precondition. See *Database* below.
- **Object storage, required for uploads.** S3 or a compatible endpoint.

## Database

**PostgreSQL** is the primary store: 80 tables under `packages/api/src/db/schema/`,
migrated by `packages/api/src/db/migrate.ts`, which requires an explicit
`--target-database` and honours `pre` / `post` phase markers. The deploy workflow runs the
migration; a zero-capacity deploy exits before the post-migration step, so a `post`
migration does not land on one.

PostgreSQL is the only store this service opens.
`packages/api/src/db/__tests__/bootWiring.test.ts` pins the boot wiring: the boot
guards run before the socket opens, and the expiry sweeper and background services
start unconditionally.

The `integrations` service is a separate process with its own manifest.

## Environment

The environment holds real secrets and per-environment endpoints, and nothing else
(`packages/api/.env.example` is the full contract). Limits, timeouts, switches, rollout gates
and canary ids are constants in the source, so a deploy changes them and a review sees them; do
not add a variable for a tunable. The minimum for a production API:

```bash
PORT=3001
NODE_ENV=production
WEB_URL=https://alia.onl
API_BASE_URL=https://api.gemies.ai
OXY_API_URL=https://api.oxy.so
DATABASE_URL=<postgres-connection-string>
```

**Both services use attested workload identity.** The API and
`alia-integrations` exchange their temporary ECS task credentials for short-lived
Oxy service tokens. They use different registered workloads with explicit
environment and recipient binding; new producers use neither an Oxy client key
nor an internal shared secret. Phase B temporarily retains the existing secret
readers for drained-in-order A2 callers (see `process-reader-transition.md`). Local development uses the shared server-only AWS credential
provider with a temporary IAM/SSO development role registered in Oxy. A role's
environment comes from the server-owned binding, never a caller assertion.

Because a release renders from the task definition the service is already
RUNNING, removing the pair took an explicit entry in each lane's
`TASK_SECRET_REMOVALS_JSON`: deleting the lines that supplied it would have left
it inherited on every future revision. `alia-integrations` never had such a line
to delete — its pair comes from the task definition oxy-infra registered — which
is precisely why the removal list is the only lever there.

Alia's identity to Oxy is not an upstream provider credential either way.
Provider keys are absent from this contract and remain only in Kaana's
PostgreSQL/KMS custody.

The API's public origin is ONE variable, `API_BASE_URL` = `https://api.gemies.ai`. Terraform
declares it for both services, and `deploy-aws.yml` (the API) and `deploy-integrations.yml`
re-assert it through `TASK_ENV_OVERRIDES_JSON` on every runnable revision. The split is required
because the existing ECS services ignore Terraform task-definition changes. Connector OAuth
callbacks, Telegram webhooks (re-registered at startup, so a new origin heals them) and links are
built from it, so it may not fall back to loopback in production. `api.alia.onl` still answers
through the load balancer while it is retired, but nothing is derived from it.

`PORT` has no correct default to rely on: `packages/api/src/index.ts:93` falls back to
`4150`, while the container's health check and `EXPOSE` use `3001`
(`packages/api/Dockerfile:125`). Set it explicitly.

Recommended, each disabling a feature when absent rather than blocking boot:

```bash
REDIS_URL=rediss://...                 # BullMQ, rate limiting, Socket.IO adapter
TOKEN_ENCRYPTION_KEY=<32-byte hex>     # see below — a write that needs it throws without it
INTEGRATIONS_URL=https://...           # MCP tools and channel proxy
GEMIES_OS_URL=http://computer.alia.internal.oxy.so:8080  # agents' computer (no secret: workload identity)
GEMIES_OS_INSTANCE_ID=i-...     # lets the API wake the host when it has stopped itself
```

GemiesOS (`packages/gemies-os`) is not part of the API's
ECS service: it is one EC2 Spot instance (Fargate cannot run Docker or gVisor),
provisioned by `OxyHQ/oxy-infra` (`terraform-uswest2/gemies-os.tf`, runbook
`docs/runbooks/47-gemies-os.md`). Its two images (the control API and the
workspace/browser image, the `host` and `workspace` targets of
`packages/gemies-os/Dockerfile`) are released by `.github/workflows/deploy-gemies-os.yml`,
`workflow_dispatch` only: it pushes them, records their digests in SSM and restarts the
host's unit over SSM Run Command. A change under `packages/gemies-os` or
`packages/gemies-os-protocol` is not in production until that workflow runs. Without `GEMIES_OS_URL` the API simply builds
no `computer` tools ([actors](./actors.mdx#the-agents-computer)).

**Oxy Files** ([Alia on Oxy Files](./oxy-files.md)): `OXY_FILES_WEBHOOK_SECRET`
(SSM `/oxy/alia/OXY_FILES_WEBHOOK_SECRET`, bound in the API task definition) is the `whsec_…`
secret Oxy shows once when the file-events endpoint `https://api.gemies.ai/webhooks/oxy-files`
is registered (every registration issues a new one); without it the route answers only the registration challenge (404 to everything else). Private content (library,
spoken clips, skill files) always goes to Oxy first — there is no switch — and
the backfill (`dist/scripts/migrate-to-oxy-files.js`) runs as an ECS one-shot.
Alia's Oxy application needs `files:app:write`, `files:app:delete`,
`files:references:write`, `files:read`, `files:linked:read` and
`files:user-media:write` (staff-granted).
`AWS_S3_BUCKET` stays until the bucket's retirement gate is met.

### `TOKEN_ENCRYPTION_KEY` is listed above but a write that needs it throws

It is in the recommended block because its absence does not block boot. It does
not degrade a feature, though: it **throws**.

`encryptedText` (`db/schema/columns.ts`) applies `encrypt` to every write drizzle
builds, and `crypto-utils.ts` throws when the key is absent or is not 64 hex
characters. The column that uses it is `bots.bot_token` — named rather than
counted, so the list cannot drift from a number beside it. Without the key, the
write that sets it answers a sanitized 500 that names nothing — **an operator
reading it has no reason to suspect a missing variable.**

**Rotating the key breaks what was written under the old one**: the read fails
rather than returning a wrong value.

It must also be the **same value** in the API and the integrations service:
encrypted tokens are written by one process and read by the other.

### Variables that must remain absent

`GATEWAY_API_URL` and every upstream-provider key variable must be unset. The
hosted runtime has one inference boundary, Kaana, and boot guards reject a task
that combines it with a direct-provider route. Provider credentials live only in
Kaana's encrypted database; they never live in Alia's environment or SSM tree.

### Hosted inference through Oxy

The configuration is all-or-nothing. There is no enable flag and no direct
provider or direct-Kaana fallback. Alia uses the published `OxyInferenceClient`;
Oxy derives principal IDs and authorised routes from the service token before
calling Kaana.

```bash
OXY_API_URL=https://api.oxy.so
```

The deployed process obtains temporary credentials from its task role. For
local development, use `AWS_PROFILE` with an authenticated IAM/SSO development
role through `createAwsWorkloadCredentialProvider()`; Oxy must have a live
binding for that exact role and development environment. Do not substitute a
customer API key. Boot checks the configured Oxy origin; the exchange validates
the role and live binding when a request is made. A healthy process alone is
not evidence that the workload can authenticate.

`OXY_API_URL` is pinned to `https://api.oxy.so` in deployed environments. Local
development may use loopback. Paths, query strings, embedded credentials,
scheme downgrades and near-miss origins are rejected. Alia does not configure a
Kaana URL, signing key, account/application/credential IDs or route list.

Own service callers do not request scopes. External API keys and external OAuth
connections retain their scoped authority; they are not a development fallback
for Alia's workload.

Merging this configuration does not prove production cutover. The rollout must
still verify the deployed Alia task revision, Oxy route and Kaana health, and
must census the live task definition for retired provider variables and direct
Kaana signing material.

Agents no longer store routing-profile IDs, so the former
`check-agent-routing-profile-readiness` gate has nothing to check: an agent or
thread stores a real `<publisher>/<model>` or `NULL`, and a model the catalogue
no longer carries falls back to the default at run time
([ADR 0012](./adr/0012-alia-uses-real-models.md)). What must be true before a
rollout is that Oxy returns a non-empty catalogue to the Alia application
(`GET /catalogue` lists at least one model).

### Secrets

SSM Parameter Store is the ONE source of every runtime secret: `/oxy/alia/<NAME>` and
`/oxy/alia-integrations/<NAME>` (`SecureString`), plus the oxy-infra-owned
`/oxy/_shared/*`. ECS injects them at task launch. GitHub holds none of them, and no
workflow writes one: `packages/api/src/db/__tests__/deployWorkflow.test.ts` fails if a
workflow writes a secret to SSM or reads a repo secret other than the job token and the
Cloudflare credentials `deploy-frontends.yml` spends. Until 2026-10-10 the API and
integrations deploys copied GitHub repo secrets into SSM on every run.

```bash
# set or rotate (the owner, never a workflow)
aws ssm put-parameter --profile oxy --region us-west-2 --type SecureString \
  --overwrite --name /oxy/alia/VAPID_PRIVATE_KEY --value '…'
# then roll the service so new tasks read it
aws ecs update-service --profile oxy --region us-west-2 --cluster oxy-cluster \
  --service alia --force-new-deployment
```

A NEW secret is written to SSM FIRST and only then bound in the task definition: a task
naming a parameter that does not exist registers fine and then cannot start. The full
procedure is oxy-infra `docs/runbooks/46-app-secrets-in-ssm.md`.

`GITHUB_TOKEN` (optional, a read-only fine-grained token for public repositories) is read
by the skill registry sync and skill imports (`lib/skills/github.ts`). Without it GitHub
allows 60 requests an hour per shared egress address; the sync copes anyway (stored ETags
in `skill_registry_sync_state`, 304 for an unchanged repository, `Retry-After` honoured,
last good catalogue kept), but a token is the fix for the quota itself. It does not exist
in `/oxy/alia/` today: the owner creates the parameter first, then binds it in the task
definition, per the order above.

`/oxy/alia/TOKEN_ENCRYPTION_KEY` is shared by the API and integrations, so
rotation must re-encrypt stored rows and roll both processes. Authentication
between those processes uses the shared `@gemies/server/internal` workload
transport with the exact receiving process identity. `SERVICE_SECRET`,
`INTEGRATIONS_SECRET` and the retired Oxy key pair are explicitly removed through
`TASK_SECRET_REMOVALS_JSON`; merely deleting an input would leave a live inherited
secret in place. The phase-C release is allowed only after both phase-B processes
are verified live and their previous tasks have drained. Remove the corresponding
SSM parameters only after the coordinated rollout and live readback prove that
no task still uses them.

Own tool access comes from Gemies' declared first-party authority (Oxy ADR 0066:
the person and the account, no session or task), plus live account/resource checks. Workload scopes do not enable own app tools.

## Startup behaviour

On boot, in this order (`packages/api/src/index.ts`, from `connectPostgresOrExit()` to the
end of the `server.listen` callback — named rather than cited by line, because a line
number in a document drifts with every edit above it):

1. Connect to PostgreSQL, or exit.
2. Check the complete Oxy inference SDK configuration, or exit — see *Hosted
   inference through Oxy* above. There is no partial/direct-provider mode.
3. Start listening. Nothing below blocks the listener.
4. Start the expiry sweeper, which deletes rows whose retention has passed. It depends only
   on PostgreSQL.
5. Start the background services — the trigger engine, the moderation-outbox dispatcher,
   and both queues — unconditionally. Each one self-gates on the dependency it actually
   reads.
6. Check Redis connectivity asynchronously; without `REDIS_URL`, rate limiting
   is disabled and the service records that state without inventing another
   inference path.

## Health checks

| Route | Answers | Use it for |
|---|---|---|
| `GET /health/live` | "Is this process running." Consults no dependency | Liveness probe |
| `GET /health/ready` | "Can this task serve traffic." Runs `select 1` against PostgreSQL | Readiness probe, and the ALB target group |
| `GET /health` | Detailed snapshot, cached 10s | Operators |

A liveness probe that fails on a database blip gets the task killed and replaced, which is
the worst response to a brief outage — that is why `/health/live` is unconditional.

`packages/api/src/routes/health.ts:28` records that the `oxy-alia` target group
health-checks `/health/live`, so a task whose database is unreachable is still marked
healthy and still receives traffic. Moving the target group to `/health/ready` is an
`oxy-infra` change and must happen before this service is scaled up again.

## Post-deploy validation

1. `GET /health/ready` returns ready.
2. `GET /catalogue` lists real `<publisher>/<model>` entries with a
   `defaultModelId`, and a chat stream works on `POST /v1/chat/completions`
   without a `model`.
3. `GET /v1/models` returns the same models in the OpenAI-compatible shape.
4. Automation create and manual run work via `/automations`.
5. `POST /webhooks/oxy` accepts a normalized event from an authorized Oxy service and
   deduplicates on `(appId, eventId)`; `POST /webhooks/oxy/:serviceId` returns `410`.
6. The two removed model-resolution endpoints return `410`: `/v1/resolve-model`,
   `/v1/report-usage`. The retired `alia_sk_*` key routers are gone and answer `404`.

## Rollback

- Roll the ECS service back to the previous task definition revision. Across the
  2026-10 Node-to-Bun switch this is safe in both directions for the service itself:
  each revision carries its own image and CMD. The live-image one-shot
  (`production-chat-canary.yml`) names `bun`, so
  against a pre-switch Node revision its task fails to start until a Bun image serves. A revision that was
  registered but never rolled out is invisible to the next deploy, which derives its
  revision from the one the service is running.
- For runtime actions rather than deploys, `R1` writes leave a `rollback_records` row with
  an expiry window.

## Operational notes

- Keep logs sanitized on customer-facing surfaces. `sanitizeMessage()` is the chokepoint.
- Do not expose upstream routing detail in product responses. Kaana owns provider
  deployment, retry and health telemetry; Alia logs only the Kaana request/result
  identifiers needed to correlate a product failure.
- Each successfully delivered, non-cancelled hosted turn emits exactly
  `Alia functional turn completed` with no attached request, account, model or provider
  fields. Failed turns and a `ServerResponse` that closes before `writableEnded` emit no
  success marker; a normal response close does not masquerade as cancellation. The public status alarm combines
  that positive marker with the existing capability-loading and Kaana-inference failure
  chokepoints. It creates no synthetic inference: silence is unknown, never success.

### The effect outbox (`EFFECT_OUTBOX_ENABLED`, off by default)

ADR 0049. Command receipts are always on: a retried turn start or `POST /agents` with the same
client id returns the original result. The transactional effect outbox is not. It is a code default,
`EFFECT_OUTBOX_ENABLED` in `packages/api/src/lib/effects/config.ts` (not an environment variable),
and it is `false`: a finished turn settles its credits and sends its notification inline, as before.
To turn it on, change that constant in a PR and let it deploy:

1. The image carrying migration `0192` must already be live; every task runs the worker,
   which is harmless with no rows.
2. After the flip, watch `Effect outbox batch complete` and `Effect dead-lettered` in the logs;
   `effect_outbox` rows with `status = 'done'` are the proof. With it on,
   `alia_usage.credits_remaining` is `null`: the balance arrives in the credits-changed event once
   the worker settles.
3. A `dead_letter` row is an effect that will not happen without a person: read its `last_error`,
   fix the cause, and set `status = 'pending', attempts = 0, available_at = now()` to run it again.

Flipping it back is safe at any time: the worker keeps draining rows already written.

### Auditing a change to plan configuration

Alia keeps no model configuration: models come from Oxy's catalogue and
`plans.model_ids` is dropped (ADR 0012). Every write to `plans` emits a structured record on the `config-audit`
subsystem, from inside the repository function rather than from a caller — so any future
caller is audited without being changed
(`packages/api/src/lib/security/config-audit.ts`). In CloudWatch:

```
{ $.subsystem = "config-audit" && $.event = "config.change" }
```

Each record carries `resource`, `action`, `target`, `actor`, `before`, `after` and `at`.
It deliberately carries no prompt, response content or credential. Alia has no hosted
provider-key writer to audit; Kaana owns that administrative trail.


### Clarity client and catalogue contracts

Alia uses `clarityForOxyService` from `@clarity.surf/sdk/server` (SDK 0.10 or
later). The product SDK supplies Clarity's canonical audience and delegates
minting, refresh and origin protection to the shared Oxy service transport.
The endpoint is a code constant (`lib/clarity-client.ts`); it does not select the
audience or provide a credential. The client is disposed during graceful shutdown.
Deploy the matching Clarity receiver before activating this producer.

Oxy contracts 6 validates catalogue actor declarations directly. Alia no longer
strips and restores actor fields for pre-4.11 contracts. The registered catalogue
and its digest remain intact; requester and bot accounts stay separate.


## The app on the `bloom` branch

On `bloom` the only Gemies frontend is the Bloom app (`packages/native`, id `ai.gemies.app`): `bloom build
android` writes a Compose/Gradle project from its `.bloom` sources and `bloom build web --renderer dom`
compiles the same sources to the web ([native-migration](./native-migration.md)). The Expo app, its
Android release (`android-release.yml`), its OTA (`publish-update.yml`) and its web Worker on `gemies.ai`
are released from `main` only, until `bloom` is merged.

- **Web**: two Workers built from the same `packages/native`. Every push to `bloom` deploys the beta,
  `gemies-web` on `beta.gemies.ai` (`deploy-web-beta.yml`, `deploy/web/wrangler.toml`). `deploy-web.yml`
  releases production, `gemies-web-production` on `gemies.ai` (`deploy/web/wrangler.production.toml`), from
  `main` only and only while `vars.BLOOM_WEB_DEPLOY` is `true` (see below). `deploy-frontends.yml` (the
  Expo web on `gemies-app`) has nothing left to build on this branch.
- **Android**: `android-release.yml` releases `ai.gemies.app` through oxy's reusable workflow (`builder: bloom-native`, Bloom
  and oxy at `packages/native/pins/`, built and signed on seldon) to Play's production track (a dispatch can pick `internal`),
  tagged
  `android-native-v<version>`. It runs from `main` only, so it starts with the `bloom` → `main` merge. At most one automatic
  release a day (a push to the app's paths or the daily cron, held until 24 h after the last tag), and a dispatch for an urgent
  one (or `halt` for an emergency). The first release (2.0.0, above every versionCode the Expo app put on Play) is dispatched by
  hand at the cutover; after it nobody bumps the version.

### La web Bloom en gemies.ai

El Worker es el de Bloom (ADR 0013 de Bloom), escrito por `bloom build web`; nada de Worker a mano. Lo que
`gemies.ai` respondía con el Worker de la app Expo (`main`, `packages/app/worker/`) lo da así:

- **Archivos del sitio**: `packages/native/public/`, que la build copia tal cual: `robots.txt`, `sitemap.xml`,
  `llms.txt`, el `manifest.json` antiguo con sus iconos (`icon-192.png`, `icon-512.png` y las maskable; la
  página enlaza el `manifest.webmanifest` que escribe Bloom). `og-image.jpg`,
  `apple-touch-icon.png` y `favicon.ico` los escribe la build desde `bloom.json` (`socialImage`, `icon`). Los
  vídeos de `welcome/` no se portan: la app Bloom no los usa.
- **Los worklets de voz** (`VOICE_WORKLETS_URL` de `@gemies/sdk`, que otras apps cargan desde `gemies.ai`):
  `deploy/web/build.sh` los copia de su única fuente, `packages/sdk/worklets/voice-processors.js`, a
  `sdk/voice-worklets/<VOICE_WORKLETS_REVISION>.js` de la build (falla si el hash no coincide); no hay copia
  en la app. `web.headers` de `bloom.json` les da CORS abierto y un año `immutable` (el Worker de Bloom las añade
  a cada archivo de la build en esa ruta, con 2xx o 304). Hoy hay una sola revisión; al cambiar los worklets
  hay que seguir sirviendo la que nombran los SDK anteriores (`deploy/web/site.test.mjs`).
- **Legales**: `web.redirects` de `bloom.json`, 301 de `/terms` y `/privacy` (con o sin barra) a oxy.so.
- **SEO por página**: `web.documents` de `bloom.json` nombra la API (`https://api.gemies.ai`, host `gemies.ai`)
  como origen de documentos. El Worker le pide cada dirección que no es un archivo de la build con
  `X-Bloom-Document: parts` y mezcla su respuesta en la página (`packages/api/src/routes/webDocuments.ts` en
  `main`): título, descripción, canonical, Open Graph y JSON-LD de `/`, `/agents`, `/skills`, `/subscribe`, de
  un gemie público (`/@handle`, `/@handle/details`, `/agents/<id>` con `noindex`), de una skill pública y de un
  enlace compartido vivo (`noindex`); `noindex, nofollow` en las pantallas con sesión (`/c/<id>`, `/settings…`,
  `/connectors`, `/notifications`, `/gemies`). Lo que ve una persona es siempre la app; el `body` del origen
  solo lo ve quien no ejecuta scripts.
- **404 reales**: los da el Worker con las rutas de `packages/native/app` (`noindex`), y el origen con su estado:
  un gemie, una skill o un enlace que no existe, una dirección de un segmento sin `@` (`/pepe`) y cualquier otra
  dirección desconocida son 404 aunque una ruta de la app la reclame; `noindex, nofollow` en todo `beta.`. Un
  archivo que la build no tiene (`/icon-9.png`) pedido por una imagen, un script o un fetch es un 404 de texto sin
  caché; una navegación a él, la página 404 de la app.
- **`www.gemies.ai`**: `web.hostRedirects` de `bloom.json`, 301 al apex con ruta y query (308 si no es GET/HEAD),
  como el Worker de Expo. Es un dominio más del Worker de producción (`wrangler.production.toml`).

Pruebas: `deploy/web/site.test.mjs` (`node --test`, tras `deploy/web/build.sh`) corre el Worker construido con
la build como assets; `deploy/web/verify.sh <host>` comprueba un despliegue con curl (`ORIGIN=http://127.0.0.1:<port>`
para `wrangler dev`). `.github/scripts/check-frontend-worker-targets.mjs` impide que `deploy-web-beta.yml` toque
otro Worker que `gemies-web` ni otro host que `beta.gemies.ai`, y que `deploy-web.yml` despliegue sin el
interruptor o desde otra rama que `main`.

El paso a producción (sin hacer; lo autoriza el coordinador): fusionar `bloom` en `main` y poner
`vars.BLOOM_WEB_DEPLOY` a `true`. El primer `deploy-web.yml` toma los dominios `gemies.ai` y `www.gemies.ai` de
`gemies-app`. Marcha atrás: volver a desplegar `gemies-app` desde el último commit Expo de `main`.

The Oxy packages stay current through `oxy-autobump.yml` (daily, one
`autobump/oxy-packages` PR that auto-merges when CI is green) and
`automerge-first-party.yml` (auto-merge for Dependabot's `oxy-platform` group).

## Avatares: nada que publicar

Desde Bloom 17.22 los avatares se dibujan como SVG en web y nativo: ya no hay un runtime 3D que
servir ni publicar. Se retiró todo lo que lo hacía: el script `setup-character-runtime`, el
directorio `public/bloom-character/`, la publicación de releases inmutables a R2
(`publish-avatar-runtime.mjs`, el binding `AVATAR_RUNTIME_RELEASES` y las credenciales
`AVATAR_R2_ACCESS_KEY_ID` y `AVATAR_R2_SECRET_ACCESS_KEY` del workflow), la verificación
posterior al despliegue y las rutas `/bloom-character/` del Worker de `alia.onl`.

Los worklets de voz que cargan las apps que incrustan `@gemies/sdk` (`VOICE_WORKLETS_URL`,
`/sdk/voice-worklets/`, CORS abierto) los copia a la web Bloom `deploy/web/build.sh` desde `packages/sdk`, con
`web.headers` de `bloom.json` ([La web Bloom en gemies.ai](#la-web-bloom-en-gemiesai)).

El bucket `alia-avatar-runtime` de R2 no se borra desde aquí: ya no está enlazado al Worker, pero
conserva las releases publicadas. Un binario nativo antiguo, compilado con un Bloom anterior a
17.22, que pida `https://alia.onl/bloom-character/releases/<revision>/runtime.mjs` recibe ahora la
aplicación (404 sin caché) y no dibuja su avatar. Los secretos de CI del uploader pueden revocarse
en GitHub y Cloudflare cuando se confirme que ningún binario antiguo sigue en circulación.
