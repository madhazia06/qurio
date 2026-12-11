import { createHmac, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

const scryptAsync = (pw: string, salt: Buffer, keylen: number) =>
  new Promise<Buffer>((resolve, reject) => scrypt(pw, salt, keylen, (err, key) => (err ? reject(err) : resolve(key))));

const KEYLEN = 64;

/** scrypt$<salt b64>$<key b64>. Memory-hard, salted, no extra dependencies. */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scryptAsync(password, salt, KEYLEN);
  return `scrypt$${salt.toString('base64')}$${key.toString('base64')}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [alg, s, k] = stored.split('$');
  if (alg !== 'scrypt' || !s || !k) return false;
  const expected = Buffer.from(k, 'base64');
  const key = await scryptAsync(password, Buffer.from(s, 'base64'), expected.length);
  return key.length === expected.length && timingSafeEqual(key, expected);
}

/** Verified against when the username does not exist, so timing does not reveal valid usernames. */
export const DUMMY_HASH = await hashPassword(randomBytes(12).toString('hex'));

/* ---- stateless signed session tokens (HMAC-SHA256) ---- */

export interface SessionPayload {
  uid: string;
  exp: number; // epoch seconds
}

const b64u = (b: Buffer | string) => Buffer.from(b).toString('base64url');

export function signSession(secret: string, payload: SessionPayload): string {
  const body = b64u(JSON.stringify(payload));
  const sig = createHmac('sha256', secret).update(body).digest();
  return `${body}.${b64u(sig)}`;
}

export function verifySession(secret: string, token: string, now = Date.now()): SessionPayload | null {
  const [body, sig] = token.split('.');
  if (!body || !sig) return null;
  const expected = createHmac('sha256', secret).update(body).digest();
  const given = Buffer.from(sig, 'base64url');
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as SessionPayload;
    if (typeof p.uid !== 'string' || typeof p.exp !== 'number' || p.exp * 1000 < now) return null;
    return p;
  } catch {
    return null;
  }
}
