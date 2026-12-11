import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { QuranFoundationClient } from '../src/clients/quranFoundation.ts';
import { QafClient } from '../src/clients/qaf.ts';
import { FakeLlm, makeApp, offlineLlm, signedIn, testConfig } from './helpers.ts';

const TEXT = 'I am working very hard but I feel hopeless about my future.';
const qfCfg = (extra: Record<string, string> = {}) => testConfig({ QF_CLIENT_ID: 'a', QF_CLIENT_SECRET: 'b', ...extra });

describe('GET /api/status', () => {
  it('reports capabilities and never leaks secrets', async () => {
    const cfg = qfCfg({ QF_CLIENT_ID: 'CLIENT-ID-VALUE', QF_CLIENT_SECRET: 'CLIENT-SECRET-VALUE', ANTHROPIC_API_KEY: 'sk-ant-KEY-VALUE' });
    const res = await request(await makeApp({ cfg })).get('/api/status').expect(200);
    expect(res.body).toMatchObject({ ok: true, dataset: { verses: 6236, chapters: 114 }, services: { quranFoundation: { configured: true } } });
    expect(JSON.stringify(res.body)).not.toMatch(/VALUE|sk-ant|SESSION|secret/i);
  });
});

describe('accounts and sessions', () => {
  it('signs in a test user, sets an HttpOnly SameSite cookie, and recognises the session', async () => {
    const app = await makeApp();
    const agent = request.agent(app);
    const res = await agent.post('/api/auth/login').send({ username: 'Amina', password: 'Amina#2026' }).expect(200);
    expect(res.body.user).toMatchObject({ username: 'amina', displayName: 'Amina' });
    expect(res.body.user).not.toHaveProperty('passwordHash');
    const cookie = String(res.headers['set-cookie']);
    expect(cookie).toMatch(/qurio_session=/);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
    expect((await agent.get('/api/auth/me').expect(200)).body.user.username).toBe('amina');
  });

  it('rejects wrong passwords and unknown users with the same message', async () => {
    const app = await makeApp();
    const a = await request(app).post('/api/auth/login').send({ username: 'amina', password: 'nope' }).expect(401);
    const b = await request(app).post('/api/auth/login').send({ username: 'ghost', password: 'nope' }).expect(401);
    expect(a.body.error.message).toBe(b.body.error.message);
    expect(a.headers['set-cookie']).toBeUndefined();
  });

  it('logs out and rejects forged or tampered cookies', async () => {
    const app = await makeApp();
    const agent = await signedIn(app);
    await agent.post('/api/auth/logout').expect(204);
    await agent.get('/api/auth/me').expect(401);
    await request(app).get('/api/auth/me').set('cookie', 'qurio_session=abc.def').expect(401);
    const token = String((await request(app).post('/api/auth/login').send({ username: 'amina', password: 'Amina#2026' })).headers['set-cookie']).match(/qurio_session=([^;]+)/)![1]!;
    const tampered = token.slice(0, -2) + (token.endsWith('A') ? 'BB' : 'AA');
    await request(app).get('/api/auth/me').set('cookie', `qurio_session=${tampered}`).expect(401);
  });

  it('throttles repeated sign-in attempts', async () => {
    const app = await makeApp({ cfg: testConfig({ LOGIN_RATE_LIMIT_PER_MIN: '3' }) });
    for (let i = 0; i < 3; i++) await request(app).post('/api/auth/login').send({ username: 'amina', password: 'x' }).expect(401);
    expect((await request(app).post('/api/auth/login').send({ username: 'amina', password: 'x' }).expect(429)).body.error.code).toBe('RATE_LIMITED');
  });

  it('blocks cross-site state-changing requests', async () => {
    const app = await makeApp();
    const res = await request(app).post('/api/auth/login').set('origin', 'https://evil.example').send({ username: 'amina', password: 'Amina#2026' }).expect(403);
    expect(res.body.error.code).toBe('BAD_ORIGIN');
  });

  it('offers test accounts only when seeding is enabled', async () => {
    const on = await request(await makeApp()).get('/api/auth/config').expect(200);
    expect(on.body.testAccounts.map((t: { username: string }) => t.username)).toEqual(['amina', 'yusuf', 'maryam']);
    const off = await request(await makeApp({ cfg: testConfig({ SEED_TEST_USERS: 'false' }) })).get('/api/auth/config').expect(200);
    expect(off.body.testAccounts).toEqual([]);
  });

  it('protects the app page and the paid endpoints', async () => {
    const app = await makeApp();
    const redirect = await request(app).get('/').expect(302);
    expect(redirect.headers.location).toBe('/login.html');
    await request(app).get('/login.html').expect(200);
    for (const [path, body] of [['/api/discover', { text: TEXT, consent: true }], ['/api/analyze', { text: TEXT, consent: true }], ['/api/qaf/search', { query: 'patience', consent: true }], ['/api/quran/search', { query: 'patience' }]] as const) {
      expect((await request(app).post(path).send(body).expect(401)).body.error.code).toBe('UNAUTHENTICATED');
    }
    await request(app).get('/api/quran/tafsir/94:5').expect(401);
    const agent = await signedIn(app);
    expect((await agent.get('/')).text).toContain('QURIO');
  });
});

