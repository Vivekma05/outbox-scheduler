# Outbox Scheduler

A full-stack email scheduling assignment for Outbox Labs. Built incrementally with TypeScript, Express, React, and Tailwind CSS.

## Current milestone: foundation

Implemented:

- npm workspaces for the API and web application, with strict TypeScript.
- Express application with security headers, structured request logging, configuration validation, graceful shutdown, and consistent JSON errors.
- `GET /api/health` for API process liveness.
- Responsive login screen based on the supplied Figma screenshot's restrained white, mint, and green styling.
- Docker Compose definitions for PostgreSQL, persistent Redis, and Elasticsearch.
- API boundary tests and repeatable build commands.

Google sign-in is **not implemented in this milestone**. The button displays the API's unavailable message; it does not authenticate or create a fake session. The scheduler, worker, database migrations, dashboard, Elasticsearch indexing, and Slack integration are also pending. Docker services are configured but are not connected to the API yet.

## Run locally

Requirements: Node.js 22.12+ and npm 10+. Docker Desktop with Compose is needed when starting the infrastructure.

From this directory:

```powershell
npm install
Copy-Item .env.example .env
npm run dev
```

- Web application: http://localhost:5173
- API liveness: http://localhost:4000/api/health

The foundation runs without Docker or OAuth credentials. Stop both processes with Ctrl+C.

Start the infrastructure when Docker is installed and running:

```powershell
npm run infra:up
```

Stop it with `npm run infra:down`. Named volumes remain intact. Redis uses AOF persistence with an every-second flush and disables eviction; this can still lose roughly the last second of writes during a machine failure. Future scheduling work will use PostgreSQL as the durable source of truth and BullMQ for delayed execution.

These Docker settings are for local development. Ports bind to localhost. Elasticsearch security is disabled locally, and PostgreSQL has a development password; configure production authentication and secrets before exposing any service.

## Verify

```powershell
npm run check
```

This runs TypeScript checks, API tests, and production builds. Compiled API startup: `npm run start -w @outbox/api`. Preview the built frontend: `npm run preview -w @outbox/web`; the current API proxy is development-only.

For desktop and mobile browser checks:

```powershell
npx playwright install chromium
npm run test:e2e
```

Playwright starts both development servers, checks the login and failure states against the real API, and saves layout screenshots under the ignored `.local` directory. A network-failure test intercepts its own request; the application has no mock login mode.

## Structure

```text
apps/
  api/src/
    app.ts           HTTP routes and middleware; does not bind a port
    app.test.ts      API boundary and configuration checks
    config.ts        Root .env loading and validation
    server.ts        Process startup and shutdown
  web/src/
    components/      Reusable presentation components
    lib/api.ts       Typed fetch helper and error handling
    App.tsx          Login screen
    styles.css       Tailwind import and application styling
docker-compose.yml   Local persistent services
.env.example         Configuration template; contains no real credentials
```

## OAuth setup for the next milestones

The supplied assignment does not contain Google or Slack app credentials. Create your own applications and put secrets only in `.env`, which is ignored by Git.

### Google

1. Create a Google Cloud project and configure its OAuth consent screen.
2. Add yourself as a test user if the application is in testing mode.
3. Create an OAuth client with application type **Web application**.
4. Register `http://localhost:4000/api/auth/google/callback` as an authorized redirect URI.
5. Set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, and `GOOGLE_REDIRECT_URI` in `.env`.

Reference: [Google web-server OAuth](https://developers.google.com/identity/protocols/oauth2/web-server).

### Slack

1. Create a Slack application in a workspace where you can install apps.
2. Enable **Incoming Webhooks** and add the `incoming-webhook` bot scope.
3. Configure an allowed redirect URI matching `SLACK_REDIRECT_URI`. Slack requires HTTPS; use an HTTPS tunnel to the local API and the same full callback URL in both configurations.
4. Set `SLACK_CLIENT_ID` and `SLACK_CLIENT_SECRET` in `.env`.

Reference: [Slack OAuth installation](https://docs.slack.dev/authentication/installing-with-oauth/).

The later integration will authorize each user through Slack and store the resulting connection. No messages are sent in this milestone.

## Planned milestones

1. **Foundation** — workspace, local services, API skeleton, login UI.
2. **Authentication and data model** — Google OAuth, persistent sessions, migrations, user isolation.
3. **Reliable delivery** — transactional outbox, BullMQ worker, Ethereal senders, restart handling, distributed throttling, and explicit handling of ambiguous SMTP delivery.
4. **Email dashboard** — compose, lead-file parsing, scheduled/sent views, search, and queue visibility.
5. **Slack and verification** — OAuth, live rate-limit alerts, integration tests, restart/load checks, and demo instructions.

Commit and review each completed milestone before proceeding. Future capabilities above are plans, not claims of completed functionality.
