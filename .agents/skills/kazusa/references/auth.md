# Authentication and permissions

Agreed 2026-11-06. The recorded implementation status and acceptance evidence
are below; design decisions do not establish current deployment or validation.

## Ownership boundary

Keep roles, permission enforcement, the viewer contract, and permission-aware
controls in open-source Kazusa. Keep Supabase authentication, account and world
membership storage, collaborator invitations, billing, and visitor caching/SSE
fan-out in the private OpenRP / Kazusa Cloud wrapper. One UI serves every mode.

The browser uses the Next `/kazusa/*` proxy and the plugin HTTP/SSE read model,
always same-origin. There is no direct browser-to-Gateway transport: no browser
Gateway URL or token, no query-string tokens, and no plugin CORS. Keep the
native OpenClaw Gateway private and its credential server-side; the plugin
accepts only the server's `Authorization: Bearer` header. Reuse the
trusted-proxy principle, not OpenClaw operator scopes as application roles: most
Kazusa routes use `auth: "plugin"`; some need native `auth: "gateway"` caller
authority. Preserve that distinction when consolidating route guards.

## Roles and deployment modes

| Action                                                                    | Owner | Collaborator | Visitor |
| ------------------------------------------------------------------------- | ----- | ------------ | ------- |
| Observe the world's exposed data                                          | Yes   | Yes          | Yes     |
| Chat and move their own player                                            | Yes   | Yes          | No      |
| Edit world/wiki/map, configure models/providers, control time/cast/brains | Yes   | No           | No      |
| Use the system admin agent                                                | Yes   | No           | No      |

Use a small fixed permission map, separate from feature availability
(`capabilities`). Do not add a configurable ACL engine. Collaborator play needs
request-specific player identities before it can be enabled; the demo has no
collaborator accounts.

- `local`: zero-login owner, with the desktop frontend bound to loopback. Keep
  Gateway token authentication even here. Never infer ownership from a request's
  Host, Origin, loopback proxy address, or forwarded headers. The local frontend
  still refuses non-loopback `Host` names (`localhost`, `*.localhost`,
  `127.0.0.1`, `[::1]`) on the page, proxy and host routes, so a DNS-rebound
  name cannot borrow the owner's proxy; that check only rejects, never grants.
- `public`: browsers default to visitor, with no sends, typing, movement or
  mutations. A read-only demo uses a private operator path. The optional
  desktop/tunnel owner-sign-in flow below grants owner through a signed cookie;
  it is not enabled by public mode alone.

A viewer without `play` only watches (`watchesOnly(role)` in `http/helpers.ts`):
they are an observer, whoever the operator plays. Who "you" are is the
operator's, so every route that answers it reads the role: `world` and `chats`
give `player: null` and no chats of their own, `observe/chats` lists the played
character's chats with everyone else's, and both history routes read any chat as
an observer does. A chat a person outside the world is in (`user:<id>`: only
ever the operator's console with the system agent) is never shown to a watcher:
not listed, its history refused, its messages and the attention decisions about
its lines left out of the timeline's windows themselves (`without`, so a page
still fills), and kept out of the event stream, `journal` and `player` events
included. Add a route or event that carries chat text or the player's identity
and it must do the same.

- `trusted-proxy`: the cloud wrapper authenticates the user, checks membership
  for the destination world, overwrites identity headers, and passes a
  normalized identity/role through an authenticated private connection using
  `KAZUSA_TRUSTED_PROXY_SECRET`. Missing/invalid credentials or mode fails
  closed and never falls back to owner. No Supabase SDK, passcode login, JWT
  framework, or provider registry is needed in OSS.

Local mode is a deployment choice, not a security boundary against someone
already holding the private Gateway credential. Do not publish a local-mode
frontend through a tunnel; select public mode explicitly on the public frontend.

## Enforcement

Use one method/path/permission table in `@kazusa/client`, shared by the Next
proxy and plugin route registrar. Unknown routes are denied; adding a route
requires classification. Consolidate messaging's duplicate registrar. Check
authorization before reading bodies, calling services, or starting an SSE
subscription. Authenticate delegated identity before trusting it. Keep native
Gateway authorization on routes that require caller authority.