describe('per-user data', () => {
  const doc = {
    nb: [{ id: 'n1', title: 'Learning to Trust', entries: [{ id: 'e1', text: 'hello', ids: [[94, 5]] }] }],
    recent: [{ k: 'topic', q: 'patience', date: 1 }],
    saved: { 'n:n1': ['94:5', '2:286'], 't:patience': ['2:153'] },
    consent: true,
  };

  it('stores and returns a user\'s notebooks and saved verses', async () => {
    const app = await makeApp();
    const agent = await signedIn(app);
    expect((await agent.get('/api/me/data').expect(200)).body.data).toBeNull();
    await agent.put('/api/me/data').send({ data: doc }).expect(200);
    const back = (await agent.get('/api/me/data').expect(200)).body;
    expect(back.data.saved['n:n1']).toEqual(['94:5', '2:286']);
    expect(back.data.nb[0].entries[0].ids).toEqual([[94, 5]]);
    expect(back.updatedAt).toBeTruthy();
  });

  it('round-trips a Ramadan journal with its extra fields', async () => {
    const app = await makeApp();
    const agent = await signedIn(app);
    const entries = Array.from({ length: 31 }, (_, i) => ({ id: `r${i + 1}`, day: i + 1, text: i === 0 ? 'First fast' : '', mood: i === 0 ? ['grateful', 'tired'] : [] }));
    const ram = { id: 'ram1', kind: 'ramadan', year: 2027, hijri: 1448, start: '2027-02-08', icon: 'ramadan', title: 'Ramadan 2027', entries };
    await agent.put('/api/me/data').send({ data: { nb: [ram], recent: [], saved: { 'n:ram1': ['2:183'] }, consent: false } }).expect(200);
    const back = (await agent.get('/api/me/data').expect(200)).body.data;
    expect(back.nb[0].kind).toBe('ramadan');
    expect(back.nb[0].start).toBe('2027-02-08');
    expect(back.nb[0].entries).toHaveLength(31);
    expect(back.nb[0].entries[0].mood).toEqual(['grateful', 'tired']);
  });

  it('keeps users separate', async () => {
    const app = await makeApp();
    const amina = await signedIn(app);
    const yusuf = await signedIn(app, 'yusuf', 'Yusuf#2026');
    await amina.put('/api/me/data').send({ data: doc }).expect(200);
    expect((await yusuf.get('/api/me/data').expect(200)).body.data).toBeNull();
  });

  it('rejects malformed data and requires a session', async () => {
    const app = await makeApp();
    const agent = await signedIn(app);
    await agent.put('/api/me/data').send({ data: { saved: { x: ['115:1'] } } }).expect(400);
    await agent.put('/api/me/data').send({ data: { nb: [{ id: 1 }] } }).expect(400);
    await request(app).put('/api/me/data').send({ data: doc }).expect(401);
    await request(app).get('/api/me/data').expect(401);
  });

  it('accepts bodies larger than the general 32kb limit, up to 2mb', async () => {
    const agent = await signedIn(await makeApp());
    const big = { ...doc, nb: [{ id: 'n1', title: 't', entries: Array.from({ length: 30 }, (_, i) => ({ id: `e${i}`, text: 'x'.repeat(5000) })) }] };
    await agent.put('/api/me/data').send({ data: big }).expect(200);
  });
});

