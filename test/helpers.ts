import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { z } from 'zod';
import request from 'supertest';
import { createApp } from '../src/app.ts';
import { createServices } from '../src/services/container.ts';
import { buildConfig } from '../src/config.ts';
import { getQuranIndex } from '../src/data/quran.ts';
import { QuranFoundationClient } from '../src/clients/quranFoundation.ts';
import { QafClient, type McpLike } from '../src/clients/qaf.ts';
import type { Llm, StructuredRequest } from '../src/services/llm.ts';
import type { Services } from '../src/services/container.ts';

export const testConfig = (extra: Record<string, string> = {}) => {
  const dir = mkdtempSync(join(tmpdir(), 'qurio-test-'));
  return buildConfig({
    NODE_ENV: 'test',
    SESSION_SECRET: 'test-session-secret-0123456789abcdef',
    USERS_FILE: join(dir, 'users.json'),
    USER_DATA_DIR: join(dir, 'user-data'),
    QAF_TOKEN_FILE: '/tmp/qurio-test-qaf.json',
    ...extra,
  });
};

/** A scripted fake LLM: returns canned payloads keyed by tool name, validated by the real schema. */
export class FakeLlm implements Llm {
  readonly configured = true;
  readonly model = 'fake-model';
  calls: { name: string; user: string }[] = [];
  readonly responses: Record<string, unknown>;
  constructor(responses: Record<string, unknown>) {
    this.responses = responses;
  }
  async structured<T>(req: StructuredRequest<T>): Promise<T> {
    this.calls.push({ name: req.name, user: req.user });
    const r = this.responses[req.name];
    if (r === undefined) throw new Error(`no fake for ${req.name}`);
    const payload = typeof r === 'function' ? r(req as StructuredRequest<unknown>) : r;
    return (req.schema as z.ZodType<T>).parse(payload);
  }
}

export const offlineLlm: Llm = {
  configured: false,
  model: 'none',
  async structured() {
    throw new Error('not configured');
  },
};

/** fetch stub that serves Quran Foundation OAuth + content responses for any verse. */
export function fakeQfFetch(opts: { arabicFor?: (key: string) => string; failVerses?: boolean } = {}) {
  const idx = getQuranIndex();
  const calls: string[] = [];
  const impl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push(url);
    const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json' } });
    if (url.endsWith('/oauth2/token')) return json({ access_token: 'tok-' + calls.length, expires_in: 3600 });
    const headers = new Headers(init?.headers);
    if (!headers.get('x-auth-token') || !headers.get('x-client-id')) return json({ message: 'unauthorized' }, 401);
    const verse = url.match(/\/verses\/by_key\/([\d%A]+)/);
    if (verse) {
      if (opts.failVerses) return json({ error: 'boom' }, 500);
      const key = decodeURIComponent(verse[1]!);
      const v = idx.get(key)!;
      return json({
        verse: {
          verse_key: key,
          text_uthmani: opts.arabicFor?.(key) ?? v.arabic,
          translations: [{ resource_id: 20, text: v.translation + '<sup foot_note=1>1</sup>' }],
          audio: { url: `Alafasy/mp3/${key.replace(':', '_')}.mp3` },
        },
      });
    }
    const tafsir = url.match(/\/tafsirs\/(\d+)\/by_ayah\/([\d%A]+)/);
    if (tafsir) return json({ tafsir: { resource_id: Number(tafsir[1]), resource_name: 'Tafsir Ibn Kathir', text: '<p>Hardship is followed by ease, as explained here.</p>' } });
    if (url.includes('/chapters')) return json({ chapters: [{ id: 1, name_simple: 'Al-Fatihah', name_arabic: 'الفاتحة', verses_count: 7, revelation_place: 'makkah', translated_name: { name: 'The Opener' } }] });
    return json({}, 404);
  }) as typeof fetch;
  return { impl, calls };
}

export function fakeQaf(cfg = testConfig(), passages: unknown = [{ id: 'p1', book: 'Tafsir al-Tabari', author: 'al-Tabari', text: 'Ease accompanies hardship.', volume: 30, page: 5 }]) {
  let searches = 0;
  const mcp: McpLike = {
    async listTools() {
      return { tools: [{ name: 'search', inputSchema: { properties: { query: {}, limit: {} } } }] };
    },
    async callTool() {
      searches++;
      return { structuredContent: { results: passages } };
    },
  };
  return { client: new QafClient(cfg, { connect: async () => mcp }), searches: () => searches };
}

export function makeServices(parts: Partial<Services> & { qfFetch?: typeof fetch } = {}): Services {
  const cfg = parts.cfg ?? testConfig({ QF_CLIENT_ID: 'cid', QF_CLIENT_SECRET: 'sec' });
  return createServices({
    ...parts,
    cfg,
    index: getQuranIndex(),
    qf: parts.qf ?? new QuranFoundationClient(cfg, parts.qfFetch ?? fakeQfFetch().impl),
    qaf: parts.qaf ?? fakeQaf(cfg).client,
    llm: parts.llm ?? offlineLlm,
  });
}

/** App with the three test accounts seeded. */
export async function makeApp(parts: Partial<Services> & { qfFetch?: typeof fetch } = {}) {
  const services = makeServices(parts);
  await services.users.seedTestUsers();
  return createApp(services);
}

/** A supertest agent that is already signed in (cookies persist across calls). */
export async function signedIn(app: ReturnType<typeof createApp>, username = 'amina', password = 'Amina#2026') {
  const agent = request.agent(app);
  await agent.post('/api/auth/login').send({ username, password }).expect(200);
  return agent;
}
