# @oxyhq/support

## 0.3.0

The assistant has a name, and a signed-out visitor can be told apart from a bot.

- **A named gemie.** The widget asks the server who answers (`GET /support/identity`) and shows and
  speaks as that gemie: its name, photo and colour in the header, the launcher's label and tooltip,
  the opening message, the AI banner, the label of each assistant message and the typing indicator
  all come from one name value. `branding.name`, `branding.logoUrl` and `branding.accentColor` still
  override the server's. If the request fails the widget works with a generic name and asks once
  more at the next open. `translate()` fills `{name}` in any message. The name is never in this
  package.
- **Cloudflare Turnstile for signed-out visitors.** At the first message (never at page load) the
  widget loads Turnstile, draws an `interaction-only` widget in the panel, trades the token for a
  session (`POST /support/session`) and sends it as `X-Support-Session` on `/support/chat` and
  `/support/handoff`; a 401 `session_required` runs the check again and retries once. Signed-in
  people never pass a check. If the check cannot run (script blocked, failed, 20 s, the server's
  `verification_unavailable`, or no `verification` at all) or the assistant's budget is spent
  (`support_budget_exhausted`, `support_busy`), the widget says chat is unavailable and turns to the
  form for a person, with the support address in view.
- **AI disclosure names the assistant** ("You are talking to {name}, an AI assistant, not a person.").
  The wording changed, so `DEFAULT_AI_NOTICE_VERSION` is `2027-01-v2`.
- New `i18n` strings in all 15 locales: `verifying`, `chatUnavailable`. Reworded, with `{name}`:
  `launcherLabel`, `aiNoticeBanner`, `openingMessage`, `assistantName`, `typing`. Removed:
  `launcherTooltip` and `panelLabel` (the launcher's label is also its tooltip and the panel's
  label), `teamName` (`defaultName` says who a nameless team reply is from).
- `NormalizedBranding.accentColor` is optional (the host's own; the server's, then the default,
  applies without it).
- The CSP of a host needs `script-src` and `frame-src` for `https://challenges.cloudflare.com`, and
  `img-src` for the avatar's origin (see the README).
- Needs the Gemies API's `GET /support/identity` and `POST /support/session`.

## 0.2.0

A person's answer reaches the widget, and the visitor can keep writing.

- After "Talk to a person" (or when the assistant opens a request itself) the conversation becomes a
  conversation with the team: what the visitor writes goes to the team, not the assistant, and the
  team's replies appear in the conversation (polled every 15 s while open, every minute while
  closed, counted as unread). The panel says so instead of "you are talking to an AI".
- A visitor keeps the secret of their request for the tab only (`sessionStorage`); a signed-in
  person is taken back to their open request from any device. A closed request asks for a new
  conversation.
- New strings in all 15 locales (`teamName`, `ticketNotice`, `ticketClosed`).
- Needs the Gemies API of Step 3 (`GET|POST /support/tickets/:id/messages`, `GET /support/tickets`,
  `ticketToken` on the handoff answer and the `alia.handoff` event).

## 0.1.0

First release: customer support for Oxy products on Gemies, for any site.

- `SupportProvider`, `useSupport()`, `SupportLauncher` and `SupportWidget` for React
  (`@oxyhq/support`, `@oxyhq/support/react`). The chat panel loads on the first open.
- `dist/embed.global.js`, a one-line `<script>` for sites without React, and
  `@oxyhq/support/embed` for the same API as modules (`window.OxySupport`: `init`, `open`, `close`,
  `startConversation`, `destroy`). Everything is drawn inside a Shadow root.
- One configuration for many tenants (`tenantId`, `apiBaseUrl`, branding, locale, `getAuthToken`,
  `onRequestSignIn`, `onHandoff`, `aiNoticeVersion`).
- Signed-out support and, with a session token, signed-in support with confirm-gated writes
  (ADR 0044 approval cards).
- A persistent AI disclosure (EU AI Act, Article 50), in the header and as the first message, and
  `aiNoticeVersion` on every request.
- "Talk to a person": `POST /support/handoff`, with the tenant's support address as a fallback.
- All 15 Oxy site locales (`ar`, `bn`, `ca`, `de`, `en`, `es`, `fr`, `hi`, `id`, `it`, `ja`, `ko`,
  `pt`, `ru`, `zh`), right to left in Arabic.
