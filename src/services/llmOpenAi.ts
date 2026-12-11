import { z } from 'zod';
import type { Config } from '../config.ts';
import { NotConfiguredError, UpstreamError } from '../lib/errors.ts';
import { fetchJson } from '../lib/http.ts';
import type { Llm, StructuredRequest } from './llm.ts';

interface ChatResponse {
  choices?: { message?: { content?: string | null } }[];
}

/** Pull the first JSON object out of a model reply, tolerating ``` fences and stray prose. */
export function extractJson(text: string): unknown {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i)?.[1] ?? text;
  const start = fenced.indexOf('{');
  const end = fenced.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('no JSON object found');
  return JSON.parse(fenced.slice(start, end + 1));
}

/**
 * Works with any OpenAI-compatible /chat/completions endpoint: Google Gemini, Groq,
 * OpenRouter, a local Ollama, and so on. Structured output is requested as JSON that is
 * validated against the same Zod schema, with one automatic repair retry.
 */
export class OpenAiCompatLlm implements Llm {
  readonly #cfg: Config;
  readonly #fetch: typeof fetch;
  readonly model: string;

  constructor(cfg: Config, fetchImpl: typeof fetch = fetch) {
    this.#cfg = cfg;
    this.#fetch = fetchImpl;
    this.model = cfg.LLM_MODEL ?? '';
  }

  get configured(): boolean {
    return Boolean(this.#cfg.LLM_BASE_URL && this.#cfg.LLM_MODEL);
  }

  async structured<T>(req: StructuredRequest<T>): Promise<T> {
    if (!this.configured) throw new NotConfiguredError('LLM', 'Set LLM_BASE_URL and LLM_MODEL.');
    try {
      return await this.#run(this.model, req);
    } catch (err) {
      const fallback = this.#cfg.LLM_FALLBACK_MODEL;
      const transient = err instanceof UpstreamError && (err.upstreamStatus === undefined || err.upstreamStatus === 429 || err.upstreamStatus >= 500);
      if (fallback && fallback !== this.model && transient) return this.#run(fallback, req);
      throw err;
    }
  }

  async #run<T>(model: string, req: StructuredRequest<T>): Promise<T> {
    const { $schema: _omit, ...schema } = z.toJSONSchema(req.schema) as Record<string, unknown>;
    const system = `${req.system}\n\nReturn ONLY one JSON object (no prose, no code fences) that conforms to this JSON Schema:\n${JSON.stringify(schema)}`;
    const messages: { role: string; content: string }[] = [
      { role: 'system', content: system },
      { role: 'user', content: req.user },
    ];

    let lastError = 'unknown';
    for (let attempt = 0; attempt < 2; attempt++) {
      const res = await fetchJson<ChatResponse>(`${this.#cfg.LLM_BASE_URL!.replace(/\/+$/, '')}/chat/completions`, {
        upstream: 'llm',
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(this.#cfg.LLM_API_KEY ? { authorization: `Bearer ${this.#cfg.LLM_API_KEY}` } : {}),
        },
        body: JSON.stringify({
          model,
          messages,
          response_format: { type: 'json_object' },
          max_tokens: Math.max(req.maxTokens ?? 1500, 1500),
          ...(this.#cfg.LLM_REASONING_EFFORT ? { reasoning_effort: this.#cfg.LLM_REASONING_EFFORT } : {}),
        }),
        timeoutMs: this.#cfg.LLM_TIMEOUT_MS,
        retries: 2,
        fetchImpl: this.#fetch,
      });

      const content = res.choices?.[0]?.message?.content;
      if (!content) {
        lastError = 'empty response';
      } else {
        try {
          const parsed = req.schema.safeParse(extractJson(content));
          if (parsed.success) return parsed.data;
          lastError = z.prettifyError(parsed.error).slice(0, 300);
        } catch (err) {
          lastError = err instanceof Error ? err.message : 'invalid JSON';
        }
        messages.push({ role: 'assistant', content: content.slice(0, 2000) });
      }
      messages.push({ role: 'user', content: `That was invalid (${lastError}). Reply again with ONLY the corrected JSON object.` });
    }
    throw new UpstreamError('llm', `could not obtain valid structured output: ${lastError}`);
  }
}
