import { UpstreamError } from './errors.ts';

export interface FetchJsonOptions {
  upstream: string;
  method?: string;
  headers?: Record<string, string>;
  body?: BodyInit;
  timeoutMs: number;
  /** Retries on network errors, 429 and 5xx. Default 2. */
  retries?: number;
  fetchImpl?: typeof fetch;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function fetchJson<T = unknown>(url: string, opts: FetchJsonOptions): Promise<T> {
  const doFetch = opts.fetchImpl ?? fetch;
  const retries = opts.retries ?? 2;
  let lastErr: unknown;

  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await doFetch(url, {
        method: opts.method ?? 'GET',
        headers: { accept: 'application/json', ...opts.headers },
        body: opts.body,
        signal: AbortSignal.timeout(opts.timeoutMs),
      });
      if (res.ok) return (await res.json()) as T;

      const retryable = res.status === 429 || res.status >= 500;
      const detail = (await res.text().catch(() => '')).slice(0, 200);
      const err = new UpstreamError(opts.upstream, `HTTP ${res.status} ${detail}`.trim(), res.status);
      if (!retryable || attempt === retries) throw err;
      lastErr = err;
      const retryAfter = Number(res.headers.get('retry-after'));
      await sleep(Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(retryAfter * 1000, 3000) : 250 * 2 ** attempt);
    } catch (err) {
      if (err instanceof UpstreamError && err.upstreamStatus !== undefined && !(err.upstreamStatus === 429 || err.upstreamStatus >= 500)) {
        throw err;
      }
      lastErr = err;
      if (attempt === retries) break;
      await sleep(250 * 2 ** attempt);
    }
  }
  if (lastErr instanceof UpstreamError) throw lastErr;
  const reason = lastErr instanceof Error ? lastErr.name === 'TimeoutError' ? 'request timed out' : lastErr.message : 'unknown error';
  throw new UpstreamError(opts.upstream, reason, undefined, lastErr);
}
