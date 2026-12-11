import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { UnauthorizedError } from '@modelcontextprotocol/sdk/client/auth.js';
import type { Config } from '../config.ts';
import { NotConfiguredError, UpstreamError } from '../lib/errors.ts';
import { TTLCache } from '../lib/cache.ts';
import { log } from '../lib/log.ts';
import { FileOAuthProvider, type PgOAuthProvider } from './qafAuth.ts';

type QafProvider = FileOAuthProvider | PgOAuthProvider;

export interface QafPassage {
  id: string;
  book: string | null;
  author: string | null;
  passage: string;
  /** Volume / page / printed-page reference when Qaf supplies it. */
  reference: string | null;
  url: string | null;
}

export type QafStatus = 'ready' | 'disabled' | 'unauthenticated' | 'unavailable';

/** The slice of the MCP client we rely on; lets tests inject a fake. */
export interface McpLike {
  listTools(): Promise<{ tools: { name: string; description?: string; inputSchema?: unknown }[] }>;
  callTool(params: { name: string; arguments: Record<string, unknown> }, schema?: undefined, opts?: { timeout?: number }): Promise<unknown>;
  close?(): Promise<void>;
}

const pickKey = (props: Record<string, unknown>, candidates: string[]) => candidates.find((c) => c in props);
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : typeof v === 'number' ? String(v) : null);

/** Defensive normaliser: Qaf's payload shape is discovered at runtime rather than assumed. */
export function normalizePassages(result: unknown, max: number): QafPassage[] {
  const r = result as { structuredContent?: unknown; content?: { type: string; text?: string }[]; isError?: boolean };
  let payload: unknown = r?.structuredContent;
  const texts = (r?.content ?? []).filter((c) => c.type === 'text' && c.text).map((c) => c.text!);

  if (payload === undefined) {
    for (const t of texts) {
      try {
        payload = JSON.parse(t);
        break;
      } catch {
        /* not JSON */
      }
    }
  }

  const findArray = (o: unknown, depth = 0): Record<string, unknown>[] | undefined => {
    if (Array.isArray(o)) return o.every((x) => x && typeof x === 'object') ? (o as Record<string, unknown>[]) : undefined;
    if (!o || typeof o !== 'object' || depth > 2) return undefined;
    for (const v of Object.values(o)) {
      const found = findArray(v, depth + 1);
      if (found?.length) return found;
    }
    return undefined;
  };

  const items = findArray(payload);
  if (items?.length) {
    return items.slice(0, max).flatMap((it, i): QafPassage[] => {
      const book = it.book && typeof it.book === 'object' ? (it.book as Record<string, unknown>) : undefined;
      const author = it.author && typeof it.author === 'object' ? (it.author as Record<string, unknown>) : undefined;
      const passage = str(it.text) ?? str(it.passage) ?? str(it.content) ?? str(it.snippet) ?? str(it.excerpt);
      if (!passage) return [];
      const refBits = [
        str(it.volume) && `vol. ${str(it.volume)}`,
        str(it.page) && `p. ${str(it.page)}`,
        str(it.printed_page) && `printed p. ${str(it.printed_page)}`,
        str(it.reference),
      ].filter(Boolean);
      return [
        {
          id: str(it.id) ?? str(it.passage_id) ?? str(it.source_id) ?? `qaf-${i}`,
          book: str(it.book_title) ?? str(it.title) ?? str(book?.title) ?? str(book?.name) ?? str(it.book),
          author: str(it.author_name) ?? str(author?.name) ?? str(it.author),
          passage: passage.slice(0, 1800),
          reference: refBits.length ? refBits.join(', ') : null,
          url: str(it.url) ?? str(it.link) ?? str(it.printed_page_url),
        },
      ];
    });
  }

  // Free-text answer: keep it as one clearly-labelled passage rather than guessing at structure.
  const text = texts.join('\n').trim();
  return text && !r?.isError ? [{ id: 'qaf-text-0', book: null, author: null, passage: text.slice(0, 2500), reference: null, url: null }] : [];
}

/**
 * Qaf = remote MCP server (Streamable HTTP, OAuth 2.1). The backend is the MCP client;
 * browsers never see Qaf tokens. Tool names are discovered at runtime.
 */
export class QafClient {
  readonly #cfg: Config;
  readonly #provider: QafProvider;
  readonly #custom: boolean;
  readonly #connect: () => Promise<McpLike>;
  readonly #cache = new TTLCache<QafPassage[]>({ max: 300, ttlMs: 30 * 60 * 1000 });
  #conn: McpLike | undefined;
  #searchTool: { name: string; queryKey: string; limitKey?: string; extra: Record<string, unknown> } | undefined;
  #status: QafStatus;
  #retryAt = 0;

