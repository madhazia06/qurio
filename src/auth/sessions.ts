import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Request, RequestHandler, Response } from 'express';
import type { Config } from '../config.ts';
import { AppError } from '../lib/errors.ts';
import { signSession, verifySession } from './crypto.ts';
import type { User, UserRepo } from './stores.ts';

/** Use SESSION_SECRET if set; otherwise create one once and keep it next to the data (0600). */
export function loadSessionSecret(cfg: Config, file: string): string {
  if (cfg.SESSION_SECRET) return cfg.SESSION_SECRET;
  try {
    if (existsSync(file)) {
      const s = readFileSync(file, 'utf8').trim();
      if (s.length >= 32) return s;
    }
  } catch {
    /* fall through and create */
  }
  const secret = randomBytes(32).toString('hex');
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, secret, { mode: 0o600 });
  return secret;
}

export const SESSION_COOKIE = 'qurio_session';

function readCookie(req: Request, name: string): string | undefined {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return undefined;
}

export class Sessions {
  readonly #cfg: Config;
  readonly #users: UserRepo;
  readonly #cache = new Map<string, { user: User; until: number }>();
  readonly #secret: string;

  constructor(cfg: Config, users: UserRepo, secret: string) {
    this.#cfg = cfg;
    this.#users = users;
    this.#secret = secret;
  }

  issue(res: Response, user: User): void {
    const ttl = this.#cfg.SESSION_TTL_HOURS * 3600;
    const token = signSession(this.#secret, { uid: user.id, exp: Math.floor(Date.now() / 1000) + ttl });
    res.cookie(SESSION_COOKIE, token, {
      httpOnly: true, // not readable by page scripts
      sameSite: 'lax',
      secure: this.#cfg.cookieSecure,
      maxAge: ttl * 1000,
      path: '/',
    });
  }

  clear(res: Response): void {
    res.clearCookie(SESSION_COOKIE, { httpOnly: true, sameSite: 'lax', secure: this.#cfg.cookieSecure, path: '/' });
  }

  /** The signed-in user, or undefined. A 30-second memory spares the database one lookup per request. */
  async userFrom(req: Request): Promise<User | undefined> {
    const token = readCookie(req, SESSION_COOKIE);
    const p = token ? verifySession(this.#secret, token) : null;
    if (!p) return undefined;
    const hit = this.#cache.get(p.uid);
    if (hit && hit.until > Date.now()) return hit.user;
    const user = await this.#users.byId(p.uid);
    if (user) this.#cache.set(p.uid, { user, until: Date.now() + 30_000 });
    else this.#cache.delete(p.uid);
    return user;
  }

  readonly require: RequestHandler = async (req, res, next) => {
    let user: User | undefined;
    try {
      user = await this.userFrom(req);
    } catch (err) {
      next(err);
      return;
    }
    if (!user) {
      next(new AppError(401, 'UNAUTHENTICATED', 'Please sign in.'));
      return;
    }
    res.locals.user = user;
    next();
  };
}
