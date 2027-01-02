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
one dependency-free script, about 26 KB gzipped, all 15 languages included.

| Attribute | Config |
| --- | --- |
| `data-tenant` (required) | `tenantId` |
| `data-locale` | `locale` (default: `<html lang>`, then the browser's language) |
| `data-api-base` | `apiBaseUrl` |
| `data-support-email` | `branding.supportEmail` |
| `data-name`, `data-subtitle`, `data-accent-color`, `data-logo-url`, `data-position` | `branding.*` (`name`, `accentColor` and `logoUrl` override the gemie's own, see below) |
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
| `branding` | `name`, `subtitle`, `accentColor` (hex), `logoUrl` (https), `position` (`bottom-right` or `bottom-left`), `supportEmail`. `name`, `accentColor` and `logoUrl` are optional: without them the gemie's own from the server are used |
| `locale` | `en`. Any BCP 47 tag; `pt-BR` is `pt`; a language we do not have is `en` |
| `clientContext` | none. What the visitor is looking at, for the assistant |
| `getAuthToken` | none. Returns the signed-in person's Oxy session token, or `null` |
| `onRequestSignIn` | none. Shows "Sign in" to signed-out visitors and calls this |
| `onHandoff` | none. Called with `{ conversationId?, reason? }` once a person was requested |
| `aiNoticeVersion` | `2027-01-v2` |

An unusable `tenantId` or `apiBaseUrl` throws (`SupportConfigError`); a malformed colour, logo or
email is dropped and the default stands.

## Who answers: a named gemie

The assistant is a gemie with its own name, photo and colour, and they come from the server, never
from this package. When the widget is drawn it asks, without blocking the launcher:

```
GET {apiBaseUrl}/support/identity?tenantId=oxy     (no cookies; X-Support-Tenant: oxy; CORS per tenant)
→ 200 { "tenantId": "oxy",
        "gemie": { "name": "Oxana", "avatarUrl": "https://…/oxana.png", "accentColor": "#7c3aed" },
        "verification": { "provider": "turnstile", "siteKey": "…" } | null }
```

`avatarUrl` and `accentColor` may be absent; an `avatarUrl` that is not `https:` and a colour that is
not hex are dropped. The answer is kept in memory. If the request fails, the widget works with the
localized word for "Support" as its name and no photo, and asks once more the next time it is
opened. Whatever the host sets in `branding` wins, field by field: `branding.name`,
`branding.logoUrl` and `branding.accentColor` override the server's.

The single name value is the speaker of the header (with the photo, whose `alt` is the name marked
as an AI), the launcher's label and tooltip ("Chat with Oxana, our AI assistant"), the panel's
label, the opening message, the AI banner, the label of each assistant message ("Oxana (AI)") and
the typing indicator ("Oxana is writing…"). Every message of the dictionaries can carry `{name}`;
`translate(locale, key, { name })` fills it.

## Transparency: talking to an AI

The widget always says it is an AI assistant, and which one (EU AI Act, Article 50): a banner in the
header that stays for the whole conversation ("You are talking to Oxana, an AI assistant, not a
person."), the opening message ("Hi! I'm Oxana, an AI assistant…") and the label of every assistant
message. `aiNoticeVersion` names the wording the visitor saw and goes with every request, so a tenant
that changes the wording can prove which version a conversation was shown. The wording changed with
the named assistant: the default is `2027-01-v2`.

## Signed-out visitors: the human check

A signed-in person (`getAuthToken` returns a token) never sees any of this. A visitor without one
needs a session before the first message, and gets it by passing a [Cloudflare
Turnstile](https://developers.cloudflare.com/turnstile/) check, which the identity's `verification`
announces:

1. At the visitor's **first message** (not at page load, not when the panel opens) the widget loads
   `https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit`, once per document, and
   draws an `interaction-only` widget inside the panel (the visitor sees nothing unless Cloudflare
   needs them to do something), in the widget's language and theme. The composer says "Checking that
   you are human…". The token is single use: every new session asks for a fresh one, and the widget
   is removed as soon as it has a token, or when the widget is destroyed.
2. `POST /support/session` with `{ tenantId, sessionId, locale, turnstileToken }` answers
   `{ token, expiresInSeconds }`.
3. The message goes out with `X-Support-Session: <token>`, as does every later `/support/chat` and
   `/support/handoff` of that visitor (and nothing else). The session is kept in memory only.
4. When the server answers `401 { "error": "session_required" }` (the session expired) the visitor's
   session is dropped, the check runs again and the message is sent once more, without the visitor
   noticing. A second 401 is an error like any other.

While the identity is unknown (its request failed) the first message is sent with no session: the
server decides, and its `session_required` starts the check.

**When chat cannot be had** the widget does not leave the visitor with a broken composer: it shows
"Chat is unavailable right now." and turns to the form for a person (email and "Request a person",
with the words already written as the transcript) and the tenant's `branding.supportEmail`. That is
what happens when the script cannot be loaded, when the check fails, is not passed in 20 seconds, or
the server answers `400 verification_failed` / `503 verification_unavailable`, when the identity says
`verification: null` (the server takes no signed-out chat), and when the assistant answers with an
`alia.error` frame whose code is `support_budget_exhausted` or `support_busy`. Any other error code,
and a 429, keep the ordinary error and its "Try again".

### Content-Security-Policy

A host that sets a CSP needs, besides what it already allows for `apiBaseUrl` in `connect-src`:

```
script-src  https://challenges.cloudflare.com
frame-src   https://challenges.cloudflare.com
img-src     <the origin of the gemie's avatar, e.g. https://api.gemies.ai>
```

The widget itself uses no inline script, and sets its colours through the CSSOM.

## What it sends

All requests go to `apiBaseUrl`, carry `X-Support-Tenant: <tenantId>`, send no cookies, and add
`Authorization: Bearer <token>` only when `getAuthToken` returns one. A signed-out visitor's
`/support/chat` and `/support/handoff` also carry `X-Support-Session: <token>` (see above).

| Request | Body |
| --- | --- |
| `GET /support/identity?tenantId=` | none; who answers (name, photo, colour) and the human check. No credentials |
| `POST /support/session` (signed out, when the identity announces a check) | `tenantId`, `sessionId`, `locale`, `turnstileToken` |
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

`/support/identity`, `/support/session`, `/support/chat` and `/support/handoff` are the contract this
package is written against; the approval routes are the Gemies API's own (ADR 0044).

## Build

```sh
bun run --filter @oxyhq/support build          # dist/: ES modules, types, embed.global.js
bun run --filter @oxyhq/support check:package  # what would be published, and its size budget
bun run --filter @oxyhq/support test
```
