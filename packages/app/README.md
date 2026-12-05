# Alia App

Expo app for web, iOS, and Android.

## Current Focus

- Unified streaming chat client for the shared autonomy runtime.
- Automations UI (backed by `/automations`).
- Agent activity in real time. No agent asks for approval (ADR 0020 §3).
- Memory, settings, billing, and organization features.

## Key Runtime Integrations

### Chat Streaming

`useStreamingChat` consumes named SSE events from `/alia/chat`, Alia's product
runtime (`/v1/chat/completions` is the same handler, kept for other callers):

- `alia.reasoning`
- `alia.tool_result`
- `alia.plan_preview`
- `alia.agent_start` / `alia.agent_delta` / `alia.agent_tool` / `alia.agent_end`
- `alia.host_action`
- `alia.research_progress`
- `alia.model_switch`
- `alia.agent_turn`
- `alia.title`

All payloads include `eventVersion: 1`.

### Agent Activity

`agent-panel` + `use-agent-activity` show a run's steps, plan and sources as
they happen. There is no approval card: an agent's configuration is its
permission, enforced by Oxy per call.

### Automations UI

`app/(app)/automations.tsx` reads and writes the normalized `/automations` API.

## Main Routes

- `app/(app)/(own-toolbar)/(tabs)/index.tsx` - entry chat
- `app/(app)/(own-toolbar)/c/[id]/index.tsx` - conversation view
- `app/(app)/(own-toolbar)/[username]/index.tsx`, `agents/[id].tsx` - an agent's thread (or a person's profile)
- `app/(app)/agents.tsx` - agent directory

A screen that draws its own frame and top toolbar (a chat, the agent editor's screen) lives in the
`(own-toolbar)` route group, which adds nothing to its URL; the layout gives every other screen the
shell's container and top toolbar. `app/(app)/__tests__/one-toolbar.test.ts` fails when a file is on the
wrong side.
- `app/(app)/automations.tsx` - automation list and controls
- `app/(app)/(own-toolbar)/(tabs)/notifications.tsx` - notification feed
- `app/(app)/settings/*` - settings area

## Development

```bash
# from repo root
bun run dev:app

# from packages/app
bun run start
```

Platform targets:

```bash
bun run web
bun run ios
bun run android
```

The Android build compiles the composer's suggestion list from `../sdk/bloom/Sources` into a
Compose view. Gradle caches the matching `bloomc` and `bloom-native` binaries. A first build
needs Internet access to build that pinned pair. To use a local compiler checkout, set both
`BLOOMC` and `BLOOM_NATIVE` to its binaries. Subsequent builds reuse the compiler cache.


### Run the native Alia preview on a Pixel

From `packages/app`, generate the development workspace if it is missing. The
preview uses Gemies' native Android host, compiles its Bloom Compose views and
bundles the fixture routes into a separately installable app named **Gemies · Alia**.

```sh
test -d android || APP_VARIANT=development bunx expo prebuild --platform android
cd android
APP_VARIANT=development NODE_ENV=production EXPO_PUBLIC_ALIA_FIXTURES=1 ./gradlew \
  -I ../fixtures/android/local-preview/preview.init.gradle \
  -PgemiesAliaPreview=true -PreactNativeArchitectures=arm64-v8a :app:installAliaPreview
adb shell am start -W -a android.intent.action.VIEW \
  -d 'gemies://__fixtures/alia' -p ai.gemies.app.dev.aliapreview
```

Use `:app:assembleAliaPreview` to build the APK without installing it. The
package is `ai.gemies.app.aliapreview` if the existing Android workspace uses the
production app ID. The same preview can open other fixture URLs through the `gemies://__fixtures/`
route prefix. The existing `:app:assembleLocalPreview` task uses the regular
Gemies app entry.


## API Config

Configured in `packages/app/src/shared/platform/config.ts`.

Expected production API:

- `https://api.gemies.ai`

## Notes

- Public hosted selection uses Kaana routing-profile IDs only.
