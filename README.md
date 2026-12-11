# Outbox Scheduler

A full-stack email scheduling assignment for Outbox Labs. Built incrementally with TypeScript, Express, React, and Tailwind CSS.

## Current milestone: accounts and sessions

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

Email scheduling, the scheduled/sent lists, search, and Slack integration are planned for later milestones.

## Run locally

Use Node.js 22.12+, npm 10+, and PostgreSQL. Choose one database setup below.

From this directory:

```powershell
npm ci
if (!(Test-Path .env)) { Copy-Item .env.example .env }
```

**Docker Compose.** The example database URL works with the bundled PostgreSQL service. Start just this service for sign-in:

```powershell
docker compose up -d --wait postgres
```

**Windows with PostgreSQL installed.** Start a separate loopback-only cluster with the supplied script. It stores data in the ignored `.local/pg-dev` folder. Set `DATABASE_URL=postgresql://outbox:outbox_local_only@127.0.0.1:55432/postgres` in the root `.env`.

```powershell
powershell -NoProfile -ExecutionPolicy RemoteSigned -File scripts/local-db.ps1
```

To stop this cluster, run the same command with `-Action stop`. Start it again with the original command after restarting Windows.

Set your Google credentials using the setup below, then run:

```powershell
npm run db:migrate
npm run dev
```

Open http://localhost:5173 and choose **Continue with Google**. The callback opens `/dashboard`. Refresh the page to restore the session and use **Sign out** to revoke it. Restart the API after editing `.env`. API liveness is available at http://localhost:4000/api/health.

For the remaining local services, use `npm run infra:up`. Stop Compose with `npm run infra:down`. Named volumes retain the data.

These Docker settings are for local development. Ports bind to localhost. Elasticsearch security is disabled locally, and PostgreSQL has a development password; configure production authentication and secrets before exposing any service.

## Verify

```powershell
npm run check
```

This runs TypeScript checks, API tests, and production builds. Set `TEST_DATABASE_URL` to include PostgreSQL integration tests. The database role needs permission to create a schema. Each run creates and removes its own randomly named schema.

```powershell
# For the local Windows cluster started above:
$env:TEST_DATABASE_URL='postgresql://outbox:outbox_local_only@127.0.0.1:55432/postgres'
npm run check
```

The identity tests exercise Google's verification library with a local signing key. The database suite substitutes the external Google exchange and checks single-use callbacks, account isolation, persistence across API instances, expiry, and logout. A live account check requires a Google OAuth client and browser consent.

For desktop and mobile browser checks:

```powershell
npx playwright install chromium
npm run test:e2e
```

Playwright exercises the anonymous session route and uses browser fixtures for identity, denial, unavailable configuration, and network failures. It runs desktop and mobile viewports.

## Structure

```text
apps/
  api/src/
    auth/            Google token verification, login routes, account and session SQL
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

1. Create a Slack application in a workspace where you can install apps.
2. Enable **Incoming Webhooks** and add the `incoming-webhook` bot scope.
3. Configure an allowed redirect URI matching `SLACK_REDIRECT_URI`. Slack requires HTTPS; use an HTTPS tunnel to the local API and the same full callback URL in both configurations.
4. Set `SLACK_CLIENT_ID` and `SLACK_CLIENT_SECRET` in `.env`.

Reference: [Slack OAuth installation](https://docs.slack.dev/authentication/installing-with-oauth/).

The later integration will authorize each user through Slack and store the resulting connection. No messages are sent in this milestone.

## Planned milestones

1. **Foundation** — workspace, local services, API skeleton, login UI.
2. **Authentication and data model (implemented)** — Google OAuth, persistent sessions, migrations, user isolation.
3. **Reliable delivery** — transactional outbox, BullMQ worker, Ethereal senders, restart handling, distributed throttling, and explicit handling of ambiguous SMTP delivery.
4. **Email dashboard** — compose, lead-file parsing, scheduled/sent views, search, and queue visibility.
5. **Slack and verification** — OAuth, live rate-limit alerts, integration tests, restart/load checks, and demo instructions.

Commit and review each completed milestone before proceeding. Future capabilities above are plans, not claims of completed functionality.
