/**
 * Connection check. Run: npm run doctor
 * Tests each external service once and prints the exact reason for any failure (secrets redacted).
 */
import { z } from 'zod';
import { config } from '../src/config.ts';
import { createServices } from '../src/services/container.ts';

const svc = createServices();
const secrets = [config.QF_CLIENT_SECRET, config.QF_CLIENT_ID, config.ANTHROPIC_API_KEY, config.LLM_API_KEY, config.QAF_ACCESS_TOKEN].filter((s): s is string => Boolean(s));
const redact = (s: string) => secrets.reduce((t, k) => t.split(k).join('***'), s);

const hint = (msg: string): string => {
  if (/invalid_scope/i.test(msg)) return 'Your QF credentials lack this scope. Set QF_SCOPE=content.quran.read in .env (or ask in the Developer Console).';
  if (/invalid_client|401/.test(msg)) return 'Credentials were rejected. Check the ID/secret, and that QF_ENV matches (production vs prelive).';
  if (/403/.test(msg)) return 'Access denied. Check the key, the model name, and that the API is enabled for your account.';
  if (/404/.test(msg)) return 'Not found. Check the model name (LLM_MODEL) or base URL.';
  if (/400/.test(msg)) return 'The provider rejected the request. Try removing LLM_REASONING_EFFORT, or use a different LLM_MODEL.';
  if (/429/.test(msg)) return 'Rate limit hit. Wait a minute and run again.';
  if (/timed out/i.test(msg)) return 'The request timed out. Check your internet connection or raise REQUEST_TIMEOUT_MS / LLM_TIMEOUT_MS.';
  if (/ENOTFOUND|fetch failed|ECONNREFUSED/i.test(msg)) return 'Could not reach the server. Check your internet connection and the base URL.';
  return '';
};

let failed = 0;
async function check(name: string, configured: boolean, fix: string, fn: () => Promise<string>) {
  if (!configured) {
    console.log(`-  ${name}: not configured. ${fix}`);
    return;
  }
  try {
    console.log(`OK ${name}: ${await fn()}`);
  } catch (err) {
    failed++;
    const msg = redact(err instanceof Error ? err.message : String(err));
    const cause = err instanceof Error && err.cause instanceof Error ? ` (${redact(err.cause.message)})` : '';
    console.log(`X  ${name}: ${msg}${cause}`);
    const h = hint(msg + cause);
    if (h) console.log(`   -> ${h}`);
  }
}

console.log(`QURIO doctor (QF_ENV=${config.QF_ENV}, LLM=${config.llmProvider}${svc.llm.configured ? ` / ${svc.llm.model}` : ''})\n`);

await check('Quran Foundation', svc.qf.configured, 'Set QF_CLIENT_ID and QF_CLIENT_SECRET.', async () => {
  const v = await svc.qf.verse('94:5');
  const t = await svc.qf.tafsir('94:5').then((x) => `tafsir ${x.text.length} chars`).catch((e: Error) => `verse ok, tafsir failed: ${redact(e.message)}`);
  return `verse 94:5 "${v.translation.slice(0, 45)}..." | ${t}`;
});

await check('LLM', svc.llm.configured, 'Set LLM_BASE_URL + LLM_MODEL (+ LLM_API_KEY), or ANTHROPIC_API_KEY.', async () => {
  const r = await svc.llm.structured({
    name: 'ping',
    description: 'Connectivity test.',
    schema: z.object({ ok: z.boolean() }),
    system: 'Set ok to true.',
    user: 'ping',
    maxTokens: 300,
  });
  return `structured JSON works (${JSON.stringify(r)})`;
});

await check('Qaf', config.QAF_ENABLED && svc.qaf.status !== 'unauthenticated', 'Run `npm run qaf:login`, or ignore: the app no longer shows Qaf passages.', async () => {
  const r = await svc.qaf.search('patience', 1);
  return `${r.length} passage(s) returned`;
});

console.log(failed ? `\n${failed} problem(s) found. Fix the lines marked X, then run this again.` : '\nAll configured services work.');
await svc.qaf.close().catch(() => {});
process.exit(failed ? 1 : 0);
