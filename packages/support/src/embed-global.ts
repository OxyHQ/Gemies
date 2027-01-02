import { autoInit, createOxySupport, type OxySupportApi } from './embed';

declare global {
  interface Window {
    OxySupport?: OxySupportApi;
  }
}

/**
 * The standalone build (`dist/embed.global.js`): one `<script>` tag. It defines `window.OxySupport`
 * and, when its own tag has `data-tenant`, starts the widget.
 */
const api = createOxySupport(document);
window.OxySupport = api;
autoInit(api, document, window);
