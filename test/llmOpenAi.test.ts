import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { OpenAiCompatLlm, extractJson } from '../src/services/llmOpenAi.ts';
import { buildConfig } from '../src/config.ts';
import { testConfig } from './helpers.ts';

const cfg = testConfig({ LLM_BASE_URL: 'https://llm.example/v1/', LLM_MODEL: 'free-model', LLM_API_KEY: 'k' });
const Schema = z.object({ a: z.number(), b: z.string() });
const reply = (content: string) => Response.json({ choices: [{ message: { content } }] });
const req = { name: 'x', description: 'x', schema: Schema, system: 'sys', user: 'hi' };

describe('OpenAI-compatible LLM adapter', () => {
  it('sends a chat request with auth, JSON mode and the schema, and returns validated data', async () => {
    let seen: { url: string; init?: RequestInit } | undefined;
    const llm = new OpenAiCompatLlm(cfg, (async (u: RequestInfo | URL, i?: RequestInit) => {
      seen = { url: String(u), init: i };
      return reply('```json\n{"a": 1, "b": "ok"}\n```');
    }) as typeof fetch);
    expect(await llm.structured(req)).toEqual({ a: 1, b: 'ok' });
    expect(seen!.url).toBe('https://llm.example/v1/chat/completions');
    expect(new Headers(seen!.init?.headers).get('authorization')).toBe('Bearer k');
    const body = JSON.parse(String(seen!.init?.body));
    expect(body).toMatchObject({ model: 'free-model', response_format: { type: 'json_object' } });
    expect(body.messages[0].content).toContain('"properties"');
  });

  it('repairs invalid output with one retry, then gives up cleanly', async () => {
    let n = 0;
    const fixing = new OpenAiCompatLlm(cfg, (async () => reply(++n === 1 ? '{"a":"wrong"}' : '{"a":2,"b":"fixed"}')) as typeof fetch);
    expect(await fixing.structured(req)).toEqual({ a: 2, b: 'fixed' });
    expect(n).toBe(2);
    const hopeless = new OpenAiCompatLlm(cfg, (async () => reply('not json at all')) as typeof fetch);
    await expect(hopeless.structured(req)).rejects.toThrow(/valid structured output/);
  });

  it('needs no API key (local Ollama) and extracts JSON from chatty replies', async () => {
    const local = new OpenAiCompatLlm(testConfig({ LLM_BASE_URL: 'http://localhost:11434/v1', LLM_MODEL: 'llama3.1' }), (async (_u: RequestInfo | URL, i?: RequestInit) => {
      expect(new Headers(i?.headers).get('authorization')).toBeNull();
      return reply('Sure! Here you go: {"a": 3, "b": "local"} Hope that helps.');
    }) as typeof fetch);
    expect(local.configured).toBe(true);
    expect(await local.structured(req)).toEqual({ a: 3, b: 'local' });
    expect(extractJson('{"x":1}')).toEqual({ x: 1 });
  });

  it('is selected from config, and blank .env values count as unset', () => {
    expect(buildConfig({ LLM_BASE_URL: 'https://x/v1', LLM_MODEL: 'm' }).llmProvider).toBe('openai-compatible');
    expect(buildConfig({ ANTHROPIC_API_KEY: 'k', LLM_BASE_URL: 'https://x/v1', LLM_MODEL: 'm' }).llmProvider).toBe('anthropic');
    expect(buildConfig({ ANTHROPIC_API_KEY: '', LLM_BASE_URL: '', LLM_MODEL: '', QF_ENV: '' }).llmProvider).toBe('none');
    expect(buildConfig({ LLM_BASE_URL: '' }).QF_ENV).toBe('production');
  });

  it('switches to the fallback model when the main one is overloaded (503)', async () => {
    const used: string[] = [];
    const impl = (async (_u: RequestInfo | URL, i?: RequestInit) => {
      const model = JSON.parse(String(i?.body)).model as string;
      used.push(model);
      return model === 'busy-model' ? new Response('{"error":{"status":"UNAVAILABLE"}}', { status: 503 }) : reply('{"a": 5, "b": "backup"}');
    }) as typeof fetch;
    const llm = new OpenAiCompatLlm(testConfig({ LLM_BASE_URL: 'https://x/v1', LLM_MODEL: 'busy-model', LLM_FALLBACK_MODEL: 'backup-model' }), impl);
    expect(await llm.structured(req)).toEqual({ a: 5, b: 'backup' });
    expect(used.at(-1)).toBe('backup-model');
    expect(used.filter((m) => m === 'busy-model').length).toBeGreaterThan(0);
  });

  it('does not use the fallback for permanent errors like a bad key (401)', async () => {
    const used: string[] = [];
    const impl = (async (_u: RequestInfo | URL, i?: RequestInit) => {
      used.push(JSON.parse(String(i?.body)).model);
      return new Response('{}', { status: 401 });
    }) as typeof fetch;
    const llm = new OpenAiCompatLlm(testConfig({ LLM_BASE_URL: 'https://x/v1', LLM_MODEL: 'a', LLM_FALLBACK_MODEL: 'b' }), impl);
    await expect(llm.structured(req)).rejects.toThrow(/401/);
    expect(used).toEqual(['a']);
  });
});
