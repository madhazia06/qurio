import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import express from 'express';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import { createServices, type Services } from './services/container.ts';
import { errorHandler, notFound } from './middleware/errors.ts';
import { statusRoutes } from './routes/status.ts';
import { quranRoutes } from './routes/quran.ts';
import { discoverRoutes } from './routes/discover.ts';
import { authRoutes } from './routes/auth.ts';
import { AppError } from './lib/errors.ts';
import { log } from './lib/log.ts';

const PUBLIC_DIR = fileURLToPath(new URL('../public/', import.meta.url));
const DATASET = fileURLToPath(new URL('../data/quran.json', import.meta.url));

export function createApp(services: Services = createServices()) {
  const { cfg } = services;
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', cfg.TRUST_PROXY);

  app.use((req, res, next) => {
    res.locals.requestId = req.header('x-request-id')?.slice(0, 64) || randomUUID();
    res.set('x-request-id', res.locals.requestId);
    next();
  });

  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          // All scripts are external files, so no inline script is allowed.
          // Inline styles remain because the page sets per-book colours with style attributes.
          scriptSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
          fontSrc: ["'self'", 'https://fonts.gstatic.com'],
          imgSrc: ["'self'", 'data:'],
          mediaSrc: ["'self'", 'https://verses.quran.foundation', 'https://verses.quran.com'],
          connectSrc: ["'self'"],
          objectSrc: ["'none'"],
          frameAncestors: ["'none'"],
          baseUri: ["'self'"],
          formAction: ["'self'"],
        },
      },
      referrerPolicy: { policy: 'no-referrer' },
    }),
  );

  // CORS: same-origin by default; opt in extra origins with ALLOWED_ORIGINS.
  app.use('/api', (req, res, next) => {
    const origin = req.header('origin');
    if (origin && cfg.allowedOrigins.includes(origin)) {
      res.set({ 'access-control-allow-origin': origin, vary: 'Origin', 'access-control-allow-headers': 'content-type', 'access-control-allow-methods': 'GET,POST,OPTIONS' });
    }
    if (req.method === 'OPTIONS') {
      res.sendStatus(204);
      return;
    }
    next();
  });

  // Reject cross-site state-changing requests (cookies are SameSite=Lax; this is defence in depth).
  app.use('/api', (req, _res, next) => {
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
      const origin = req.header('origin');
      if (origin && origin !== `${req.protocol}://${req.get('host')}` && !cfg.allowedOrigins.includes(origin)) {
        next(new AppError(403, 'BAD_ORIGIN', 'Cross-site request blocked.'));
        return;
      }
    }
    next();
  });

  const smallJson = express.json({ limit: '32kb' });
  // /api/me/data has its own, larger limit.
  app.use((req, res, next) => (req.path === '/api/me/data' ? next() : smallJson(req, res, next)));

  const limiterOpts = { standardHeaders: 'draft-8', legacyHeaders: false, windowMs: 60_000 } as const;
  const rateError = { error: { code: 'RATE_LIMITED', message: 'Too many requests. Please slow down and try again shortly.' } };
  app.use('/api', rateLimit({ ...limiterOpts, limit: cfg.RATE_LIMIT_PER_MIN, message: rateError }));
  const loginLimiter = rateLimit({ ...limiterOpts, limit: cfg.LOGIN_RATE_LIMIT_PER_MIN, message: { error: { code: 'RATE_LIMITED', message: 'Too many sign-in attempts. Wait a minute and try again.' } } });
  const heavyLimiter = rateLimit({ ...limiterOpts, limit: cfg.DISCOVER_RATE_LIMIT_PER_MIN, message: rateError });

  app.use('/api', statusRoutes(services), authRoutes(services, loginLimiter), quranRoutes(services), discoverRoutes(services, heavyLimiter));
  app.use('/api', notFound);

  // Front end (unchanged HTML/CSS/JS) + the dataset it reads directly.
  app.get('/quran.json', (_req, res) => {
    res.set('Cache-Control', 'public, max-age=86400').sendFile(DATASET);
  });
  app.get('/favicon.ico', (_req, res) => {
    res.sendStatus(204);
  });
  // The app itself needs a session; the login page and its assets do not.
  app.get(['/', '/index.html'], async (req, res) => {
    if (!(await services.sessions.userFrom(req))) {
      res.redirect(302, '/login.html');
      return;
    }
    res.set('Cache-Control', 'no-store').sendFile(PUBLIC_DIR + 'index.html');
  });
  app.use(express.static(PUBLIC_DIR, { index: false, maxAge: cfg.isProd ? '1h' : 0 }));

  app.use(errorHandler);
  log.debug('app created');
  return app;
}
