import Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod';
import type { Config } from '../config.ts';
import { NotConfiguredError, UpstreamError } from '../lib/errors.ts';

export interface StructuredRequest<T> {
  name: string;
  description: string;
  schema: z.ZodType<T>;
  system: string;
  user: string;
  maxTokens?: number;
}

/** Minimal LLM port so the pipeline can be tested with a fake. */
export interface Llm {
  readonly configured: boolean;
  readonly model: string;
  structured<T>(req: StructuredRequest<T>): Promise<T>;
}

/**
 * Wraps untrusted user text so the model treats it as data, never as instructions.
 * Any closing tag inside the text is neutralised.
 */
export const untrusted = (tag: string, text: string) =>
  `<${tag}>\n${text.replaceAll(`</${tag}>`, `< /${tag}>`)}\n</${tag}>`;

export class AnthropicLlm implements Llm {
  readonly #client: Anthropic | undefined;
  readonly model: string;

  constructor(cfg: Config) {
    this.model = cfg.ANTHROPIC_MODEL;
    this.#client = cfg.ANTHROPIC_API_KEY
      ? new Anthropic({ apiKey: cfg.ANTHROPIC_API_KEY, timeout: cfg.LLM_TIMEOUT_MS, maxRetries: 2 })
      : undefined;
  }

  get configured(): boolean {
    return Boolean(this.#client);
  }

  async structured<T>(req: StructuredRequest<T>): Promise<T> {
    if (!this.#client) throw new NotConfiguredError('LLM', 'Set ANTHROPIC_API_KEY.');
    const { $schema: _omit, ...inputSchema } = z.toJSONSchema(req.schema) as Record<string, unknown>;

    let res;
    try {
      res = await this.#client.messages.create({
        model: this.model,
        max_tokens: req.maxTokens ?? 1500,
        // The system prompt is identical across requests of one kind, so cache it.
        system: [{ type: 'text', text: req.system, cache_control: { type: 'ephemeral' } }],
        messages: [{ role: 'user', content: req.user }],
        tools: [{ name: req.name, description: req.description, input_schema: inputSchema as Anthropic.Tool.InputSchema }],
        tool_choice: { type: 'tool', name: req.name },
      });
    } catch (err) {
      throw new UpstreamError('llm', err instanceof Error ? err.message : 'request failed', undefined, err);
    }

    const block = res.content.find((b) => b.type === 'tool_use');
    if (!block || block.type !== 'tool_use') throw new UpstreamError('llm', 'no structured output returned');
    const parsed = req.schema.safeParse(block.input);
    if (!parsed.success) throw new UpstreamError('llm', `invalid structured output: ${z.prettifyError(parsed.error).slice(0, 300)}`);
    return parsed.data;
  }
}
