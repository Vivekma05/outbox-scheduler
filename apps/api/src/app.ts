import { randomUUID } from 'node:crypto';
import cors from 'cors';
import express, { type ErrorRequestHandler } from 'express';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import type { AppConfig } from './config.js';
import { authRoutes } from './auth/routes.js';
import { googleProvider, type GoogleProvider } from './auth/google.js';
import type { Pool } from 'pg';
import { AuthStore } from './auth/store.js';
import { schedulerRoutes } from './scheduler/routes.js';
import { loadSenders } from './scheduler/senders.js';
import { slackRoutes } from './slack/routes.js';

export function createApp(config: AppConfig, pool: Pool, provider: GoogleProvider | undefined = googleProvider(config),
  senders = loadSenders(config.ETHEREAL_SENDERS_FILE)) {
  const store = new AuthStore(pool);
  const app = express();
  app.disable('x-powered-by');
  app.use(helmet());
  app.use(cors({ origin: config.WEB_ORIGIN, credentials: true }));
  app.use(pinoHttp({
    level: config.LOG_LEVEL,
    genReqId: () => randomUUID(),
    redact: ['req.headers.authorization', 'req.headers.cookie', 'res.headers.set-cookie', 'res.headers.location'],
    // OAuth callback URLs will carry credentials; keep query strings out of logs.
    serializers: {
      req(req) {
        return { id: req.id, method: req.method, path: String(req.url).split('?')[0] };
      },
    },
  }));
  app.use('/api/mail/schedules', express.json({ limit: '7mb' }));
  app.use(express.json({ limit: '1mb' }));

  // Liveness only. Infrastructure readiness is added with the data layer.
  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', service: 'outbox-api', version: '0.1.0' });
  });

  app.use('/api/auth', authRoutes(config, store, provider));
  app.use('/api/mail', schedulerRoutes(pool, config, store, senders));
  app.use('/api/integrations/slack', slackRoutes(config, pool, store));

  app.use((_req, res) => {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Endpoint not found.' } });
  });

  const handleError: ErrorRequestHandler = (error, req, res, _next) => {
    const status = error?.type === 'entity.parse.failed' ? 400
      : error?.type === 'entity.too.large' ? 413 : 500;
    req.log.error({ err: error, requestId: req.id }, 'Request failed');
    res.status(status).json({
      error: {
        code: status === 400 ? 'INVALID_JSON' : status === 413 ? 'PAYLOAD_TOO_LARGE' : 'INTERNAL_ERROR',
        message: status === 400 ? 'Request body must be valid JSON.'
          : status === 413 ? 'Request body exceeds the size limit.' : 'Something went wrong.',
        requestId: req.id,
      },
    });
  };
  app.use(handleError);

  return app;
}
