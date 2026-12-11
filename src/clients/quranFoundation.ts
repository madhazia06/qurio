import type { Config } from '../config.ts';
import { NotConfiguredError, UpstreamError } from '../lib/errors.ts';
import { TTLCache } from '../lib/cache.ts';
import { fetchJson } from '../lib/http.ts';

export interface QfVerse {
  key: string;
  arabic: string;
  translation: string;
  translationId: number;
  audioUrl: string | null;
}

export interface QfTafsir {
  key: string;
  sourceId: number;
  sourceName: string | null;
  /** Plain text (HTML stripped). */
  text: string;
}

export interface QfChapter {
  id: number;
  nameSimple: string;
  nameArabic: string;
  translatedName: string;
  versesCount: number;
  revelationPlace: string;
}

interface Token {
  value: string;
  expiresAt: number;
}

const VERSE_KEY = /^(?:[1-9]|[1-9]\d|10\d|11[0-4]):[1-9]\d{0,2}$/;
export const isVerseKey = (k: string) => VERSE_KEY.test(k);

export function stripHtml(html: string): string {
  return html
    .replace(/<sup[^>]*>.*?<\/sup>/gis, '')
    .replace(/<\/(p|div|h\d|li)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Quran Foundation Content API client.
 * Auth: OAuth 2.0 client credentials; every call carries `x-auth-token` + `x-client-id`.
 * The token is cached until shortly before expiry, and refreshed once on a 401.
 */
export class QuranFoundationClient {
  readonly #cfg: Config;
  readonly #fetch: typeof fetch;
  #token: Token | undefined;
  #pendingToken: Promise<Token> | undefined;
  readonly #cache = new TTLCache<unknown>({ max: 2000, ttlMs: 6 * 60 * 60 * 1000 });

  constructor(cfg: Config, fetchImpl: typeof fetch = fetch) {
    this.#cfg = cfg;
    this.#fetch = fetchImpl;
  }

  get configured(): boolean {
    return this.#cfg.qf.configured;
  }

  async #getToken(force = false): Promise<string> {
    if (!this.configured) {
      throw new NotConfiguredError('Quran Foundation API', 'Set QF_CLIENT_ID and QF_CLIENT_SECRET.');
    }
    if (!force && this.#token && this.#token.expiresAt - 60_000 > Date.now()) return this.#token.value;
    // Single-flight: concurrent requests share one token request.
    this.#pendingToken ??= this.#requestToken().finally(() => {
      this.#pendingToken = undefined;
    });
    this.#token = await this.#pendingToken;
    return this.#token.value;
  }

  async #requestToken(): Promise<Token> {
    const { auth, clientId, clientSecret } = this.#cfg.qf;
    const basic = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');
    const res = await fetchJson<{ access_token: string; expires_in: number }>(`${auth}/oauth2/token`, {
      upstream: 'quran-foundation-oauth',
      method: 'POST',
      headers: { authorization: `Basic ${basic}`, 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'client_credentials', scope: this.#cfg.QF_SCOPE }),
      timeoutMs: this.#cfg.REQUEST_TIMEOUT_MS,
      retries: 1,
      fetchImpl: this.#fetch,
    });
    if (!res.access_token) throw new UpstreamError('quran-foundation-oauth', 'no access_token in response');
    return { value: res.access_token, expiresAt: Date.now() + (res.expires_in ?? 3600) * 1000 };
  }

  async #get<T>(path: string, query: Record<string, string | number | boolean> = {}): Promise<T> {
    const qs = new URLSearchParams(Object.entries(query).map(([k, v]) => [k, String(v)])).toString();
    const url = `${this.#cfg.qf.api}/content/api/v4${path}${qs ? `?${qs}` : ''}`;
    const cacheKey = url;
    const hit = this.#cache.get(cacheKey);
    if (hit) return hit as T;

    const call = async (force: boolean) =>
      fetchJson<T>(url, {
        upstream: 'quran-foundation',
        headers: { 'x-auth-token': await this.#getToken(force), 'x-client-id': this.#cfg.qf.clientId! },
        timeoutMs: this.#cfg.REQUEST_TIMEOUT_MS,
        fetchImpl: this.#fetch,
      });

    let data: T;
    try {
      data = await call(false);
    } catch (err) {
      // Expired/revoked token: refresh once, then retry.
      if (err instanceof UpstreamError && (err.upstreamStatus === 401 || err.upstreamStatus === 403)) {
        data = await call(true);
      } else {
        throw err;
      }
    }
    this.#cache.set(cacheKey, data);
    return data;
  }

  async chapters(): Promise<QfChapter[]> {
    const r = await this.#get<{
      chapters: { id: number; name_simple: string; name_arabic: string; verses_count: number; revelation_place: string; translated_name?: { name?: string } }[];
    }>('/chapters', { language: 'en' });
    return r.chapters.map((c) => ({
      id: c.id,
      nameSimple: c.name_simple,
      nameArabic: c.name_arabic,
      translatedName: c.translated_name?.name ?? '',
      versesCount: c.verses_count,
      revelationPlace: c.revelation_place,
    }));
  }

  async verse(key: string, translationId = this.#cfg.QF_TRANSLATION_ID): Promise<QfVerse> {
    const r = await this.#get<{
      verse: {
        verse_key: string;
        text_uthmani?: string;
        translations?: { text: string; resource_id: number }[];
        audio?: { url?: string } | null;
      };
    }>(`/verses/by_key/${encodeURIComponent(key)}`, {
      language: 'en',
      words: false,
      translations: translationId,
      fields: 'text_uthmani',
      audio: this.#cfg.QF_RECITATION_ID,
    });
    const v = r.verse;
    const tr = v.translations?.find((t) => t.resource_id === translationId) ?? v.translations?.[0];
    if (!v.text_uthmani || !tr) throw new UpstreamError('quran-foundation', `incomplete verse payload for ${key}`);
    return {
      key: v.verse_key,
      arabic: v.text_uthmani,
      translation: stripHtml(tr.text),
      translationId,
      audioUrl: absoluteAudio(v.audio?.url),
    };
  }

  async tafsir(key: string, tafsirId = this.#cfg.QF_TAFSIR_ID): Promise<QfTafsir> {
    const r = await this.#get<{ tafsir?: { text?: string; resource_id?: number; resource_name?: string } }>(
      `/tafsirs/${tafsirId}/by_ayah/${encodeURIComponent(key)}`,
    );
    const t = r.tafsir;
    if (!t?.text) throw new UpstreamError('quran-foundation', `no tafsir for ${key}`);
    return { key, sourceId: tafsirId, sourceName: t.resource_name ?? null, text: stripHtml(t.text) };
  }
}

function absoluteAudio(url: string | undefined | null): string | null {
  if (!url) return null;
  return /^https?:\/\//.test(url) ? url : `https://verses.quran.foundation/${url.replace(/^\/+/, '')}`;
}
