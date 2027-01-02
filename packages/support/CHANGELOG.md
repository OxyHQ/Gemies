# @oxyhq/support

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