Prefer native tools over HTTP wrappers for admin diagnostics: an HTTP route that
runs retrieval or embeddings (the removed `memory/preview`) spends provider
quota and must never be `observe`. The exceptions are voices and scene music:
`observe` routes that spend for a visitor only where the owner turned that on.

Protect all mutations, including send/typing/group membership, movement, clock,
Stop, onstage/offstage, wiki changes, map layout, profile, providers, models,
and context settings. Operational reads also need explicit classification; GET
is not automatically public. Protect `/setup`, `/setup/world`, `/reveal`, and
both methods of `/update` outside the plugin proxy. Desktop setup/reveal/update
are local-owner-only. Hosted frontends never run setup machinery (catalog,
subprocesses, local world config); their readiness comes from the Gateway. The
local page checks only that `world/openclaw.json` exists and enumerates setup
choices only when it renders the guide.

Ordinary character brain traces remain observable. The current native system
agent's trace requires `manage`, because its tool inputs and outputs can contain
administrative secrets. Check this before reading session, transcript, or
failure state, using the authenticated role passed by the shared registrar.

Keep same-origin checks for browser mutations. Deny plugin-authenticated
requests when the service credential is missing. A Gateway-authenticated route
instead relies on the Gateway's native authentication, not a missing-token
bypass masquerading as authentication.

## UI and viewer contract

Expose an uncached `GET /kazusa/access` and `useAccess()`; viewer permissions
must not be embedded into shared cacheable world snapshots. Viewer identity is
distinct from the configured in-world player. Until access is known, mutations
are disabled. The server remains authoritative after UI state becomes stale.

Visitors see a read-only indicator. Disable composers and typing, group and
movement actions, time/cast/Stop controls, map saves, wiki editing, and settings
mutations, including shortcuts and deep links. Gate action hooks as well as
controls. Preserve browsing, search, screenshots, watchlists, and browser-local
preferences. Extend registries and hooks rather than fork the UI.

## Follow-up boundaries

Before collaborators can play, replace configured-player assumptions in chat,
movement, profiles, and SSE with authenticated request identity. Keep canonical
conversation IDs and frozen audiences; do not migrate to invented `dm:*` or
`group:*` session namespaces. Never accept a sender ID from a request body.
Prevent collaborator sends and invitations to the admin agent, including group
and in-person delivery paths. Future DM privacy must cover history, previews,
timeline, and SSE together; hiding a chat row is insufficient.

Scalability is a separate, deferred PR: selected shared visitor snapshots, short
cache lifetimes, request coalescing, and an upstream SSE subscription per world
with edge fan-out and snapshot recovery. Account for periodic snapshot reads and
reconnect bursts, not just SSE connections. Preserve existing asset caching and
pagination; do not implement new caching or a relay in auth PRs.

## Validation

Enumerate mutation routes and prove visitor denial happens before side effects.
Test missing/wrong credentials, spoofed role headers, unknown modes/routes,
same-origin enforcement, standalone setup/update routes, and owner operation.
Verify SSE still connects/reconnects and denies unauthorized subscriptions. Run
plugin and web typechecks and relevant tests. Before calling the demo ready,
exercise both local owner and public visitor in a browser against the backend:
disabled controls produce no writes, manual writes fail, and reads remain live.
Record local tests separately from native Gateway and browser evidence.

## Deployment details

`npm run public` builds and serves Next with `KAZUSA_AUTH_MODE=public` and
`KAZUSA_OWNER_SIGN_IN=1`, keeping the Gateway local on loopback. Visitors stay
read-only. An owner can sign in under Settings → Connection with the Gateway
token: `POST /owner` compares it in constant time and issues `kazusa_owner`, an
issue timestamp signed with token-keyed HMAC-SHA256, HttpOnly, SameSite=Strict,
Secure under HTTPS, valid 30 days. The token itself is not stored in the cookie.
Token rotation signs out every device; `DELETE /owner` signs out that browser.
This optional desktop/tunnel flow is separate from a read-only public demo.

