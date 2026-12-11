import { Router } from 'express';
import { z } from 'zod';
import { AppError, NotConfiguredError } from '../lib/errors.ts';
import { log } from '../lib/log.ts';
import { consent, parse, verseKeySchema } from '../middleware/validate.ts';
import { analyze, localAnalysis } from '../services/analyze.ts';
import type { Services } from '../services/container.ts';

const SearchBody = z.object({
  query: z.string().trim().min(2).max(500),
  limit: z.number().int().min(1).max(20).default(8),
  exclude: z.array(verseKeySchema).max(200).default([]),
  /** Use the language model to expand the query (sends the query text to the LLM). */
  expand: z.boolean().default(false),
  consent: consent.optional(),
});

export function quranRoutes(svc: Services) {
  const r = Router();
  const { index, qf } = svc;

  // GET /api/quran/chapters — all 114 surahs (Quran Foundation, falling back to the bundled dataset).
  r.get('/quran/chapters', async (_req, res) => {
    if (qf.configured) {
      try {
        const chapters = await qf.chapters();
        res.set('Cache-Control', 'public, max-age=86400').json({ source: 'quran-foundation', chapters });
        return;
      } catch (err) {
        log.warn({ err: err instanceof Error ? err.message : err }, 'chapters: QF failed, using local');
      }
    }
    res.set('Cache-Control', 'public, max-age=86400').json({
      source: 'local-dataset',
      chapters: index.chapters.map((c) => ({
        id: c.number, nameSimple: c.nameEnglish, nameArabic: c.nameArabic, translatedName: c.translatedName, versesCount: c.verseCount,
      })),
    });
  });

  // GET /api/quran/verse/:key — one verse, verified against Quran Foundation when available.
  r.get('/quran/verse/:key', async (req, res) => {
    const key = parse(verseKeySchema, req.params.key);
    const local = index.get(key);
    if (!local) throw new AppError(404, 'VERSE_NOT_FOUND', `There is no verse ${key}.`);
    const chapter = index.chapter(local.surah)!;
    const base = { key, surah: { number: chapter.number, nameArabic: chapter.nameArabic, nameEnglish: chapter.nameEnglish, translatedName: chapter.translatedName } };

    if (qf.configured) {
      try {
        const v = await qf.verse(key);
        res.json({ ...base, arabic: v.arabic, translation: v.translation, translationSource: 'Saheeh International', audioUrl: v.audioUrl, source: 'quran-foundation' });
        return;
      } catch (err) {
        log.warn({ err: err instanceof Error ? err.message : err, key }, 'verse: QF failed, using local');
      }
    }
    res.json({ ...base, arabic: local.arabic, translation: local.translation, translationSource: 'Saheeh International', audioUrl: null, source: 'local-dataset' });
  });

  // GET /api/quran/tafsir/:key — tafsir needs the Quran Foundation API.
  r.get('/quran/tafsir/:key', svc.sessions.require, async (req, res) => {
    const key = parse(verseKeySchema, req.params.key);
    if (!index.has(key)) throw new AppError(404, 'VERSE_NOT_FOUND', `There is no verse ${key}.`);
    if (!qf.configured) throw new NotConfiguredError('Quran Foundation API', 'Tafsir requires QF_CLIENT_ID and QF_CLIENT_SECRET.');
    const tafsirId = req.query.tafsirId ? parse(z.coerce.number().int().positive(), req.query.tafsirId) : undefined;
    const t = await qf.tafsir(key, tafsirId);
    res.json({ key, source: t.sourceName ?? `Tafsir #${t.sourceId}`, sourceId: t.sourceId, text: t.text });
  });

  // POST /api/quran/search — hybrid lexical search over the Quran dataset.
  r.post('/quran/search', svc.sessions.require, async (req, res) => {
    const body = parse(SearchBody, req.body);
    if (body.expand && body.consent !== true) {
      throw new AppError(400, 'INVALID_INPUT', 'consent: true is required when expand is enabled, because the query is sent to the language model.');
    }
    const analysis = body.expand && svc.llm.configured ? await analyze(body.query, svc.llm) : localAnalysis(body.query);
    const terms = [
      ...analysis.verseQueries.map((t) => ({ t, w: 1 })),
      ...(analysis.verseQueries.length ? [] : body.query.toLowerCase().match(/[a-z']{3,}/g)?.map((t) => ({ t })) ?? []),
    ];
    const hits = index.search(terms, { limit: body.limit, exclude: new Set(body.exclude) });
    res.json({
      query: body.query,
      themes: analysis.themes,
      mode: analysis.mode === 'llm' ? 'hybrid-llm' : 'lexical',
      results: hits.map((h) => {
        const v = index.verses[h.idx]!;
        const ch = index.chapter(v.surah)!;
        return {
          key: v.key, surah: { number: ch.number, nameEnglish: ch.nameEnglish, nameArabic: ch.nameArabic },
          arabic: v.arabic, translation: v.translation, translationSource: 'Saheeh International',
          score: Math.round(h.score * 100) / 100, source: 'local-dataset',
        };
      }),
    });
  });

  return r;
}