describe('security headers and plumbing', () => {
  it('sets a CSP, hides the framework and echoes a request id', async () => {
    const res = await request(await makeApp()).get('/api/status');
    expect(res.headers['content-security-policy']).toContain("default-src 'self'");
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['x-request-id']).toBeTruthy();
  });

  it('returns JSON 404s for unknown API routes and rejects malformed JSON', async () => {
    const a = await makeApp();
    expect((await request(a).get('/api/nope').expect(404)).body.error.code).toBe('NOT_FOUND');
    const bad = await request(a).post('/api/auth/login').set('content-type', 'application/json').send('{oops').expect(400);
    expect(bad.body.error.code).toBe('INVALID_JSON');
  });

  it('rejects oversized bodies on normal endpoints', async () => {
    const agent = await signedIn(await makeApp());
    const res = await agent.post('/api/discover').send({ text: 'x'.repeat(40_000), consent: true }).expect(413);
    expect(res.body.error.code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('only allows configured CORS origins', async () => {
    const a = await makeApp({ cfg: qfCfg({ ALLOWED_ORIGINS: 'https://qurio.example' }) });
    expect((await request(a).get('/api/status').set('origin', 'https://qurio.example')).headers['access-control-allow-origin']).toBe('https://qurio.example');
    expect((await request(a).get('/api/status').set('origin', 'https://evil.example')).headers['access-control-allow-origin']).toBeUndefined();
  });

  it('serves the dataset and static assets without a session', async () => {
    const a = await makeApp();
    const data = await request(a).get('/quran.json').expect(200);
    expect(data.body.v).toHaveLength(6236);
    await request(a).get('/css/qurio.css').expect(200);
    await request(a).get('/js/qurio.js').expect(200);
  });

  it('rate-limits the heavy endpoints', async () => {
    const a = await makeApp({ cfg: qfCfg({ DISCOVER_RATE_LIMIT_PER_MIN: '2' }), llm: offlineLlm });
    const agent = await signedIn(a);
    const body = { text: TEXT, consent: true, includeScholarly: false, includeTafsir: false };
    await agent.post('/api/discover').send(body).expect(200);
    await agent.post('/api/discover').send(body).expect(200);
    expect((await agent.post('/api/discover').send(body).expect(429)).body.error.code).toBe('RATE_LIMITED');
  });
});

describe('consent and validation', () => {
  it.each(['/api/analyze', '/api/discover', '/api/qaf/search'])('%s refuses to forward text without explicit consent', async (path) => {
    const agent = await signedIn(await makeApp());
    const body = path === '/api/qaf/search' ? { query: 'patience' } : { text: TEXT };
    const res = await agent.post(path).send(body).expect(400);
    expect(res.body.error.message).toMatch(/consent/i);
    expect((await agent.post(path).send({ ...body, consent: false }).expect(400)).body.error.message).toMatch(/consent/i);
  });

  it('validates input shapes', async () => {
    const agent = await signedIn(await makeApp());
    await agent.post('/api/discover').send({ text: 'hi', consent: true }).expect(400);
    await agent.post('/api/discover').send({ text: TEXT, consent: true, limit: 500 }).expect(400);
    await agent.post('/api/discover').send({ text: TEXT, consent: true, exclude: ['../../etc'] }).expect(400);
  });
});

describe('Quran endpoints', () => {
  it('GET /api/quran/chapters falls back to the dataset when QF is not configured', async () => {
    const cfg = testConfig();
    const res = await request(await makeApp({ cfg, qf: new QuranFoundationClient(cfg) })).get('/api/quran/chapters').expect(200);
    expect(res.body.source).toBe('local-dataset');
    expect(res.body.chapters).toHaveLength(114);
  });

  it('GET /api/quran/chapters uses Quran Foundation when configured', async () => {
    expect((await request(await makeApp()).get('/api/quran/chapters').expect(200)).body.source).toBe('quran-foundation');
  });

  it('GET /api/quran/verse/:key returns a verified verse, 404s unknown keys, 400s junk', async () => {
    const a = await makeApp();
    const ok = await request(a).get('/api/quran/verse/2:255').expect(200);
    expect(ok.body).toMatchObject({ key: '2:255', source: 'quran-foundation', surah: { number: 2 } });
    await request(a).get('/api/quran/verse/2:999').expect(404);
    await request(a).get('/api/quran/verse/abc').expect(400);
    await request(a).get('/api/quran/verse/1:1;DROP').expect(400);
  });

  it('GET /api/quran/tafsir/:key returns tafsir, or 503 when QF is not configured', async () => {
    const agent = await signedIn(await makeApp());
    expect((await agent.get('/api/quran/tafsir/94:5').expect(200)).body.source).toBe('Tafsir Ibn Kathir');
    const cfg = testConfig();
    const none = await signedIn(await makeApp({ cfg, qf: new QuranFoundationClient(cfg) }));
    expect((await none.get('/api/quran/tafsir/94:5').expect(503)).body.error.code).toBe('NOT_CONFIGURED');
  });

  it('POST /api/quran/search finds verses without any external call', async () => {
    const agent = await signedIn(await makeApp());
    const res = await agent.post('/api/quran/search').send({ query: 'despair of the mercy of Allah' }).expect(200);
    expect(res.body.results.map((r: { key: string }) => r.key)).toContain('39:53');
    expect(res.body.results[0].source).toBe('local-dataset');
  });

  it('POST /api/quran/search with expand needs consent', async () => {
    const agent = await signedIn(await makeApp());
    await agent.post('/api/quran/search').send({ query: 'giving up', expand: true }).expect(400);
  });
});

describe('POST /api/discover and /api/analyze end to end', () => {
  const llm = new FakeLlm({
    record_analysis: { summary: 's', themes: [{ key: 'hope', label: 'Hope', confidence: 0.9 }], emotions: [], verseQueries: ['hardship', 'ease'], scholarlyQueries: ['ease after hardship'], needsCare: false },
    choose_verses: { picks: [{ key: '94:5', relevance: 0.9, why: 'Might speak to ease after hardship.' }] },
    write_reflection: { overview: { text: 'Ease and hardship are paired.', cites: ['V1'] }, points: [], relatedTopics: ['Hope'] },
  });

  it('runs the whole pipeline and returns the structured response', async () => {
    const agent = await signedIn(await makeApp({ llm }));
    const res = await agent.post('/api/discover').send({ text: TEXT, consent: true, limit: 3 }).expect(200);
    for (const k of ['input', 'themes', 'summary', 'verses', 'scholarly', 'citations', 'explanation', 'relatedTopics', 'limitations', 'meta']) expect(res.body).toHaveProperty(k);
    expect(res.body.verses[0]).toMatchObject({ key: '94:5', verification: { source: 'quran-foundation' } });
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('POST /api/analyze returns themes and queries only', async () => {
    const agent = await signedIn(await makeApp({ llm }));
    const res = await agent.post('/api/analyze').send({ text: TEXT, consent: true }).expect(200);
    expect(res.body.queries.verse).toEqual(['hardship', 'ease']);
    expect(res.body).not.toHaveProperty('verses');
  });

  it('POST /api/qaf/search returns passages; reports 503 when not signed in to Qaf', async () => {
    const ok = await signedIn(await makeApp());
    expect((await ok.post('/api/qaf/search').send({ query: 'patience', consent: true }).expect(200)).body.results[0].book).toBe('Tafsir al-Tabari');
    const cfg = testConfig({ QAF_TOKEN_FILE: '/tmp/none.json' });
    const no = await signedIn(await makeApp({ cfg, qaf: new QafClient(cfg) }));
    expect((await no.post('/api/qaf/search').send({ query: 'patience', consent: true }).expect(503)).body.error.message).toMatch(/qaf:login/);
  });

  it('does not leak internal details when an upstream fails unexpectedly', async () => {
    const boom = new FakeLlm({ record_analysis: () => { throw new Error('secret-internal-detail'); } });
    const agent = await signedIn(await makeApp({ llm: boom }));
    const res = await agent.post('/api/discover').send({ text: TEXT, consent: true, includeScholarly: false }).expect(200);
    expect(JSON.stringify(res.body)).not.toContain('secret-internal-detail');
    expect(res.body.limitations.join(' ')).toMatch(/simpler keyword method/);
  });
});