The signed-in desktop owner may maintain setup/start-over and app/world updates
(`requireMaintainer`, `canMaintain`); setup/start-over refuse an existing world.
`/reveal` stays loopback-local only. Cloud deployments do not gain desktop
maintenance from an owner role. Desktop update polling requires local mode.

For a trusted wrapper, run both Next and Gateway in `trusted-proxy` mode.
Require a unique `KAZUSA_TRUSTED_PROXY_SECRET` per world and authenticated
`x-kazusa-proxy-secret`; the wrapper strips client identity headers and supplies
`x-kazusa-role` (owner or visitor). Missing roles are 401. Optional
`KAZUSA_WORLD_ID` must match `x-kazusa-world-id`. Set `KAZUSA_PUBLIC_ORIGIN` for
CSRF checks through an internal Host; never trust forwarded host headers as
identity. The wrapper terminates SSE on revocation. Unknown modes fail closed
with 503. Server-only Gateway credentials are still required in every mode.

## Implementation status and acceptance

Recorded tracker from 2026-11-06 onward, consolidated 2026-11-28. These are
historical checks, not a fresh assertion that a deployment is ready. Each PR
must work with its predecessors; demo publication depends on the server and UI
acceptance milestones.

| Work                             | Recorded status               | Required behavior                                                                                                                                                                                          |
| -------------------------------- | ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PR 1, `codex/auth-server-access` | Implemented; ready for review | Shared role/route policy; guards before side effects; local/public resolution; protected setup, diagnostics and SSE.                                                                                       |
| PR 2, `codex/auth-readonly-ui`   | Implemented; ready for review | Permission-based registries and disabled mutation controls; observer features remain available; real Gateway/browser acceptance.                                                                           |
| PR 3, trusted-proxy adapter      | Implemented; ready for review | Authenticated wrapper identity, per-world boundary, HTTP/SSE, CSRF and local-host isolation; no OSS Supabase implementation.                                                                               |
| PR 4, collaborator identities    | Pending                       | Stable subject-to-player binding; request-specific messaging/movement/profile/SSE; sender spoofing and audience isolation tests; no admin-agent access. Define private-chat visibility before enabling it. |
| PR 5, visitor scaling            | Deferred                      | Measure reads/connections first; cloud caching, upstream SSE fan-out, recovery and load limits remain separate work.                                                                                       |

### Recorded evidence and review fixes

- PR 1: 19 focused files / 92 tests, plugin/web/client typechecks and targeted
  lint/format passed. Real Next 16.4.3 HTTP checks returned uncached visitor
  access and 403 on seven POST routes plus updater GET despite forged owner
  identity. That check found and fixed a `.js`/`.ts` bundling failure. The full
  suite recorded 1148 passing and seven failures reproduced on unchanged HEAD:
  two world-map fixtures, four watcher timeouts and deleted-place trip
  settlement. Native Gateway/browser acceptance was not claimed by PR 1 alone.
- Review fixes: removed the side-effecting `memory/preview` and
  `knowledge/explain` HTTP wrappers while keeping native diagnostic tools;
  protected the system-agent trace with manage; rejected DNS-rebound local Host
  names; avoided setup machinery on hosted pages; removed direct browser Gateway
  transport, token URLs, client credentials and plugin CORS.
- PR 2: `useAccess` loading/first-error fail-closed and later-error preservation
  tested (7); registry permission gates tested (4). Composers, typing, groups,
  movement, clock, Stop, cast, wiki/map editing and administrative settings
  respect permissions; observation, preferences, search and screenshots remain.
  Hooks avoid unauthorized background fetches and direct-link bypasses.
- PR 3: trusted-proxy integration tests (8), proxy tests (12), Gateway registrar
  tests (10), including a live TCP reverse proxy, SSE cancellation, world-id
  mismatch, missing roles, bypass denial and public-Origin/internal-Host CSRF.
  The tracker recorded all 116 test files passing at that stage.

Before declaring acceptance current, rerun the affected checks and actual
Gateway/Next/browser paths. Unit tests, source inspection and historical test
counts are distinct evidence. Keep cloud account/membership, invitations,
billing and scaling in the wrapper.
