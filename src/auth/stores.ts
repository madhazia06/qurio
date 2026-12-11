import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DUMMY_HASH, hashPassword, verifyPassword } from './crypto.ts';

export interface User {
  id: string;
  username: string;
  displayName: string;
  passwordHash: string;
  createdAt: string;
}

export type PublicUser = Pick<User, 'id' | 'username' | 'displayName'>;
export const publicUser = (u: User): PublicUser => ({ id: u.id, username: u.username, displayName: u.displayName });

/** Development/test accounts, seeded only when SEED_TEST_USERS is on (default: not in production). */
export const TEST_ACCOUNTS = [
  { username: 'amina', displayName: 'Amina', password: 'Amina#2026' },
  { username: 'yusuf', displayName: 'Yusuf', password: 'Yusuf#2026' },
  { username: 'maryam', displayName: 'Maryam', password: 'Maryam#2026' },
] as const;

export const normalize = (u: string) => u.trim().toLowerCase();

/** What the rest of the app needs from a user table. Files (default) and PostgreSQL both implement it. */
export interface UserRepo {
  init?(): Promise<void>;
  byUsername(username: string): Promise<User | undefined>;
  byId(id: string): Promise<User | undefined>;
  add(username: string, displayName: string, password: string): Promise<User>;
  verify(username: string, password: string): Promise<User | null>;
  seedTestUsers(): Promise<void>;
}

/** One JSON document per user: notebooks, saved verses, recents and preferences. */
export interface UserDataRepo {
  read(uid: string): Promise<{ data: unknown; updatedAt: string | null }>;
  write(uid: string, data: unknown): Promise<string>;
}

function atomicWrite(file: string, text: string) {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.${randomBytes(4).toString('hex')}.tmp`;
  writeFileSync(tmp, text, { mode: 0o600 });
  renameSync(tmp, file);
}

/** File-backed user table. Small and dependency-free; swap for PostgreSQL later. */
export class UserStore implements UserRepo {
  readonly #file: string;
  #users: User[];

  constructor(file: string) {
    this.#file = file;
    try {
      this.#users = existsSync(file) ? ((JSON.parse(readFileSync(file, 'utf8')) as { users?: User[] }).users ?? []) : [];
    } catch {
      this.#users = [];
    }
  }

  async byUsername(username: string): Promise<User | undefined> {
    const n = normalize(username);
    return this.#users.find((u) => u.username === n);
  }

  async byId(id: string): Promise<User | undefined> {
    return this.#users.find((u) => u.id === id);
  }

  async add(username: string, displayName: string, password: string): Promise<User> {
    const user: User = {
      id: randomBytes(8).toString('hex'),
      username: normalize(username),
      displayName: displayName.trim(),
      passwordHash: await hashPassword(password),
      createdAt: new Date().toISOString(),
    };
    this.#users.push(user);
    atomicWrite(this.#file, JSON.stringify({ users: this.#users }, null, 2));
    return user;
  }

  /** Returns the user only if the password matches. Always does one hash comparison. */
  async verify(username: string, password: string): Promise<User | null> {
    const user = await this.byUsername(username);
    const ok = await verifyPassword(password, user?.passwordHash ?? DUMMY_HASH);
    return user && ok ? user : null;
  }

  async seedTestUsers(): Promise<void> {
    for (const t of TEST_ACCOUNTS) if (!(await this.byUsername(t.username))) await this.add(t.username, t.displayName, t.password);
  }
}

/** One JSON document per user (notebooks, saved verses, recents, preferences). */
export class UserDataStore implements UserDataRepo {
  readonly #dir: string;
  constructor(dir: string) {
    this.#dir = dir;
  }

  #path(uid: string): string {
    if (!/^[a-f0-9]{16}$/.test(uid)) throw new Error('invalid user id');
    return join(this.#dir, `${uid}.json`);
  }

  async read(uid: string): Promise<{ data: unknown; updatedAt: string | null }> {
    const p = this.#path(uid);
    if (!existsSync(p)) return { data: null, updatedAt: null };
    try {
      return JSON.parse(readFileSync(p, 'utf8')) as { data: unknown; updatedAt: string };
    } catch {
      return { data: null, updatedAt: null };
    }
  }

  async write(uid: string, data: unknown): Promise<string> {
    const updatedAt = new Date().toISOString();
    atomicWrite(this.#path(uid), JSON.stringify({ data, updatedAt }));
    return updatedAt;
  }
}
