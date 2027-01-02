# @oxyhq/support

Customer support for Oxy products, answered by a [Gemies](https://gemies.ai) assistant with a person
one click away. One package, one configuration per tenant, two ways to add it:

- **React**: `SupportProvider`, `SupportLauncher`, `SupportWidget`, `useSupport()`.
- **Any site**: one `<script>` tag that defines `window.OxySupport`.

Both draw the same widget inside a Shadow root, so the host page's CSS never reaches it and its CSS
never reaches the page. Nothing here imports React Native, Bloom or the Gemies voice call; the chat
panel is a separate chunk that loads the first time it is opened.

## React

```tsx
import { SupportLauncher, SupportProvider, SupportWidget, useSupport } from '@oxyhq/support';

<SupportProvider
  config={{
    tenantId: 'oxy',
    locale: 'en',
    clientContext: location.pathname,
    branding: { supportEmail: 'support@oxy.so' },
    getAuthToken: () => session?.accessToken ?? null, // null: signed-out support
    onRequestSignIn: () => signIn(),
  }}
>
  <App />
  <SupportLauncher />
  <SupportWidget />
</SupportProvider>;

function ContactButton() {
  const { startConversation } = useSupport(); // also open, close, toggle, isOpen, unread
  return <button onClick={() => startConversation('I need help with billing')}>Help</button>;
}
```

`startConversation(draft)` opens the widget on a fresh conversation with `draft` in the composer. It
is not sent: the visitor sends it when they choose. An untouched conversation is kept, not reset.

`react` (18.2+ or 19) is an optional peer: only the React components need it. `@gemies/sdk` is an
optional peer for hosts that also run the Gemies SDK (`>=10.23.0`); this package does not import it.

## Script embed

```html
<script
  src="https://oxy.so/support/embed.js"
  data-tenant="oxy"
  data-locale="en"
  data-api-base="https://api.gemies.ai"
  data-support-email="support@oxy.so"
  async
></script>
```

`dist/embed.global.js` is the file to host at that URL (it is also `@oxyhq/support/embed.js`). It is
one dependency-free script, about 22 KB gzipped, all 15 languages included.

| Attribute | Config |
| --- | --- |
| `data-tenant` (required) | `tenantId` |
| `data-locale` | `locale` (default: `<html lang>`, then the browser's language) |
| `data-api-base` | `apiBaseUrl` |
| `data-support-email` | `branding.supportEmail` |
| `data-name`, `data-subtitle`, `data-accent-color`, `data-logo-url`, `data-position` | `branding.*` |
| `data-ai-notice-version` | `aiNoticeVersion` |
| `data-client-context` | `clientContext` (default: the page's path) |

From JavaScript (functions such as `getAuthToken` need it, so a signed-in host calls `init` itself):

```js
OxySupport.init({ tenantId: 'oxy', getAuthToken: () => window.__session ?? null });
OxySupport.open(); // close(), startConversation('draft'), destroy()
```

The same API as modules: `import { createOxySupport } from '@oxyhq/support/embed'`.

## Configuration

| Field | Default |
| --- | --- |
| `tenantId` | required; letters, digits, `-` and `_` |
| `apiBaseUrl` | `https://api.gemies.ai` (https only; http on localhost) |
| `branding` | `name`, `subtitle`, `accentColor` (hex), `logoUrl` (https), `position` (`bottom-right` or `bottom-left`), `supportEmail` |
| `locale` | `en`. Any BCP 47 tag; `pt-BR` is `pt`; a language we do not have is `en` |
| `clientContext` | none. What the visitor is looking at, for the assistant |
| `getAuthToken` | none. Returns the signed-in person's Oxy session token, or `null` |
| `onRequestSignIn` | none. Shows "Sign in" to signed-out visitors and calls this |
| `onHandoff` | none. Called with `{ conversationId?, reason? }` once a person was requested |
| `aiNoticeVersion` | `2027-01-v1` |

An unusable `tenantId` or `apiBaseUrl` throws (`SupportConfigError`); a malformed colour, logo or
email is dropped and the default stands.

## Transparency: talking to an AI

The widget always says it is an AI assistant (EU AI Act, Article 50): a banner in the header that
stays for the whole conversation, and the opening message. `aiNoticeVersion` names the wording the
visitor saw and goes with every request, so a tenant that changes the wording can prove which
version a conversation was shown.

## What it sends

All requests go to `apiBaseUrl`, carry `X-Support-Tenant: <tenantId>`, send no cookies, and add
`Authorization: Bearer <token>` only when `getAuthToken` returns one.

| Request | Body |
| --- | --- |
| `POST /support/chat` (SSE: OpenAI-shaped `choices[0].delta.content`, `alia.conversation`, `[DONE]`) | `tenantId`, `locale`, `aiNoticeVersion`, `messages`, `clientContext`, `sessionId`, `conversationId` |
| `POST /support/handoff` | `tenantId`, `locale`, `aiNoticeVersion`, `clientContext`, `sessionId`, `conversationId`, `email` (signed out), `reason`, `transcript` (last 30 messages) |
| `GET /support/tickets` (signed in) | none; the person's open requests, to find their way back |
| `GET /support/tickets/:id/messages?after=` | none; what the team and the visitor have written (`X-Support-Ticket-Token` for a visitor) |
| `POST /support/tickets/:id/messages` | `body`, `clientRequestId`; a follow-up to the team |
| `GET /v1/action-approvals?conversationId=` (signed in) | none; the confirm-gated drafts of the conversation |
| `POST /v1/action-approvals/:id/approve` or `/reject` (signed in) | none |

A request for a person answers with `ticketId` and, for a visitor, a `ticketToken` that is shown once
and kept in this tab's `sessionStorage` under `oxy-support:<tenant>:ticket`; the same secret arrives
in the `alia.handoff` event when the assistant opens the request itself. It is the visitor's only way
back into the conversation (a signed-in person is recognised by their account), and it is sent only
to the ticket's own routes.

There is no `model` in any request: the assistant and its power level are the tenant's, on the
server. The session id lives in `sessionStorage` (per tab and tenant); the conversation itself is
kept in memory only.

`/support/chat` and `/support/handoff` are the contract this package is written against; the
approval routes are the Gemies API's own (ADR 0044).

## Build

The package is `private`: it is never published to npm. It stays for `GET /support/embed.js`, which the
API image builds (`build:embed`), until oxy.so runs the Gemies SDK's dialog.

```sh
bun run --filter @oxyhq/support build          # dist/: ES modules, types, embed.global.js
bun run --filter @oxyhq/support check:package  # the shape of dist/, and its size budget
bun run --filter @oxyhq/support test
```
