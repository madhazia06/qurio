import express, { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import { TEST_ACCOUNTS, publicUser, type User } from '../auth/stores.ts';
import { AppError } from '../lib/errors.ts';
import { parse } from '../middleware/validate.ts';
import type { Services } from '../services/container.ts';

const LoginBody = z.object({
  username: z.string().trim().min(1).max(60),
  password: z.string().min(1).max(200),
});

const verseKey = z.string().regex(/^(?:[1-9]|[1-9]\d|10\d|11[0-4]):[1-9]\d{0,2}$/);

/** What a user may store: notebooks, saved verses, recents and preferences. Unknown top-level keys are dropped. */
const UserDataSchema = z.object({
  nb: z
    .array(
      z.looseObject({
        id: z.string().max(40),
        title: z.string().max(80),
        entries: z.array(z.looseObject({ id: z.string().max(40), text: z.string().max(20_000) })).max(300),
      }),
    )
    .max(200)
    .default([]),
  recent: z.array(z.looseObject({})).max(60).default([]),
  saved: z.record(z.string().max(60), z.array(verseKey).max(1000)).default({}),
  consent: z.boolean().default(false),
});

export function authRoutes(svc: Services, loginLimiter: RequestHandler) {
  const r = Router();
  const { users, sessions, userData, cfg } = svc;

  // GET /api/auth/config — lets the login page offer test accounts in development only.
  r.get('/auth/config', (_req, res) => {
    res.json({
      testAccounts: cfg.seedTestUsers ? TEST_ACCOUNTS.map((t) => ({ username: t.username, displayName: t.displayName, password: t.password })) : [],
    });
  });

  // POST /api/auth/login
  r.post('/auth/login', loginLimiter, async (req, res) => {
    const body = parse(LoginBody, req.body);
    const user = await users.verify(body.username, body.password);
    if (!user) throw new AppError(401, 'INVALID_CREDENTIALS', 'Incorrect username or password.');
    sessions.issue(res, user);
    res.json({ user: publicUser(user) });
  });

  // POST /api/auth/logout
  r.post('/auth/logout', (_req, res) => {
    sessions.clear(res);
    res.status(204).end();
  });

  // GET /api/auth/me
  r.get('/auth/me', sessions.require, (_req, res) => {
    res.set('Cache-Control', 'no-store').json({ user: publicUser(res.locals.user as User) });
  });

  // GET /api/me/data — the signed-in user's own document. The id comes from the session, never the URL.
  r.get('/me/data', sessions.require, async (_req, res) => {
    const u = res.locals.user as User;
    res.set('Cache-Control', 'no-store').json(await userData.read(u.id));
  });

  // PUT /api/me/data — replace the document (last write wins).
  r.put('/me/data', sessions.require, express.json({ limit: '2mb' }), async (req, res) => {
    const u = res.locals.user as User;
    const body = parse(z.object({ data: UserDataSchema }), req.body);
    res.json({ updatedAt: await userData.write(u.id, body.data) });
  });

  return r;
}
