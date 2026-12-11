import { Router } from 'express';
import type { Services } from '../services/container.ts';

export function statusRoutes(svc: Services) {
  const r = Router();
  const started = Date.now();

  // GET /api/status — health check. Reports capability, never secrets.
  r.get('/status', (_req, res) => {
    res.json({
      ok: true,
      uptimeSec: Math.round((Date.now() - started) / 1000),
      dataset: { verses: svc.index.verses.length, chapters: svc.index.chapters.length },
      services: {
        llm: { configured: svc.llm.configured, model: svc.llm.configured ? svc.llm.model : null },
        quranFoundation: { configured: svc.qf.configured, env: svc.cfg.QF_ENV },
        qaf: { status: svc.qaf.status },
      },
    });
  });
  return r;
}