  constructor(cfg: Config, opts: { connect?: () => Promise<McpLike>; provider?: QafProvider } = {}) {
    this.#cfg = cfg;
    this.#provider = opts.provider ?? new FileOAuthProvider(cfg.QAF_TOKEN_FILE, `http://localhost:${process.env.QAF_LOGIN_PORT ?? 8976}/callback`);
    this.#custom = Boolean(opts.connect);
    this.#connect = opts.connect ?? (() => this.#defaultConnect());
    this.#status = !cfg.QAF_ENABLED ? 'disabled' : cfg.QAF_ACCESS_TOKEN || opts.connect || typeof this.#provider.hasTokens === 'function' || this.#provider.hasTokens ? 'unavailable' : 'unauthenticated';
  }

  /** Settles whether a sign-in is stored (it may live in the database), so status is accurate at start-up. */
  async init(): Promise<void> {
    if (this.#status === 'unavailable' && !(await this.#hasSignIn())) this.#status = 'unauthenticated';
  }

  async #hasSignIn(): Promise<boolean> {
    if (this.#custom || this.#cfg.QAF_ACCESS_TOKEN) return true;
    const h = this.#provider.hasTokens;
    return typeof h === 'function' ? await h.call(this.#provider) : h;
  }

  get status(): QafStatus {
    return this.#status;
  }

  get configured(): boolean {
    return this.#cfg.QAF_ENABLED && this.#status !== 'unauthenticated';
  }

  async #defaultConnect(): Promise<McpLike> {
    const transport = new StreamableHTTPClientTransport(new URL(this.#cfg.QAF_MCP_URL), {
      ...(this.#cfg.QAF_ACCESS_TOKEN
        ? { requestInit: { headers: { authorization: `Bearer ${this.#cfg.QAF_ACCESS_TOKEN}` } } }
        : { authProvider: this.#provider }),
    });
    const client = new Client({ name: 'qurio-backend', version: '0.1.0' });
    await client.connect(transport);
    return client as unknown as McpLike;
  }

  async #ensure(): Promise<McpLike> {
    if (!this.#cfg.QAF_ENABLED) throw new NotConfiguredError('Qaf', 'QAF_ENABLED is false.');
    if (this.#status === 'unauthenticated') {
      throw new NotConfiguredError('Qaf', 'Run `npm run qaf:login` once to sign in with your Qaf account.');
    }
    if (this.#conn && this.#searchTool) return this.#conn;
    if (!(await this.#hasSignIn())) {
      this.#status = 'unauthenticated';
      throw new NotConfiguredError('Qaf', 'Run `npm run qaf:login` once to sign in with your Qaf account.');
    }
    if (Date.now() < this.#retryAt) throw new UpstreamError('qaf', 'temporarily unavailable (backing off)');

    try {
      const conn = await this.#connect();
      const { tools } = await conn.listTools();
      const search = tools.find((t) => /^search/i.test(t.name)) ?? tools.find((t) => /search/i.test(t.name));
      if (!search) throw new UpstreamError('qaf', `no search tool among: ${tools.map((t) => t.name).join(', ')}`);
      const props = ((search.inputSchema as { properties?: Record<string, unknown> } | undefined)?.properties ?? {}) as Record<string, unknown>;
      this.#searchTool = {
        name: search.name,
        queryKey: pickKey(props, ['query', 'q', 'text', 'question']) ?? 'query',
        limitKey: pickKey(props, ['limit', 'max_results', 'top_k', 'n', 'count']),
        extra: {},
      };
      this.#conn = conn;
      this.#status = 'ready';
      return conn;
    } catch (err) {
      this.#conn = undefined;
      this.#retryAt = Date.now() + 60_000;
      if (err instanceof UnauthorizedError) {
        this.#status = 'unauthenticated';
        throw new NotConfiguredError('Qaf', 'Sign-in expired. Run `npm run qaf:login` again.');
      }
      this.#status = 'unavailable';
      if (err instanceof UpstreamError) throw err;
      throw new UpstreamError('qaf', err instanceof Error ? err.message : 'connection failed', undefined, err);
    }
  }

  async search(query: string, limit = 5): Promise<QafPassage[]> {
    const q = query.trim().slice(0, 400);
    if (!q) return [];
    const key = `${limit}:${q.toLowerCase()}`;
    return this.#cache.wrap(key, async () => {
      const conn = await this.#ensure();
      const tool = this.#searchTool!;
      try {
        const res = await conn.callTool(
          { name: tool.name, arguments: { [tool.queryKey]: q, ...(tool.limitKey ? { [tool.limitKey]: limit } : {}) } },
          undefined,
          { timeout: this.#cfg.REQUEST_TIMEOUT_MS * 2 },
        );
        return normalizePassages(res, limit);
      } catch (err) {
        log.warn({ err: err instanceof Error ? err.message : err }, 'qaf search failed');
        if (err instanceof UnauthorizedError) {
          this.#status = 'unauthenticated';
          this.#conn = undefined;
        }
        throw err instanceof UpstreamError || err instanceof NotConfiguredError
          ? err
          : new UpstreamError('qaf', err instanceof Error ? err.message : 'search failed', undefined, err);
      }
    });
  }

  async close(): Promise<void> {
    await this.#conn?.close?.();
    this.#conn = undefined;
  }
}
