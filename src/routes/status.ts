import { Router } from 'express';
import type { Services } from '../services/container.ts';

export function statusRoutes(svc: Services) {
  const r = Router();
  const started = Date.now();

  // GET /api/status — health check. Reports capability, never secrets.
  r.get('/status', async (req, res) => {
    // ?probe=qf makes one live Quran Foundation call and reports why it failed (no secrets are included).
    let probe: { ok: boolean; error?: string } | undefined;
    if (req.query.probe === 'qf' && svc.qf.configured) {
      try {
        await svc.qf.verse('1:1');
        probe = { ok: true };
      } catch (err) {
        probe = { ok: false, error: (err instanceof Error ? err.message : String(err)).slice(0, 300) };
      }
    }
    res.json({
      ok: true,
      uptimeSec: Math.round((Date.now() - started) / 1000),
      dataset: { verses: svc.index.verses.length, chapters: svc.index.chapters.length },
      services: {
        llm: { configured: svc.llm.configured, model: svc.llm.configured ? svc.llm.model : null },
        quranFoundation: { configured: svc.qf.configured, env: svc.cfg.QF_ENV, ...(probe ? { probe } : {}) },
        qaf: { status: svc.qaf.status },
      },
    });
  });
  return r;
}
