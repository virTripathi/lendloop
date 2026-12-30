# LendLoop

Browse available neighborhood tools, request dates and coordinate returns. Guests see names and categories only. Sign in to manage listings, outgoing requests and the lender inbox.

## Local setup

Use Node 24, npm, Docker Compose, a Clerk development app and a disposable Convex project. Next.js and n8n run locally. Convex runs in the cloud.

1. Run `npm ci` with the checked-in lockfile. In Clerk, enable the [Convex integration](https://docs.convex.dev/auth/clerk). Put the publishable and secret keys in `.env.local`.
2. Run `npm run backend` to connect a Convex development deployment. The CLI writes the deployment and client URL to `.env.local` and generates `convex/_generated`. If the first push needs an issuer, set it in the deployment dashboard and retry. Keep this process running.
3. Set the deployment variables below. Use the Clerk dashboard's user ID for the admin. Other authenticated users automatically have the user role.
4. Create a separate `.env` for Compose. Generate three independent random values with `openssl rand -hex 32`, one per key. Copy each directional key to both runtimes. For host development run `docker compose up -d n8n`. For an all-Compose frontend and automation setup run `docker compose up -d --build` instead. In either case start n8n and finish local owner setup at [localhost:5678](http://localhost:5678).
5. Import `n8n/errors.json`, `n8n/requests.json` and `n8n/overdue.json`. In the two main workflows select **LendLoop · Failure log** as the error workflow (n8n assigns instance-local workflow IDs on import, so this link cannot be hardcoded portably in exported JSON). Publish the main workflows. The daily schedule is 08:00 UTC.
6. Give cloud Convex an HTTPS route to **only** `POST /webhook/lendloop-request` on local port 5678 via a path-restricted reverse proxy or tunnel. Keep the editor private. Set the full production webhook URL in Convex. A localhost URL is unreachable from cloud Convex.
7. For host development run `npm run dev` and open [localhost:3000](http://localhost:3000). With Compose open [localhost:3004](http://localhost:3004) directly. Change the port via `WEB_PORT`. Stop the Compose services with `docker compose down`. Its named volume retains workflows.

| Location | Variables |
|---|---|
| Next.js .env.local | NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY, CLERK_SECRET_KEY, NEXT_PUBLIC_CONVEX_URL, CONVEX_DEPLOYMENT |
| Convex dashboard | CLERK_JWT_ISSUER_DOMAIN (Clerk issuer URL), ADMIN_CLERK_ID, N8N_REQUEST_WEBHOOK_URL |
| Compose .env | CONVEX_SITE_URL (HTTPS origin ending in .convex.site without a trailing slash), N8N_ENCRYPTION_KEY |
| Both Convex and Compose | CONVEX_TO_N8N_KEY, N8N_TO_CONVEX_KEY |

See `.env.example` for placeholders. Never put signing keys in public variables, workflow JSON or pinned node data. This Compose setup permits workflow code to read its container environment and use Node crypto. Use it only for a single trusted author with reviewed workflows and development secrets.

## Upgrading an existing development project

Before enabling writes, check approved reservations for overlaps per tool using the UTC intervals below. Resolve any overlap with the participants. The indexed conflict check assumes approved intervals are disjoint. After pushing the functions run `npx convex run backfill:intervals` repeatedly until the result is zero. This internal migration processes at most 100 records per call. It records the current listing name for legacy loans because earlier names are unavailable. New deployments need no backfill.

## Design

- **Next.js App Router** renders the board and an editor dialog. Clerk supplies identity. Convex subscriptions keep views current. Scheduled updates refresh subscriptions at timed boundaries. The day argument refreshes at UTC rollover. Server time decides eligibility.
- **Convex** owns authorization, validation and data. The server reads the authenticated subject and checks each object. Trusted status is a badge. Admins can moderate listings, set trust and inspect loans. Only lenders decide, and either participant can record a return from the scheduled start minute.
- **Five tables** hold tools, trusted lender IDs, loans, notification events and per-actor usage counters. Each member has a budget of 60 changes per UTC minute. A pending loan is a request. Approval reserves one physical unit. Each request stores its listing name and revision. Edits invalidate prior pending requests. Archival also closes pending requests while preserving existing loans. Both use batches of 20 and the declined notification contract. The board labels these requests closed. All loans covers approved and returned records. Short borrower references are scoped to a lender and borrower pair.
- **Dates and times** use half-open `[start, end)` UTC ranges with optional `HH:mm` times, at most 30 elapsed days ending within 180 days of today’s UTC midnight. A missing time means midnight. A date-only start today is accepted while the interval still has time remaining. Timed starts cannot precede the current UTC minute. Adjacent bookings that end and start on the same date or time do not overlap. Same-day date-only requests occupy that full UTC day. Pending requests can overlap. Approval rechecks the indexed calendar in the same transaction as the state change. The exclusive end is indexed. An unreturned loan blocks further approvals from that minute.
- **Request workflow** receives an event ID, kind, time and attempt. Creation targets the lender, decisions the borrower, returns the other participant. n8n verifies the signature and posts a signed receipt. The recipient-bound event with its logged timestamp is the mock notification. No external email goes out.
- **Overdue workflow** reads up to 25 eligible loan IDs per page from the Convex HTTP action and posts a signed batch. Convex rechecks each loan and sets the last reminder day once. This write displays a private reminder in My requests. Rerunning a partial day skips completed loans.

## Failures and privacy

Both directions authenticate the exact JSON body string with HMAC-SHA256 and independent keys. Messages older than five minutes or too far in the future are rejected. Within that window a repeated read can return data again. Repeated callbacks cannot create another receipt for the same event or another reminder for that loan-day. A stale attempt cannot overwrite a newer one. The integration never needs user profiles, addresses or free text.

Convex schedules each event atomically with its state change. Unacknowledged events retry after approximately 1, 5 and 30 minutes via a minute sweep. The fourth attempt gets a five-minute receipt window before the recovery sweep marks failure. A late matching receipt can still succeed. An older attempt is acknowledged as stale. The app also flags earlier failed events. If events remain queued, verify the HTTPS production webhook is configured and reachable. n8n HTTP steps try three times. Inspect the event ID, attempt, n8n execution ID and deployment logs. The error workflow emits a restricted summary. For a missed daily run, correct the cause and rerun that day. A stopped scheduler needs external monitoring.

## Checks and demonstration

- `npm test` runs the dependency-free date, permission and signed workflow contract tests on Node 24.
- After Convex generation run `npm run lint`, `npm run typecheck`, `npm run test:convex` and `npm run build`. Biome provides linting and Playwright drives Chrome. Both are development-only dependencies. Removing either requires replacing its check and script.
- With Google Chrome installed and the app running, run `npm run test:e2e` for the guest catalog, four viewport sizes and keyboard sign-in modal. For the host server use `E2E_URL=http://localhost:3000 npm run test:e2e`. Authenticated checks below require separate signed-in profiles.
- To seed an empty development deployment, temporarily set `ALLOW_DEMO_SEED=true` in Convex and run `npx convex run seed:demo '{"owner":"user_OWNER","borrower":"user_BORROWER"}'` with two real development account IDs. Remove the flag afterward.
- Check the guest response for names and categories only. In separate sessions request the same drill dates as two borrowers. Approve from two lender tabs, verify a single winner, then mark returned. Check trust and removal as admin.
- Run the overdue workflow twice. Only the designated borrower should see the tent reminder. Stop n8n, change a request, restart it and follow the queued event through recovery.

## Production changes

Pin container digests, switch `Dockerfile` from `next dev` to `next build` + `next start`, add a strict origin-scoped `Content-Security-Policy` alongside the headers already set in `next.config.ts`, and keep separate development and production keys. The pinned local n8n configuration trusts workflow authors with both keys. Do not expose this editor or use this Compose configuration as a shared production runner. Isolate signing credentials from workflow authors, add single-use replay nonces if required beyond idempotent writes, limit webhook size and rate at ingress, and monitor write quotas. Add missed-run alerts, retention rules, backups and concurrency tests against a real deployment. For email, use a provider idempotency key and reconcile ambiguous outcomes before resending. The current guarantees apply to database effects only.

## AI assistance

AI helped map requirements, write code and workflow exports, audit the app and create regression tests. See the checks above for how to verify a deployment. A successful local test does not establish cloud webhook reachability.
