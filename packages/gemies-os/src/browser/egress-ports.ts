/** The egress container's ports on the browser's internal network (`browser-isolation.ts`). */

/** The direct way out: a validating proxy that dials from this host. */
export const EGRESS_PORT = 3128;
/** The routed way out: a proxy that only ever goes through a session's tunnel (ADR 0053). */
export const EGRESS_ROUTED_PORT = 3129;
/** Where the control API opens a session's tunnel. */
export const EGRESS_HUB_PORT = 3130;
