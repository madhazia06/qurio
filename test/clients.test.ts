import { describe, expect, it } from 'vitest';
import { QuranFoundationClient, stripHtml, isVerseKey } from '../src/clients/quranFoundation.ts';
import { QafClient, normalizePassages } from '../src/clients/qaf.ts';
import { NotConfiguredError } from '../src/lib/errors.ts';
import { TTLCache } from '../src/lib/cache.ts';
import { fakeQaf, fakeQfFetch, testConfig } from './helpers.ts';

const cfg = testConfig({ QF_CLIENT_ID: 'cid', QF_CLIENT_SECRET: 'sec' });

describe('Quran Foundation client', () => {
  it('requests one token and reuses it until expiry (single-flight)', async () => {
    const { impl, calls } = fakeQfFetch();
    const qf = new QuranFoundationClient(cfg, impl);
    await Promise.all([qf.verse('94:5'), qf.verse('94:6'), qf.verse('1:1')]);
    await qf.verse('2:255');
    expect(calls.filter((u) => u.endsWith('/oauth2/token'))).toHaveLength(1);
  });

  it('sends client-credentials basic auth and both content headers', async () => {
    const seen: { url: string; init?: RequestInit }[] = [];
    const { impl } = fakeQfFetch();
    const spy = (async (u: RequestInfo | URL, i?: RequestInit) => {
      seen.push({ url: String(u), init: i });
      return impl(u, i);
    }) as typeof fetch;
    await new QuranFoundationClient(cfg, spy).verse('1:1');
    const tokenCall = seen.find((s) => s.url.endsWith('/oauth2/token'))!;
    expect(tokenCall.url).toContain('oauth2.quran.foundation');
    expect(new Headers(tokenCall.init?.headers).get('authorization')).toBe('Basic ' + Buffer.from('cid:sec').toString('base64'));
    expect(String(tokenCall.init?.body)).toContain('grant_type=client_credentials');
    const api = seen.find((s) => s.url.includes('/content/api/v4/verses/by_key/1%3A1'))!;
    const h = new Headers(api.init?.headers);
    expect(h.get('x-auth-token')).toMatch(/^tok-/);
    expect(h.get('x-client-id')).toBe('cid');
  });

  it('refreshes the token once when the API answers 401', async () => {
    let tokens = 0;
    let apiCalls = 0;
    const impl = (async (u: RequestInfo | URL) => {
      const url = String(u);
      if (url.endsWith('/oauth2/token')) return Response.json({ access_token: `t${++tokens}`, expires_in: 3600 });
      apiCalls++;
      return apiCalls === 1
        ? new Response('{}', { status: 401 })
        : Response.json({ verse: { verse_key: '1:1', text_uthmani: 'x', translations: [{ resource_id: 20, text: 'In the name' }] } });
    }) as typeof fetch;
    const v = await new QuranFoundationClient(cfg, impl).verse('1:1');
    expect(v.translation).toBe('In the name');
    expect(tokens).toBe(2);
  });

  it('parses verse, audio and tafsir payloads and strips markup', async () => {
    const qf = new QuranFoundationClient(cfg, fakeQfFetch().impl);
    const v = await qf.verse('94:5');
    expect(v.translation).not.toMatch(/<|foot_note/);
    expect(v.audioUrl).toBe('https://verses.quran.foundation/Alafasy/mp3/94_5.mp3');
    const t = await qf.tafsir('94:5');
    expect(t.text).toBe('Hardship is followed by ease, as explained here.');
    expect(t.sourceName).toBe('Tafsir Ibn Kathir');
    expect((await qf.chapters())[0]?.nameSimple).toBe('Al-Fatihah');
  });

  it('refuses to call out without credentials', async () => {
    const qf = new QuranFoundationClient(testConfig(), fakeQfFetch().impl);
    expect(qf.configured).toBe(false);
    await expect(qf.verse('1:1')).rejects.toBeInstanceOf(NotConfiguredError);
  });

  it('validates verse keys and strips HTML', () => {
    expect(isVerseKey('2:255')).toBe(true);
    for (const bad of ['0:1', '115:1', '2:', '2:0', '../etc', '2:255/..', 'a:b']) expect(isVerseKey(bad)).toBe(false);
    expect(stripHtml('<p>One &amp; two<sup foot_note=1>1</sup></p><p>Three</p>')).toBe('One & two\nThree');
  });
});

describe('Qaf client', () => {
  it('discovers the search tool and normalises structured results', async () => {
    const { client } = fakeQaf();
    const r = await client.search('patience');
    expect(r[0]).toMatchObject({ book: 'Tafsir al-Tabari', author: 'al-Tabari', passage: 'Ease accompanies hardship.', reference: 'vol. 30, p. 5' });
    expect(client.status).toBe('ready');
  });

  it('caches repeated searches (the search allowance is limited)', async () => {
    const { client, searches } = fakeQaf();
    await client.search('Patience');
    await client.search('patience ');
    expect(searches()).toBe(1);
  });

  it('reports not-signed-in instead of failing opaquely', async () => {
    const c = new QafClient(testConfig({ QAF_TOKEN_FILE: '/tmp/definitely-missing-qaf.json' }));
    expect(c.status).toBe('unauthenticated');
    await expect(c.search('patience')).rejects.toBeInstanceOf(NotConfiguredError);
  });

  it('can be disabled', () => {
    expect(new QafClient(testConfig({ QAF_ENABLED: 'false' })).status).toBe('disabled');
  });

  it('copes with different payload shapes', () => {
    const text = (t: string) => ({ content: [{ type: 'text', text: t }] });
    expect(normalizePassages(text(JSON.stringify({ passages: [{ title: 'B', author: { name: 'A' }, content: 'x', url: 'https://q.af/1' }] })), 5)[0]).toMatchObject({ book: 'B', author: 'A', url: 'https://q.af/1' });
    expect(normalizePassages(text('Just prose from the library.'), 5)[0]?.passage).toBe('Just prose from the library.');
    expect(normalizePassages({ content: [], isError: true }, 5)).toEqual([]);
    expect(normalizePassages({ structuredContent: { results: [{ nothing: 1 }] } }, 5)).toEqual([]);
  });
});

describe('TTLCache', () => {
  it('expires entries, evicts the oldest, and shares in-flight work', async () => {
    const c = new TTLCache<number>({ max: 2, ttlMs: 20 });
    c.set('a', 1);
    c.set('b', 2);
    c.set('c', 3);
    expect(c.get('a')).toBeUndefined();
    await new Promise((r) => setTimeout(r, 30));
    expect(c.get('b')).toBeUndefined();
    let runs = 0;
    const slow = () => new Promise<number>((r) => setTimeout(() => r(++runs), 5));
    const [x, y] = await Promise.all([c.wrap('k', slow), c.wrap('k', slow)]);
    expect([x, y, runs]).toEqual([1, 1, 1]);
  });
});
