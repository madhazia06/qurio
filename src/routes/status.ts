import { Router } from 'express';
import { z } from 'zod';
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
    // ?probe=llm makes one tiny language-model call and reports why it failed (no secrets are included).
    let llmProbe: { ok: boolean; error?: string; ms: number } | undefined;
    if (req.query.probe === 'llm' && svc.llm.configured) {
      const t0 = Date.now();
      try {
        await svc.llm.structured({ system: 'Reply with the JSON object {"ok":true}.', user: 'ping', schema: z.object({ ok: z.boolean() }), maxTokens: 50 } as never);
        llmProbe = { ok: true, ms: Date.now() - t0 };
      } catch (err) {
        llmProbe = { ok: false, error: (err instanceof Error ? err.message : String(err)).slice(0, 300), ms: Date.now() - t0 };
      }
    }
    res.json({
      ok: true,
      uptimeSec: Math.round((Date.now() - started) / 1000),
      dataset: { verses: svc.index.verses.length, chapters: svc.index.chapters.length },
      services: {
        llm: { configured: svc.llm.configured, model: svc.llm.configured ? svc.llm.model : null, ...(llmProbe ? { probe: llmProbe } : {}) },
        quranFoundation: { configured: svc.qf.configured, env: svc.cfg.QF_ENV, ...(probe ? { probe } : {}) },
        qaf: { status: svc.qaf.status },
      },
    });
  });
  return r;
}
