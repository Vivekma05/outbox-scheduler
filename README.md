# Outbox Scheduler

A full-stack email scheduling assignment for Outbox Labs. Built incrementally with TypeScript, Express, React, and Tailwind CSS.

[Watch the narrated demo (2 min 8 sec)](demo/outbox-scheduler.mp4). Follow two scheduled emails through an API and worker restart, then see the first delivery in Sent and Slack's acknowledgement when the sender reaches its hourly limit.

## Email scheduling and Slack notifications

Implemented:

- npm workspaces for the API and web application, with strict TypeScript.
- Express application with security headers, structured request logging, configuration validation, graceful shutdown, and consistent JSON errors.
- `GET /api/health` for API process liveness.
- Responsive login screen based on the supplied Figma screenshot's restrained white, mint, and green styling.
- Docker Compose definitions for PostgreSQL, persistent Redis, and Elasticsearch.
- API boundary tests and repeatable build commands.
- Google sign-in with the authorization code flow, PKCE, and a verified OpenID Connect identity.
- A signed-in workspace with the user's name, email, Google avatar (or initial), and sign-out.
- PostgreSQL migrations for accounts, single-use login attempts, and revocable sessions.
- An authenticated scheduling API, per-user scheduled and sent lists, and an independent BullMQ worker.
- Multiple Ethereal test mailboxes, delivery previews, per-mailbox throttling and per-campaign limits.

The dashboard opens the Scheduled folder. Choose Compose to enter recipients or import a CSV or text file. The composer accepts formatted text and up to five PDF, PNG or JPEG attachments totalling 3 MB. Choose the clock to schedule a local date and time. Send queues a message for the next available delivery slot.

Open a row to read the message and download attachments. Search matches the recipient, sender, subject and body within your account. The funnel filters by star or delivery status. Open the account menu and select Live queue to see shared BullMQ counts and connected workers.

The API indexes new campaigns and recipients in Elasticsearch. PostgreSQL serves new messages while indexing catches up and handles searches during an Elasticsearch outage. Docker Compose starts Elasticsearch on port 9200. Set `ELASTICSEARCH_URL` when using a separate installation. To rebuild after deleting the index, stop the API, set `campaigns.indexed_at` to NULL for the affected campaigns, then restart the API.

## Run locally

Use Node.js 22.12+, npm 10+, PostgreSQL and Redis. Choose one database setup below.

From this directory:

```powershell
npm ci
if (!(Test-Path .env)) { Copy-Item .env.example .env }
```

**Docker Compose.** The example URLs work with the bundled services.

```powershell
docker compose up -d --wait postgres redis
```

**Windows with PostgreSQL installed.** Start a separate loopback-only cluster with the supplied script. It stores data in the ignored `.local/pg-dev` folder. Set `DATABASE_URL=postgresql://outbox:outbox_local_only@127.0.0.1:55432/postgres` in the root `.env`.

```powershell
powershell -NoProfile -ExecutionPolicy RemoteSigned -File scripts/local-db.ps1
```

To stop this cluster, run the same command with `-Action stop`. Start it again with the original command after restarting Windows.

