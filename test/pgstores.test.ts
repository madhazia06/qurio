import { describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import request from 'supertest';
import { PgUserDataStore, PgUserStore, type Db } from '../src/auth/pgStores.ts';
import { makeApp, signedIn } from './helpers.ts';

// PGlite is a real PostgreSQL running in-process, so these tests use the same SQL as production.
async function freshDb() {
  const lite = new PGlite();
  const db: Db = { query: (sql, params) => lite.query(sql, params) as Promise<{ rows: Record<string, unknown>[] }> };
  const users = new PgUserStore(db);
  await users.init();
  return { db, users, userData: new PgUserDataStore(db) };
}

describe('PostgreSQL stores', () => {
  it('adds, finds and verifies users (usernames are case-insensitive)', async () => {
    const { users } = await freshDb();
    const u = await users.add('Amina', ' Amina ', 'Amina#2026');
    expect(u.username).toBe('amina');
    expect(u.displayName).toBe('Amina');
    expect((await users.byUsername('AMINA'))?.id).toBe(u.id);
    expect((await users.byId(u.id))?.username).toBe('amina');
    expect(await users.verify('amina', 'Amina#2026')).not.toBeNull();
    expect(await users.verify('amina', 'wrong')).toBeNull();
    expect(await users.verify('nobody', 'x')).toBeNull();
  });

  it('seeds the three test accounts once', async () => {
    const { users } = await freshDb();
    await users.seedTestUsers();
    await users.seedTestUsers();
    for (const n of ['amina', 'yusuf', 'maryam']) expect(await users.byUsername(n)).toBeDefined();
  });

  it('keeps one document per user and overwrites it', async () => {
    const { users, userData } = await freshDb();
    const u = await users.add('yusuf', 'Yusuf', 'Yusuf#2026');
    expect(await userData.read(u.id)).toEqual({ data: null, updatedAt: null });
    const doc = { nb: [{ id: 'r1', kind: 'ramadan', title: 'Ramadan 2027', entries: [] }], saved: { 'n:r1': ['2:183'] } };
    const at = await userData.write(u.id, doc);
    const back = await userData.read(u.id);
    expect(back.data).toEqual(doc);
    expect(back.updatedAt).toBe(at);
    await userData.write(u.id, { nb: [] });
    expect((await userData.read(u.id)).data).toEqual({ nb: [] });
  });

  it('rejects a malformed user id', async () => {
    const { userData } = await freshDb();
    await expect(userData.read('../etc/passwd')).rejects.toThrow();
  });

  it('works end to end through the API', async () => {
    const { users, userData } = await freshDb();
    const app = await makeApp({ users, userData });
    const agent = await signedIn(app);
    await agent.put('/api/me/data').send({ data: { nb: [], recent: [], saved: {}, consent: true } }).expect(200);
    expect((await agent.get('/api/me/data').expect(200)).body.data.consent).toBe(true);
    await request(app).get('/api/me/data').expect(401);
  });
});
