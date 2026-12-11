import { Router } from 'express';
import { z } from 'zod';
import { consent, parse, verseKeySchema } from '../middleware/validate.ts';
import { analyze } from '../services/analyze.ts';
import { discover } from '../services/discover.ts';
import type { Services } from '../services/container.ts';
import { AppError } from '../lib/errors.ts';

const text = z.string().trim().min(3, 'Write a little more.').max(4000);

const AnalyzeBody = z.object({ text, consent });
const DiscoverBody = z.object({
  text,
  consent,
  limit: z.number().int().min(1).max(10).default(6),
  exclude: z.array(verseKeySchema).max(200).default([]),
  includeScholarly: z.boolean().default(true),
  includeTafsir: z.boolean().default(true),
});
const QafBody = z.object({ query: z.string().trim().min(2).max(400), limit: z.number().int().min(1).max(10).default(5), consent });

export function discoverRoutes(svc: Services, limiter: import('express').RequestHandler) {
  const r = Router();

  // POST /api/analyze — themes and search queries only.
  r.post('/analyze', svc.sessions.require, limiter, async (req, res) => {
    const body = parse(AnalyzeBody, req.body);
    const a = await analyze(body.text, svc.llm);
    res.json({
      input: { text: body.text },
      summary: a.summary,
      themes: a.themes,
      emotions: a.emotions,
      queries: { verse: a.verseQueries, scholarly: a.scholarlyQueries },
      needsCare: a.needsCare,
      mode: a.mode,
    });
  });

  // POST /api/discover — the full retrieval-augmented pipeline.
  r.post('/discover', svc.sessions.require, limiter, async (req, res) => {
    const body = parse(DiscoverBody, req.body);
    const { consent: _c, ...input } = body;
    res.set('Cache-Control', 'no-store').json(await discover(input, svc));
  });

  // POST /api/qaf/search — classical Islamic literature via Qaf.
  r.post('/qaf/search', svc.sessions.require, limiter, async (req, res) => {
    const body = parse(QafBody, req.body);
    if (!svc.cfg.QAF_ENABLED) throw new AppError(503, 'NOT_CONFIGURED', 'Qaf search is disabled.');
    const results = await svc.qaf.search(body.query, body.limit);
    res.json({ query: body.query, source: 'qaf', results });
  });

  return r;
}
