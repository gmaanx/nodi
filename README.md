# nodi.

Local-first, Vietnamese-first group expense sharing with VND as the default currency and an exact minimum-transfer settlement solver for small groups.

## Run locally

Requires Node.js 20 or newer.

```sh
npm install
npm start
```

Open `http://127.0.0.1:4173`. `npm start` builds the local QR dependency bundle and starts the server. Run checks with `npm test` and `npm run check`.

## Deploy to Vercel

Import the repository; `vercel.json` sets everything. It builds the static site into `dist/` (`npm run build`) and serves it without functions. `dev-server.mjs` is for local preview only. Add new browser files to the list in `build-static.mjs`.

## Current deployment boundary

This implementation stores lobby data and its anonymous guest identifier in the browser's local storage. It supports one-device operation and same-origin tab refreshes only. It does **not** provide cross-device room discovery, server-side access control, real multi-user realtime, durable cloud backups, or server-side rate limits. Invitation URLs and room codes are generated locally, so they must not be treated as secure server-authorized invitations. Do not deploy this build as a shared public service or use it for sensitive financial records.

For production multi-user operation, configure a backend (for example Supabase Anonymous Auth + Postgres + Realtime) with migrations and row-level security. Enforce membership, host roles, invitation revocation, rate limits, lobby transitions, and ghost-claim uniqueness in trusted database functions—not only in browser code. Never expose a service-role key to the browser. A live Supabase endpoint/key were not supplied, so no remote backend is configured.

## Data and identity

Guest identity is a random browser-local identifier; it is not an authentication credential and cannot recover identity on a different device. “Tải bản sao lưu” in settings downloads local JSON; there is no import yet. Keep it private. Identity claiming is a local workflow only and cannot authenticate a real person without the configured backend.

## Product behavior

- VND equal splits preserve the remainder by assigning one extra đồng to the first participants in the selected order.
- Settlement finds the true minimum number of transfers by splitting balances into the most zero-sum groups (subset dynamic programming). It is capped at 16 non-zero balances, which settles in milliseconds; larger cases show an actionable limit.
- Removing members with financial references is blocked. A non-financial member can be retired without deleting historical records.
- QR creation is performed locally in the browser; the invite token is not sent to a third party.
- After settling, a host can save a bill: a frozen copy kept with the group, exportable as a PNG or as a link. The link holds the bill (names and amounts) in its URL fragment, so it opens on any device that can reach the site without a backend. It is not encrypted or signed: anyone with the link can read it.
- No payment is initiated or processed by nodi.

## Security notes

The included Node server is a local preview server, not a production API. Its response headers are basic browser hardening, not a substitute for a reviewed deployment configuration. Use HTTPS and a server-side database policy before any public launch.