**Redis on Windows.** Use an existing Redis 7+ instance with AOF persistence and `maxmemory-policy noeviction`, or run the Compose Redis service. For a portable setup, extract the x64 MSYS2 archive from [Redis for Windows](https://github.com/redis-windows/redis-windows/releases/tag/8.12.2) under `.local/redis-runtime`. Verify its SHA-256 against the release page. In a separate PowerShell window, start the loopback-only server and leave it running.

```powershell
powershell -NoProfile -ExecutionPolicy RemoteSigned -File scripts/local-redis.ps1
```

**API and web app.** Configure Google using the steps below. The SMTP setup command registers two disposable accounts with [Ethereal](https://ethereal.email/), then saves their labels and credentials in the ignored file `.local/ethereal-senders.json`. Running the command again keeps existing mailboxes. Keep this file private. To supply existing Ethereal mailboxes, set `ETHEREAL_SENDERS_FILE` to a JSON array file with one `{ "user": "address", "pass": "password", "label": "display name" }` object per mailbox. Relative paths start at the repository root.

```powershell
npm run db:migrate
npm run smtp:setup
npm run dev
```

Open http://localhost:5173 and choose **Continue with Google**. The callback opens `/dashboard`. Refresh the page to restore the session and use **Sign out** to revoke it. Restart the API after editing `.env`. API liveness is available at http://localhost:4000/api/health.

**Worker.** In another terminal, from the same directory, run `npm run worker`. The API and worker read the same root `.env` and sender file on startup. Restart both after changing either file. SMTP uses STARTTLS on `smtp.ethereal.email:587`. Ethereal captures messages in a test inbox.

Use `npm run infra:up` for the complete Compose stack including Elasticsearch. Stop Compose with `npm run infra:down`. Named volumes retain the data.

On Windows with the standalone Elasticsearch 8.17.0 distribution extracted under `.local/elasticsearch-8.17.0`, run `powershell -ExecutionPolicy RemoteSigned -File scripts/local-search.ps1` in a separate terminal.

These Docker settings are for local development. Ports bind to localhost. Elasticsearch security is disabled locally, and PostgreSQL has a development password; configure production authentication and secrets before exposing any service.

## Scheduling API

Sign in at `http://localhost:5173` and use the session cookie on the following routes. In an API client, send the configured web origin as the `Origin` header on POST requests. The browser sets it automatically.

| Method and route | Result |
| --- | --- |
| `GET /api/mail/senders` | Shared test mailbox addresses and labels, minimum spacing and hourly cap |
| `POST /api/mail/schedules` | One durable campaign and one delivery per distinct address |
| `GET /api/mail/emails?view=scheduled&offset=0` | Scheduled or in-flight deliveries, earliest due time first |
| `GET /api/mail/emails?view=sent&offset=0` | Sent, failed and uncertain deliveries, most recent first |
| `GET /api/mail/emails/:id` | Full message, delivery status and attachments for one recipient |
| `PUT /api/mail/emails/:id/star` | Set the current user's star with a boolean `starred` field |
| `GET /api/mail/queue` | Shared BullMQ job counts, paused state and worker count |

Both folder endpoints accept `q`, `starred=true` and `status`. Responses include folder counts and a `nextOffset` for pagination.

For example, send the following JSON with `Content-Type: application/json` and an `Idempotency-Key` such as `demo-001`. Replace the sender with an address from the first route and choose an ISO timestamp with a time zone. Past times become eligible immediately.

```json
{
  "sender": "your-mailbox@ethereal.email",
  "recipients": ["one@example.invalid", "two@example.invalid"],
  "subject": "Schedule check",
  "body": "Testing the delivery pipeline.",
  "startAt": "2030-04-10T10:00:00+05:30",
  "delayMs": 5000,
  "hourlyLimit": 20
}
```

The first submission returns HTTP 201 with `id` and `recipientCount`. Retry with the same key and payload to recover the result with HTTP 200. Changing the payload under an existing key returns HTTP 409. A different user can independently reuse the same key. Each list returns up to 50 rows in `items` and a nullable `nextOffset`. The sender catalog is shared across this deployment. Session ownership determines which deliveries and preview links each user can see.

## Delivery and recovery

- **Persistence.** A single PostgreSQL transaction writes the campaign and up to 5,000 normalized, deduplicated deliveries, subject to the 1 MB request limit. Delivery rows also serve as the transactional outbox. The API can accept work while Redis or the worker is offline.
- **Ordering and load.** The worker checks the outbox every second, claims up to 200 campaign heads using `SKIP LOCKED`, and adds delayed BullMQ jobs keyed by delivery UUID. A 1,000-recipient campaign keeps its order with one outstanding job at a time. Separate campaigns can progress in parallel. No cron service is required. The scheduled time is the earliest eligible time. Queue backlog, polling, throttling and SMTP latency can move actual delivery later.
- **Recovery.** Redis uses AOF with a one-second flush interval. A publisher crash leaves a five-second claim. The relay checks overdue jobs again after 30 seconds and republishes pending work on worker restart. The delivery UUID deduplicates queue entries. The worker checks the database status under a row lock before touching SMTP.
- **Concurrency and quotas.** Each worker defaults to five concurrent jobs. All processes share a PostgreSQL row per physical sender. One worker at a time reserves that mailbox. Once SMTP finishes the mailbox waits at least two seconds or the selected campaign delay, whichever is longer. Quotas count admitted attempts, including rejected attempts, against the campaign limit and the sender cap (default 200 per fixed UTC hour). Overflow moves to the next UTC hour using BullMQ delayed jobs. At the sender threshold, the same transaction records the event and queues an alert for the affected account’s connected Slack channel.
- **Retries.** Temporary SMTP rejections retry after 5 and 10 seconds, subject to quotas. Permanent rejections finish as `failed`. A dropped connection after handoff or a worker crash can leave SMTP acceptance ambiguous. After five minutes the relay marks an abandoned handoff `uncertain` for manual review. This favors avoiding duplicate messages at the cost of potentially leaving an unconfirmed email unsent. The deterministic Message-ID can help identify a delivery in Ethereal.

Set `REDIS_URL`, `WORKER_CONCURRENCY`, `MIN_SEND_DELAY_MS` and `MAX_EMAILS_PER_HOUR_PER_SENDER` consistently across instances. The defaults are in `.env.example`.

## Verify

```powershell
npm run check
```

This runs TypeScript checks, API tests, and production builds. Set `TEST_DATABASE_URL` to include PostgreSQL integration tests. The database role needs permission to create a schema. Each run creates and removes its own randomly named schema.

```powershell
# For the local Windows cluster started above:
$env:TEST_DATABASE_URL='postgresql://outbox:outbox_local_only@127.0.0.1:55432/postgres'
$env:TEST_REDIS_URL='redis://127.0.0.1:6379'
$env:TEST_ELASTICSEARCH_URL='http://127.0.0.1:9200'
npm run check
```

The identity tests exercise Google's verification library with a local signing key. The database suite substitutes the external Google exchange and checks single-use callbacks, account isolation, persistence across API instances, expiry, and logout. The scheduler tests cover concurrent duplicate submissions for 1,000 recipients, rate limiting, spacing, SMTP errors and crash recovery. With both test URLs set, two BullMQ workers recover a lost Redis job in a separate queue. The default suite uses a local test transport.

For an optional live SMTP check, keep both test URLs set and run the commands below. The test uses an isolated session, schedules one synthetic message for a reserved `.invalid` address, restarts the worker while the job is delayed and verifies that Ethereal returns a preview with one delivery attempt.

```powershell
$env:TEST_ETHEREAL='1'
npm run test -w @outbox/api -- src/scheduler/ethereal.test.ts
Remove-Item Env:TEST_ETHEREAL
```

For desktop and mobile browser checks:

```powershell
npx playwright install chromium
npm run test:e2e
```

Playwright checks session restoration, sign-out, folder navigation, a message search, lead imports, formatting, scheduling and retry behavior on desktop and mobile. Browser fixtures provide the sample mailbox. The integration suite checks the authenticated routes against PostgreSQL, Redis and Elasticsearch when their test URLs are set.

## Structure

```text
apps/
  api/src/
    auth/            Google token verification, login routes, account and session SQL
    scheduler/       Batch creation, delivery limits, outbox relay and SMTP transport
    worker.ts        BullMQ worker entry point
    db.ts            Connection pool and transaction-protected migration runner
    app.ts           HTTP routes and middleware
    app.test.ts      API boundary and configuration checks
    config.ts        Root .env loading and validation
    server.ts        Process startup and shutdown
  web/src/
    components/      Reusable presentation components
    lib/api.ts       Typed fetch helper and error handling
    App.tsx          Login, session restoration, and signed-in workspace
    styles.css       Tailwind import and application styling
docker-compose.yml   Local persistent services
.env.example         Configuration template; contains no real credentials
```

## OAuth setup

The supplied assignment does not contain Google or Slack app credentials. Create your own applications and put secrets only in `.env`, which is ignored by Git.

### Google

1. Create a Google Cloud project and configure its OAuth consent screen.
2. Add yourself as a test user if the application is in testing mode.
3. Create an OAuth client with application type **Web application**.
4. Register `http://localhost:4000/api/auth/google/callback` as an authorized redirect URI.
5. Set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, and `GOOGLE_REDIRECT_URI` in `.env`.

Use the same hostname and protocol for `WEB_ORIGIN` and the Google callback. Localhost works with different ports. In production serve the web app and `/api` through one HTTPS origin and set `NODE_ENV=production`.

Reference: [Google web-server OAuth](https://developers.google.com/identity/protocols/oauth2/web-server).

### How a session works

1. The browser gets the sign-in entry URL from `GET /api/auth/google`. Visiting that URL writes a ten-minute login attempt to PostgreSQL, sets an HttpOnly browser cookie and redirects to Google.
2. The callback consumes the attempt in a single SQL statement that matches the state, browser cookie and expiry. The API exchanges the code using its PKCE verifier. Google's library verifies the token signature, issuer, audience and validity period. The API checks the nonce and verified email.
3. The API keys the account by Google's stable subject ID and creates a new session in the same SQL statement. The browser receives a random HttpOnly, SameSite=Lax cookie. Only its SHA-256 hash is stored in the database. Sessions expire after seven days and HTTPS cookies use the Secure flag.
4. `GET /api/auth/me` returns the profile bound to the session. A same-origin `POST /api/auth/logout` revokes that session. Expired rows are rejected on access and pruned during subsequent sign-in activity.

### Slack

1. In [Slack app management](https://api.slack.com/apps), select **Create New App → From scratch** and choose your workspace. Turn on **Incoming Webhooks**. Under **OAuth & Permissions**, check that **Bot Token Scopes** includes `incoming-webhook`.
2. For local development, forward an HTTPS callback to the API on port 4000. For example, with ngrok installed and signed in, run `ngrok http 4000` and keep that terminal open. In **OAuth & Permissions → Redirect URLs**, register the HTTPS forwarding URL followed by `/api/integrations/slack/callback` and save it. Copy that exact URL to `SLACK_REDIRECT_URI` in the root `.env`. The callback returns your browser to the signed-in workspace at `WEB_ORIGIN`. In production, proxy `/api` on that origin to the API.
3. Copy **Client ID** and **Client Secret** from **Basic Information → App Credentials** to `SLACK_CLIENT_ID` and `SLACK_CLIENT_SECRET` in `.env`. Run `node scripts/init-slack-key.mjs` to generate the local encryption key once. All API and worker instances must use the same stable key.
4. Run `npm run db:migrate` and restart `npm run dev` and `npm run worker` after changing the environment. Open the dashboard at `http://localhost:5173`, sign in, then choose **Account menu → Slack notifications → Connect Slack**. Select the channel in Slack and approve. Check the workspace and channel shown in Outbox.

The API requests only the incoming webhook scope. It binds each ten-minute OAuth attempt to its initiating account and session. It encrypts the webhook with AES-256-GCM before writing it to PostgreSQL. Disconnect removes the local credential and pending alerts. To revoke the Slack installation itself, remove the app in Slack. [Slack OAuth guide](https://docs.slack.dev/authentication/installing-with-oauth/) · [Incoming webhooks](https://docs.slack.dev/messaging/sending-messages-using-incoming-webhooks/)

The worker checks for pending alerts every second. A connected account gets one event per sender and UTC hour when it consumes the last available slot or encounters an already exhausted shared sender. Lower campaign limits still defer delivery independently. An account connected after a limit event starts receiving alerts for new events. Slack rate limits and network failures use bounded retries, independently of SMTP. Slack incoming webhooks have no idempotency key, so a crash after Slack accepts a post but before PostgreSQL commits can duplicate that alert.

### Five-minute demo

1. Use a test channel and a fresh test sender for the current UTC hour. Set `MAX_EMAILS_PER_HOUR_PER_SENDER=1` in the local environment and restart the API and worker. Connect Slack before scheduling.
2. Compose one campaign with two distinct test addresses. Choose a start time about a minute ahead, then open **Scheduled** and show both rows.
3. While the messages are still scheduled, stop the API and worker. Restart both with the same database and Redis instance. When the first send finishes, show the **Sent** row and open its Ethereal preview. The second recipient waits for the next UTC hour.
4. Show the timestamped notification in the selected Slack channel, then open **Slack notifications → Refresh status**. The alert identifies the sender, its hourly cap and the reset time. Restore the normal sender cap and restart the processes after recording.

## Milestones

1. **Foundation** — workspace, local services, API skeleton, login UI.
2. **Authentication and data model (implemented)** — Google OAuth, persistent sessions, migrations, user isolation.
3. **Reliable delivery (implemented)** — transactional outbox, BullMQ worker, Ethereal senders, restart handling, distributed throttling, and explicit handling of ambiguous SMTP delivery.
4. **Email dashboard (implemented)** — compose, lead-file parsing, scheduled/sent views, search, and queue visibility.
5. **Slack and verification** — per-account OAuth installation, channel management, durable rate-limit alerts, integration and browser tests, and a demo walkthrough.
