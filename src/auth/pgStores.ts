import { randomBytes } from 'node:crypto';
import { DUMMY_HASH, hashPassword, verifyPassword } from './crypto.ts';
import { TEST_ACCOUNTS, normalize, type User, type UserDataRepo, type UserRepo } from './stores.ts';

/** The one thing these stores need from a database driver (node-postgres and PGlite both fit). */
export interface Db {
  query(sql: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
}

export const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS qurio_users (
  id            text PRIMARY KEY,
  username      text NOT NULL UNIQUE,
  display_name  text NOT NULL,
  password_hash text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
)`,
  `CREATE TABLE IF NOT EXISTS qurio_user_data (
  uid        text PRIMARY KEY REFERENCES qurio_users(id) ON DELETE CASCADE,
  data       jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
)`,
  `CREATE TABLE IF NOT EXISTS qurio_kv (
  key        text PRIMARY KEY,
  value      jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
)`,
];

const toUser = (r: Record<string, unknown>): User => ({
  id: String(r.id),
  username: String(r.username),
  displayName: String(r.display_name),
  passwordHash: String(r.password_hash),
  createdAt: new Date(r.created_at as string | Date).toISOString(),
});

export class PgUserStore implements UserRepo {
  readonly #db: Db;
  constructor(db: Db) {
    this.#db = db;
  }

  async init(): Promise<void> {
    for (const stmt of SCHEMA) await this.#db.query(stmt);
  }

  async byUsername(username: string): Promise<User | undefined> {
    const { rows } = await this.#db.query('SELECT * FROM qurio_users WHERE username = $1', [normalize(username)]);
    return rows[0] ? toUser(rows[0]) : undefined;
  }

  async byId(id: string): Promise<User | undefined> {
    const { rows } = await this.#db.query('SELECT * FROM qurio_users WHERE id = $1', [id]);
    return rows[0] ? toUser(rows[0]) : undefined;
  }

  async add(username: string, displayName: string, password: string): Promise<User> {
    const { rows } = await this.#db.query(
      'INSERT INTO qurio_users (id, username, display_name, password_hash) VALUES ($1, $2, $3, $4) RETURNING *',
      [randomBytes(8).toString('hex'), normalize(username), displayName.trim(), await hashPassword(password)],
    );
    return toUser(rows[0]!);
  }

  async verify(username: string, password: string): Promise<User | null> {
    const user = await this.byUsername(username);
    const ok = await verifyPassword(password, user?.passwordHash ?? DUMMY_HASH);
    return user && ok ? user : null;
  }

  async seedTestUsers(): Promise<void> {
    for (const t of TEST_ACCOUNTS) if (!(await this.byUsername(t.username))) await this.add(t.username, t.displayName, t.password);
  }
}

export class PgUserDataStore implements UserDataRepo {
  readonly #db: Db;
  constructor(db: Db) {
    this.#db = db;
  }

  #check(uid: string): void {
    if (!/^[a-f0-9]{16}$/.test(uid)) throw new Error('invalid user id');
  }

  async read(uid: string): Promise<{ data: unknown; updatedAt: string | null }> {
    this.#check(uid);
    const { rows } = await this.#db.query('SELECT data, updated_at FROM qurio_user_data WHERE uid = $1', [uid]);
    const r = rows[0];
    if (!r) return { data: null, updatedAt: null };
    return { data: typeof r.data === 'string' ? JSON.parse(r.data) : r.data, updatedAt: new Date(r.updated_at as string | Date).toISOString() };
  }

  async write(uid: string, data: unknown): Promise<string> {
    this.#check(uid);
    const { rows } = await this.#db.query(
      `INSERT INTO qurio_user_data (uid, data, updated_at) VALUES ($1, $2::jsonb, now())
       ON CONFLICT (uid) DO UPDATE SET data = EXCLUDED.data, updated_at = now()
       RETURNING updated_at`,
      [uid, JSON.stringify(data)],
    );
    return new Date(rows[0]!.updated_at as string | Date).toISOString();
  }
}
