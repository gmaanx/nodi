# nodi.

Vietnamese-first group expense sharing with VND as the default currency and an exact minimum-transfer settlement solver for small groups.

## Run locally

Requires Node.js 20 or newer.

```sh
npm install
npm start
```

Open `http://127.0.0.1:4173`. `npm start` builds the local QR dependency bundle and starts the server. Run checks with `npm test` and `npm run check`.

## Deploy to Vercel

Import the repository; `vercel.json` sets everything. It builds the static site into `dist/` (`npm run build`) and deploys one function, `api/groups.js`. Add new browser files to the list in `build-static.mjs`. `dev-server.mjs` is for local preview only and keeps shared groups in memory.

Inviting other devices needs storage. In the Vercel project open **Storage**, connect an **Upstash for Redis** database, then redeploy. The function reads `KV_REST_API_URL` / `KV_REST_API_TOKEN` or `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` (prefixed names also work). Without them everything else still works and the invite sheet says that other devices cannot join yet.

## Shared groups

- A group stays in the browser until its host opens the invite, which uploads it. Anyone who scans the QR code picks their name and is in; someone already in the group goes straight to it.
- `ops.js` defines every change as a small operation. The browser applies it immediately and queues it; the server applies it again under the same permission rules with compare-and-set, so simultaneous edits are kept and retries are not applied twice.
- Open groups are polled every 4 seconds, 12 when quiet, and not at all in a hidden tab. Changes made offline are sent when the connection returns.
- Shared groups expire 180 days after their last change. Each device keeps its own copy.

## Data and identity

There are no accounts. Each browser holds a random secret in local storage and sends it as a bearer token over HTTPS; groups contain only its SHA-256 hash, so members cannot act as each other. Clearing browser data loses that identity: the person has to join again as a new member.

The invite link is the key to a group: anyone with it can join, unless the host requires approval. The host can replace it, which disables the old link and QR code. The 6-character code is short, so joining by code always waits for the host. Group data is not end-to-end encrypted; whoever runs the database can read it. "Tải bản sao lưu" in settings downloads local JSON; there is no import yet.

## Product behavior

- VND equal splits preserve the remainder by assigning one extra đồng to the first participants in the selected order.
- Settlement finds the true minimum number of transfers by splitting balances into the most zero-sum groups (subset dynamic programming). It is capped at 16 non-zero balances, which settles in milliseconds; larger cases show an actionable limit.
- Removing members with financial references is blocked. A non-financial member can be retired without deleting historical records.
- QR creation is performed locally in the browser; the invite token is not sent to a third party.
- "Đã chuyển đủ" ends a group: it is deleted from the database and from every member's device, and each device keeps one bill. The server holds only that bill, for 30 days, so members who open the app later still receive it; a device that stays away longer keeps its old copy of the group.
- A bill can be exported as a PNG or as a link that holds the whole bill (names and amounts) in its URL fragment. It is not encrypted or signed: anyone with the link can read it.
- "Chi tiết từng người" shows each person's share of every expense, what they paid up front, and how the two net out. "Sao chép chi tiết" copies the same reckoning as text. Bills carry the shares too; bills saved before this have totals only, and very long bills drop the shares from their link.
- "Món riêng" handles one total where some items were only for some people, such as beer: each item is split among the people who had it and the rest among everyone. If the item's price is unknown, 20–50% of the total can be used as an estimate.
- No payment is initiated or processed by nodi.

## Security notes

The API validates every field, enforces host and member permissions, caps sizes, and rate-limits creating, opening and joining by IP address. `dev-server.mjs` is a preview server, not a production API.
