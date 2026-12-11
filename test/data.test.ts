import { describe, expect, it } from 'vitest';
import { getQuranIndex, normalizeArabic, stem, tokenize } from '../src/data/quran.ts';
import { detectThemes } from '../src/data/themes.ts';

const idx = getQuranIndex();

describe('Quran dataset', () => {
  it('contains all 114 surahs and 6,236 verses', () => {
    expect(idx.chapters).toHaveLength(114);
    expect(idx.verses).toHaveLength(6236);
    expect(idx.chapter(2)?.verseCount).toBe(286);
    expect(idx.chapter(114)?.nameEnglish).toBeTruthy();
  });

  it('looks verses up by key and rejects non-existent keys', () => {
    expect(idx.get('94:5')?.translation).toMatch(/hardship/i);
    expect(idx.has('2:286')).toBe(true);
    expect(idx.has('2:287')).toBe(false);
    expect(idx.has('115:1')).toBe(false);
  });
});

describe('search', () => {
  it('finds verses by phrase, ignoring stop-words in the query', () => {
    const keys = idx.search([{ t: 'despair of the mercy', w: 2 }], { limit: 5 }).map((h) => idx.verses[h.idx]!.key);
    expect(keys).toContain('39:53');
  });

  it('retrieves hardship-and-ease verses for a hardship query', () => {
    const keys = idx.search([{ t: 'hardship' }, { t: 'ease' }], { limit: 6 }).map((h) => idx.verses[h.idx]!.key);
    expect(keys).toEqual(expect.arrayContaining(['94:5', '94:6']));
  });

  it('honours exclusions and the per-surah cap', () => {
    const all = idx.search([{ t: 'patient' }, { t: 'patience' }], { limit: 10 });
    const perSurah = new Map<number, number>();
    for (const h of all) perSurah.set(idx.verses[h.idx]!.surah, (perSurah.get(idx.verses[h.idx]!.surah) ?? 0) + 1);
    expect(Math.max(...perSurah.values())).toBeLessThanOrEqual(2);

    const first = idx.verses[all[0]!.idx]!.key;
    const again = idx.search([{ t: 'patient' }, { t: 'patience' }], { limit: 10, exclude: new Set([first]) });
    expect(again.map((h) => idx.verses[h.idx]!.key)).not.toContain(first);
  });

  it('returns nothing for gibberish and never crashes on empty input', () => {
    expect(idx.search([{ t: 'zzzqqqxxx' }])).toEqual([]);
    expect(idx.search([])).toEqual([]);
    expect(idx.search([{ t: '' }, { t: 'the' }])).toEqual([]);
  });

  it('stems and tokenises consistently', () => {
    expect(stem('patiently')).toBe(stem('patient'));
    expect(tokenize("Don't DESPAIR, friends!")).toContain('despair');
  });
});

describe('Arabic normalisation', () => {
  it('ignores diacritics and letter variants so sources can be compared', () => {
    expect(normalizeArabic('بِسۡمِ ٱللَّهِ')).toBe(normalizeArabic('بسم الله'));
    expect(normalizeArabic('أَنَا')).toBe(normalizeArabic('انا'));
  });
});

describe('theme detection', () => {
  it('detects themes from the example journal entry', () => {
    const t = detectThemes('I am working very hard, but I am not getting the results I expected. I feel hopeless and worried about my future.');
    expect(t).toEqual(expect.arrayContaining(['hope', 'trust']));
  });
});
