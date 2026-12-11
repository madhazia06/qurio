import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from '../lib/paths.ts';

export interface Chapter {
  number: number;
  nameArabic: string;
  nameEnglish: string;
  translatedName: string;
  verseCount: number;
}

export interface LocalVerse {
  idx: number;
  key: string; // "2:255"
  surah: number;
  ayah: number;
  arabic: string;
  translation: string;
}

export interface SearchTerm {
  /** A word or short phrase expected in the English translation. */
  t: string;
  /** Relative weight (default 1). */
  w?: number;
}

export interface SearchHit {
  idx: number;
  score: number;
}

type RawDataset = { s: [number, string, string, string][]; v: [number, number, string, string][] };

const STOP = new Set(
  'a an and are as at be been but by can did do does for from had has have how i if in into is it its just me my not of on or our so than that the their them then there these they this to us was we were what when where which who why will with would you your about am feel feeling being really very lately today quran say says said describe allah lord people indeed'.split(' '),
);

/** Light, deterministic suffix stripper. Only needs to be consistent between index and query. */
export function stem(w: string): string {
  if (w.length <= 3) return w;
  if (w.endsWith('ies') && w.length > 4) return w.slice(0, -3) + 'y';
  for (const suf of ['ingly', 'ing', 'ed', 'es', 'ly', 's']) {
    if (w.endsWith(suf) && w.length - suf.length >= 3) return w.slice(0, -suf.length);
  }
  return w;
}

export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z' ]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 1)
    .map((w) => stem(w.replace(/'s$/, '')));
}

/** Strip harakat, tatweel and normalise letter variants so Arabic text can be compared across sources. */
export function normalizeArabic(s: string): string {
  return s
    .replace(/[ؐ-ًؚ-ٰٟۖ-ۭ࣓-ࣿ]/g, '')
    .replace(/ـ/g, '')
    .replace(/[ٱأإآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/[^؀-ۿ]/g, '')
    .trim();
}

export class QuranIndex {
  readonly chapters: Chapter[];
  readonly verses: LocalVerse[];
  readonly #byKey = new Map<string, LocalVerse>();
  readonly #postings = new Map<string, [number, number][]>();
  readonly #stemmed: string[];
  readonly #len: Float32Array;
  readonly #avgLen: number;
  readonly #idfCache = new Map<string, number>();

  constructor(raw: RawDataset) {
    this.chapters = raw.s.map(([n, ar, en, tr]) => ({
      number: n,
      nameArabic: ar,
      nameEnglish: en,
      translatedName: tr,
      verseCount: raw.v.filter((v) => v[0] === n).length,
    }));
    this.verses = raw.v.map(([surah, ayah, arabic, translation], idx) => ({
      idx,
      key: `${surah}:${ayah}`,
      surah,
      ayah,
      arabic,
      translation,
    }));
    this.#stemmed = new Array<string>(this.verses.length);
    this.#len = new Float32Array(this.verses.length);

    let total = 0;
    for (const v of this.verses) {
      this.#byKey.set(v.key, v);
      const toks = tokenize(v.translation);
      this.#stemmed[v.idx] = ' ' + toks.join(' ') + ' ';
      this.#len[v.idx] = toks.length;
      total += toks.length;
      const tf = new Map<string, number>();
      for (const t of toks) tf.set(t, (tf.get(t) ?? 0) + 1);
      for (const [t, c] of tf) {
        let list = this.#postings.get(t);
        if (!list) this.#postings.set(t, (list = []));
        list.push([v.idx, c]);
      }
    }
    this.#avgLen = total / this.verses.length;
  }

  static fromFile(path = join(ROOT, 'data', 'quran.json')): QuranIndex {
    return new QuranIndex(JSON.parse(readFileSync(path, 'utf8')) as RawDataset);
  }

  get(key: string): LocalVerse | undefined {
    return this.#byKey.get(key);
  }

  has(key: string): boolean {
    return this.#byKey.has(key);
  }

  chapter(n: number): Chapter | undefined {
    return this.chapters[n - 1];
  }

  #idf(token: string): number {
    const cached = this.#idfCache.get(token);
    if (cached !== undefined) return cached;
    const df = this.#postings.get(token)?.length ?? 0;
    const v = df ? Math.log(1 + (this.verses.length - df + 0.5) / (df + 0.5)) : 0;
    this.#idfCache.set(token, v);
    return v;
  }

  /**
   * BM25 over the English translation with weighted terms and phrase support.
   * `perSurahCap` keeps results diverse; very short verses (e.g. disjoined letters) are skipped.
   */
  search(
    terms: SearchTerm[],
    opts: { limit?: number; exclude?: ReadonlySet<string>; perSurahCap?: number; minWords?: number } = {},
  ): SearchHit[] {
    const { limit = 10, exclude, perSurahCap = 2, minWords = 6 } = opts;
    const k1 = 1.4;
    const b = 0.75;
    const scores = new Map<number, number>();
    const matched = new Map<number, number>();

    for (const { t, w = 1 } of terms) {
      const all = tokenize(t);
      const content = all.filter((x) => !STOP.has(x));
      if (!content.length) continue;
      // A phrase is matched on adjacent tokens *including* stop-words ("despair of the mercy").
      const phrase = all.length > 1;
      const lead = content.reduce((best, x) => (this.#idf(x) > this.#idf(best) ? x : best), content[0]!);
      const idf = this.#idf(lead) * (phrase ? 1.6 : 1);
      if (!idf) continue;
      const needle = phrase ? ' ' + all.join(' ') + ' ' : '';

      for (const [idx, tf] of this.#postings.get(lead) ?? []) {
        if (phrase && !this.#stemmed[idx]!.includes(needle)) continue;
        const norm = tf + k1 * (1 - b + (b * this.#len[idx]!) / this.#avgLen);
        const s = w * idf * ((tf * (k1 + 1)) / norm);
        scores.set(idx, (scores.get(idx) ?? 0) + s);
        matched.set(idx, (matched.get(idx) ?? 0) + 1);
      }
    }

    const ranked: SearchHit[] = [];
    for (const [idx, s] of scores) {
      const v = this.verses[idx]!;
      if (this.#len[idx]! < minWords || exclude?.has(v.key)) continue;
      // Reward verses that satisfy several independent terms (coordination factor).
      ranked.push({ idx, score: s * (1 + 0.25 * ((matched.get(idx) ?? 1) - 1)) });
    }
    ranked.sort((a, b2) => b2.score - a.score);

    const perSurah = new Map<number, number>();
    const out: SearchHit[] = [];
    for (const hit of ranked) {
      const surah = this.verses[hit.idx]!.surah;
      const n = (perSurah.get(surah) ?? 0) + 1;
      if (n > perSurahCap) continue;
      perSurah.set(surah, n);
      out.push(hit);
      if (out.length >= limit) break;
    }
    return out;
  }
}

let shared: QuranIndex | undefined;
export function getQuranIndex(): QuranIndex {
  return (shared ??= QuranIndex.fromFile());
}
