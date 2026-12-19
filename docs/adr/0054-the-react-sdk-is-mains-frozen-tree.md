# 54. The Bloom SDK is the SDK; the React SDK is main's frozen tree until its hosts move

Status: Accepted

Date: 2026-12-19

Amends [ADR 0018](./0018-the-conversation-screen-is-the-sdks.md) (the conversation screen is the SDK's) for the `bloom` branch.

## Context

`packages/sdk` holds two SDKs:

- **The Bloom SDK** (`packages/sdk/bloom`, `GemiesSDK`): a `bloom.json` library of `.bloom` modules that the Bloom app
  (`packages/native`), Mention and oxy's accounts read by path. This is the SDK going forward.
- **The React SDK** (`@gemies/sdk` on npm, everything else in `packages/sdk`): raw TypeScript for React Native and Expo
  hosts. The Alia app (`OxyHQ/Alia`) consumes it from npm.

On `bloom`, the React SDK had drifted from `main` by about 75 commits (toolbar renames, compiled Bloom web views,
`*.generated.js` from `generate-bloom-views.mjs`). Those commits were written against Bloom code that was never published:

- the React kit's `@oxy.so/bloom/top-toolbar` and `@oxy.so/bloom/composer`, BottomSheet's presentation origin,
  `useMessageMediaHold`, `LineFitProvider` and others. These lived in Bloom's source from 2026-12-04 until Bloom deleted
  the React kit on 2026-12-08, still labelled 24.5.0. The newest `@oxy.so/bloom` on npm is 24.5.0, which has none of them.
- the `@oxy.so/bloom-language` runtime names that the generated views import (`m$onLongPress`, `m$textAlign`,
  `m$monospacedDigit`, `m$accessibilityHidden`, `KeyboardOverlay`, `PowerSelector`, the core `TopToolbar`, the
  `glass-presentation` entry). Neither 2.14.0 nor 2.15.0 has them, and Bloom 3.x emits DOM views only, which the React SDK
  cannot mount.

So the React SDK on `bloom` could not typecheck (52 errors) or pass its tests (12 failing files) against any published
version. It could not be pinned or published, and the React bridge is not coming back to Bloom.

## Decision

1. **On `bloom`, the React SDK is `main`'s tree, frozen**: `packages/sdk` except `packages/sdk/bloom`. That is what npm
   has (10.22.0) and what the Alia app runs. It reads the published `@oxy.so/bloom` 24.5.0 and has no generated views and no
   generation step: `generate-bloom-views.mjs`, `check:bloom-dom` and `scripts/build-bloom-views.mjs` are gone from
   `bloom`. The dropped work is kept at the tag `archive/sdk-react-bloom` (bloom at `e3379a685`), never as a branch.
2. **New `@gemies/sdk` releases keep coming from that frozen tree**, for the Alia app and any other React host, until those
   hosts move to the Bloom SDK. The owner decides when. Each release follows the usual npm rules: the version bump merges to
   `main` and CI publishes it with OIDC. Changes are fixes and contract upkeep only, with no new React UI.
3. **The Bloom SDK is the real one.** New conversation, call and composer work goes into `packages/sdk/bloom`. The React SDK
   retires when its last host has moved.
4. **The React SDK stays green on `bloom`.** `sdk-react.yml` (*React SDK (typecheck and tests)*) runs its typecheck, tests
   and entry checks on every pull request to `bloom` and on every push to `bloom`, which are the same steps `ci.yml` runs on
   `main`. A pull request that does not touch the React SDK or what it installs passes it without installing anything, so
   it can be a required check. This keeps the bloom → main cutover green.

## Consequences

- The bloom → main cutover leaves `packages/sdk` outside `packages/sdk/bloom` as it is on `main`.
- Server contracts that only the dropped React commits used still have to reach the Bloom SDK. The API already serves all
  of them on `bloom`. Follow-up work for `packages/sdk/bloom`:
  - voting in a poll (`POST /v1/conversations/:id/messages/:messageId/poll-vote`, `{ optionId | null }`);
  - sending poll, contact and location message parts (`ChatBody.bloom` sends text only, docs/native-migration.md S2);
  - reading one exchange between gemies (`GET /v1/conversations/:id?summary=1&chainId=…&exchangeLimit=…&before=…`,
    with `kind`, `chainId`, `messageCount` and `nextCursor`), and its count refreshing on `alia.agent_end` and
    `group.idle`;
  - `pairedPhones: true` in the turn body, which gives Alia the paired phone's tools.
- `packages/sdk/bloom/bloom.json` still mentions `generate-bloom-views.mjs` in a comment. It is fixed with the next Bloom
  SDK change.

## Alternatives considered

- **Pin the React kit and bloom-language the views were built with.** This was not possible, because those versions were
  never published.
- **Have Bloom publish a frozen legacy release from before the React kit was deleted** (e.g. 24.6.0 and language 2.16 on a
  maintenance tag). Rejected: it means work and a release in Bloom for a runtime it retired, which is close to bringing the
  React bridge back.
- **Port bloom's React SDK onto 24.5.0 and language 2.14 by hand.** Rejected: about 30 files would change, including the
  frozen generated views edited by hand, and features would be lost, all for an SDK that is retiring.
