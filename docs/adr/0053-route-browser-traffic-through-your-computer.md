# 53. A person can route their gemies' browser through their own computer

Status: Accepted

Date: 2026-12-04

## Context

A gemie's browser leaves from GemiesOS, in a datacenter, and some sites refuse datacenter addresses.
A person already has a computer connected to Gemies by an outbound socket
([ADR 0038](./0038-external-agents-connect-with-their-own-credential.md),
[0043](./0043-external-agents-are-machines-with-sessions.md)). Carrying the browser's connections
over it is, without care, an open proxy into someone's home network.

Constraints that shape it: the API runs two to four instances and only one holds a computer's socket;
the browser's only way out is a validating egress proxy on an internal Docker network
(`browser-isolation.ts`); the browser is one Chromium shared by every actor's context.

## Decision

1. **Off for everybody; a switch per computer, and a yes on the computer.** The person switches it on
   in Settings for one computer after reading what it does, which records the wording's version and
   time (`external_computer_egress`, one active computer per person, enforced by a unique index). The
   computer allows it itself (`gemies connect <code> --cli network`, or `gemies egress on`), asked in
   plain words and recorded with version and time in its own state. The daemon dials nothing unless
   both say yes. A computer is a pairing (`machine_id`, or the link). Pairing again drops both yeses.
2. **Only the person's own gemie working for them.** `browserEgressUser` routes a browser only when
   the agent's owner is the person it works for. Somebody else's gemie used by that person is not
   routed, and nobody else's browser can name the computer: the API attaches a tunnel only when the
   requesting user is the link's owner.
3. **A tunnel belongs to one browser session.** The API mints a session id and a 256-bit secret when a
   routed browser opens. GemiesOS registers them for one actor. A second proxy (`egress-tunnel.ts`,
   :3129) requires them, has no way out of its own (with no tunnel it refuses) and is reachable only
   on the browser's internal network. That context, alone, is pointed at a loopback forwarder in the
   browser container (`route-forwarder.ts`) which adds them. Chromium never holds them: Playwright
   answers ANY authentication challenge with a context's proxy credentials, so a site replying
   `401 WWW-Authenticate: Basic` would have received them (verified against Chromium).
4. **Frames over the socket that already exists.** Path: Chromium → routed proxy (egress container) →
   hub (:3130, token made for the container's life) → control API bridge
   (`GET /v1/actors/:actor/browser/egress`, workload token) → the API instance holding the daemon's
   socket, which dials GemiesOS → binary frames on `/ws/external-agent` → the daemon → the site.
   No new public route, no listener on the person's computer, no traffic over Redis (only the
   "attach" request crosses instances). Streams have a 128 KiB credit window per direction.
5. **Fail closed; never move a session.** A session keeps its route for life. Switching off (Settings,
   `gemies egress off`, removing or re-pairing the computer, the computer going offline, either
   socket closing) closes every stream at once, and the running session then reaches nothing: it can
   be read and closed, not navigated. The next session after a switch-off goes direct. While routing
   is ON and the computer is unreachable, no browser opens. Switching on applies from the next
   browser session: `open` on an already-open direct one is refused until it is closed (navigation
   inside it keeps the route it was opened with, as the Settings copy says).

   A gemie reconnected on a machine becomes its own computer, and routing goes off on the one it
   left.

   Falling back to this host's address was rejected: a session would silently continue from an address
   the person and the site do not expect, with a signed-in cookie jar that had been used from home.
6. **The computer protects itself.** The daemon resolves each name once, refuses it if any answer is
   not public (loopback, RFC 1918, CGNAT 100.64/10, link-local and metadata, multicast, reserved,
   anything outside IPv6 global unicast, mapped addresses), refuses its own interfaces' subnets and
   its public IPv4 and IPv6 addresses (read from the API's edge, and the one the server saw), and
   connects to the checked address. Ports 80 and
   443 only. Constants: 64 streams, 600 new connections a minute, 256 MiB a stream, 2 GiB a day.
7. **The server holds its own limits and keeps an audit.** Ports, 48 streams a session, 600 opens a
   minute and 2 GiB a day per computer. `external_egress_events` records on, off (and why) and each
   session's bytes and connection count for 90 days. No destination, URL or content is stored or
   logged.

## Consequences

- Sites see the person's address, and anything the gemie does there is seen as coming from it. The
  consent text says so, including background work.
- All contexts share one Chromium. A full browser-process compromise could read another open
  context's tunnel credentials, the same trade `browser-isolation.ts` already states for profiles.
- Chromium's own certificate fetches (AIA, OCSP) are not tied to a context and still leave from the
  host. Verified with Chromium: pages, subresources, WebSockets, beacons, prefetch and WebRTC TURN
  all use the context's proxy, and a dead one is never fallen back from.
- Names resolve on the person's computer, with its resolver.
- A tunnel does not survive an API deploy or the daemon reconnecting: the browser is closed and
  opened again.
- If the edge cannot be asked for an address family, only the address the server saw is refused
  besides the private ones.
- A computer on a network that routes public addresses to private services through something other
  than its interfaces' subnets is not recognised by the address rules.
- GemiesOS ships by `deploy-gemies-os.yml` (on demand). Until it does, a routed open fails closed.

## Enforcement

`lib/external-agents/__tests__/egress-e2e.test.ts` (a real daemon, relay, bridge and routed proxy
against an IP-echo site), `egress-tunnel.test.ts` (API and GemiesOS), `browser-route.test.ts`,
`external-agents-egress.test.ts`, `externalEgress.pgdb.test.ts`, and the daemon's `filter.test.ts`,
`serving.test.ts`, `setup.test.ts` (`packages/cli`), `route-forwarder.test.ts` and
`browser-pool.test.ts` (no credential in a context).
