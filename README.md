# LendLoop

A neighborhood tool-lending board. Guests see available tool names and categories. Signed-in neighbors list tools, request dates, approve or decline requests, and track returns.

## Setup

You need Node 24+, npm, Docker Compose, a Clerk dev app, and a disposable Convex project.

1. Install dependencies:

   ```sh
   npm ci
   ```

2. Create `.env.local` with your Clerk keys (enable the [Convex integration](https://docs.convex.dev/auth/clerk) in Clerk), then start Convex and keep it running:

   ```sh
   npm run backend
   ```

   The CLI writes `CONVEX_DEPLOYMENT`, `NEXT_PUBLIC_CONVEX_URL`, and `NEXT_PUBLIC_CONVEX_SITE_URL` to `.env.local`. Set `CLERK_JWT_ISSUER_DOMAIN`, `ADMIN_CLERK_ID`, and the signing keys below in the Convex dashboard.

3. Create a separate `.env` for Compose (don't put `CLERK_SECRET_KEY` here). Generate three keys with `openssl rand -hex 32` for `N8N_ENCRYPTION_KEY`, `CONVEX_TO_N8N_KEY`, and `N8N_TO_CONVEX_KEY`. Put the two directional keys in both `.env` and Convex.

4. Start n8n (or both n8n and Next.js):

   ```sh
   docker compose up -d n8n      # host Next.js dev on :3000
   docker compose up -d --build  # Compose web on :3004 + n8n on :5678
   ```

   Wait for `docker compose ps` to show `n8n` healthy, then finish owner setup at [localhost:5678](http://localhost:5678).

5. Import `n8n/errors.json`, `n8n/requests.json`, and `n8n/overdue.json`. In the two main workflows, pick **LendLoop · Failure log** as the error workflow (n8n assigns IDs per instance, so exports can't pre-link it), then publish both.

6. Tunnel **only** `POST /webhook/lendloop-request` on port `5678` over HTTPS (keep the editor private). Set that full URL as `N8N_REQUEST_WEBHOOK_URL` in Convex.

7. Run the app (skip if you started the Compose `web` service):

   ```sh
   npm run dev
   ```

   Open [localhost:3000](http://localhost:3000) (or [localhost:3004](http://localhost:3004) with Compose; change with `WEB_PORT`). Stop Compose with `docker compose down`; the `workflows` volume keeps your imports.

## Environment variables

See `.env.example` for placeholders.

| Where | Variables |
|---|---|
| `.env.local` | `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY`, `NEXT_PUBLIC_CONVEX_URL`, `CONVEX_DEPLOYMENT`, `NEXT_PUBLIC_CONVEX_SITE_URL` |
| Convex | `CLERK_JWT_ISSUER_DOMAIN`, `ADMIN_CLERK_ID`, `N8N_REQUEST_WEBHOOK_URL`, `ALLOW_DEMO_SEED` (optional, dev only) |
| `.env` (Compose) | `CONVEX_SITE_URL` (`https://<deployment>.convex.site`, no trailing slash), `N8N_ENCRYPTION_KEY`, `WEB_PORT` (optional, default `3004`) |
| Both Convex and `.env` | `CONVEX_TO_N8N_KEY`, `N8N_TO_CONVEX_KEY` |

Never put signing keys in public vars, workflow JSON, or pinned node data. Compose lets workflow code read container env vars and Node `crypto`, so use it only locally with trusted workflows and dev secrets.

## How it works

- **Next.js App Router** renders the board, borrow/listing modals, `"How it works"` dialog, and branded error/404 pages. Clerk handles sign-in. `next.config.ts` disables `X-Powered-By` and adds standard security headers (`nosniff`, `DENY`, `frame-ancestors 'none'`, `Referrer-Policy`, `Permissions-Policy`, HSTS in production).
- **Convex** owns all data, validation, and authorization. Every public function validates `args` and `returns` and derives the user from the Clerk JWT. Guests only get `{ name, category }` for available tools. Owners edit/delete their own listings and decide requests on them; either neighbor can mark a loan returned once it starts. Admins can remove any listing, inspect **All loans** (approved and returned), and toggle the **Trusted Lender** badge.
- **Data** lives in five tables: `tools`, `trusted`, `loans`, `events`, and per-user `usage` (60 writes/UTC minute). Requests snapshot the tool name and revision so edits or removal close pending requests cleanly while active loans continue. Neighbor references are short opaque IDs scoped per lender-borrower pair.
- **Dates** are stored as half-open UTC `[start, end)` intervals (up to 30 days, within 180 days). When your browser exposes a non-UTC timezone, the borrow dialog defaults to it with a `UTC` option; otherwise it shows `UTC`. Pick **Single day**, inclusive **Date range**, or specific times; DST gaps are rejected before saving. Overdue loans block new approvals until returned.
- **n8n workflows**
  - `requests.json` receives signed event IDs, kinds, timestamps, and attempts, verifies the signature, and posts a signed receipt back. That logged receipt is the mock notification (no email goes out).
  - `overdue.json` runs daily at 08:00 UTC, pulls up to 25 overdue loan IDs per page from `POST /automation` (max 200 pages), and posts signed reminder batches. Convex records the day once and shows a private reminder to the borrower in **My requests**.
  - `errors.json` logs only `{ workflow, execution, stage }`.

## Security and reliability

Both directions sign the exact JSON body with HMAC-SHA256 using separate 32-byte+ keys and reject timestamps outside ±5 minutes. Inbound Convex requests stream a 16 KiB UTF-8 limit (`413`) and validate fields (`400`); outbound webhook calls disable redirects and time out after 10 seconds. No profiles, addresses, or free text leave Convex.

Receipts never overwrite an earlier logged event, stale attempts are ignored as `stale`, and overdue reminders fire at most once per loan per UTC day. Unacknowledged events retry via a minute cron after ~1, 5, and 30 minutes, with a 5-minute window on attempt 4 before showing failure. n8n HTTP nodes retry 3 times.

## Checks and demo data

```sh
npm test                                    # 8 Node tests (dates, DST, signing, n8n JS)
npm run lint                                # Biome
npm run typecheck                           # Next.js TypeScript
npx tsc -p convex/tsconfig.json --noEmit    # Convex TypeScript
npm run test:convex                         # 15 Vitest / convex-test tests
npm run build                               # Production build
npm run test:e2e                            # Playwright guest test (set E2E_URL for :3000)
```

To seed an empty dev deployment, temporarily set `ALLOW_DEMO_SEED=true` in Convex, run:

```sh
npx convex run seed:demo '{"owner":"user_OWNER","borrower":"user_BORROWER"}'
```

with two real dev Clerk user IDs, then remove the flag.

Upgrading an older dev deployment: resolve any overlapping approved loans first, push the functions, then run `npx convex run backfill:intervals` until it returns `0`.

## Running in production

Pin container digests, switch `Dockerfile` from `next dev` to `next build` + `next start`, add a strict origin-scoped `Content-Security-Policy`, and use separate prod keys. Don't expose the n8n editor or share this Compose runner across untrusted authors. Add ingress rate/size limits, replay nonces if needed beyond idempotent writes, missed-run alerts, backups, retention rules, and live contention tests against your deployment. For real email, use provider idempotency keys and reconcile ambiguous sends before retrying.

## AI assistance

AI assisted with requirement mapping, implementation, workflow exports, security review, and tests. All automated checks were run locally; live deployment behavior should be verified against your own Clerk, Convex, and HTTPS webhook setup.
