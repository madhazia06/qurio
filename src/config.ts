import 'dotenv/config';
import { z } from 'zod';

const bool = z
  .enum(['true', 'false', '1', '0'])
  .transform((v) => v === 'true' || v === '1');

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(0).max(65535).default(3000),
  PUBLIC_BASE_URL: z.url().default('http://localhost:3000'),
  ALLOWED_ORIGINS: z.string().default(''),
  LOG_LEVEL: z.string().default('info'),
  // Number of reverse-proxy hops to trust for client IPs (rate limiting). 0 = none.
  TRUST_PROXY: z.coerce.number().int().min(0).default(0),

  QF_ENV: z.enum(['prelive', 'production']).default('production'),
  QF_CLIENT_ID: z.string().optional(),
  QF_CLIENT_SECRET: z.string().optional(),
  // Credentials issued before the granular-scope change hold `content`; newer ones hold e.g. `content.quran.read`.
  QF_SCOPE: z.string().default('content'),
  QF_TRANSLATION_ID: z.coerce.number().int().default(20), // Saheeh International
  QF_TAFSIR_ID: z.coerce.number().int().default(169), // Ibn Kathir (abridged), English
  QF_RECITATION_ID: z.coerce.number().int().default(7), // Mishari Alafasy

  ANTHROPIC_API_KEY: z.string().optional(),
  ANTHROPIC_MODEL: z.string().default('claude-sonnet-5-5'),

  // Any OpenAI-compatible chat endpoint (Gemini, Groq, OpenRouter, Ollama, ...). Free options exist.
  LLM_BASE_URL: z.url().optional(),
  LLM_API_KEY: z.string().optional(),
  LLM_MODEL: z.string().optional(),
  LLM_REASONING_EFFORT: z.string().optional(),
  // Used automatically when LLM_MODEL is overloaded (503/429), times out, or returns unusable output.
  LLM_FALLBACK_MODEL: z.string().optional(),

  QAF_MCP_URL: z.url().default('https://api.qaf.ai/mcp'),
  QAF_ACCESS_TOKEN: z.string().optional(),
  QAF_TOKEN_FILE: z.string().default('data/.qaf-oauth.json'),
  QAF_ENABLED: bool.default(true),

  // Accounts
  SESSION_SECRET: z.string().min(16).optional(),
  SESSION_TTL_HOURS: z.coerce.number().int().positive().default(168),
  SEED_TEST_USERS: bool.optional(),
  COOKIE_SECURE: bool.optional(),
  // PostgreSQL connection string (for example from Neon). When set, it replaces the data/ files.
  DATABASE_URL: z.string().optional(),
  USERS_FILE: z.string().default('data/users.json'),
  USER_DATA_DIR: z.string().default('data/user-data'),
  LOGIN_RATE_LIMIT_PER_MIN: z.coerce.number().int().positive().default(8),

  REQUEST_TIMEOUT_MS: z.coerce.number().int().positive().default(10_000),
  LLM_TIMEOUT_MS: z.coerce.number().int().positive().default(45_000),
  RATE_LIMIT_PER_MIN: z.coerce.number().int().positive().default(120),
  DISCOVER_RATE_LIMIT_PER_MIN: z.coerce.number().int().positive().default(12),
});

export type Config = ReturnType<typeof buildConfig>;

const QF_HOSTS = {
  prelive: {
    auth: 'https://prelive-oauth2.quran.foundation',
    api: 'https://apis-prelive.quran.foundation',
  },
  production: {
    auth: 'https://oauth2.quran.foundation',
    api: 'https://apis.quran.foundation',
  },
} as const;

export function buildConfig(env: NodeJS.ProcessEnv = process.env) {
  // A blank `KEY=` line in .env means "unset", so defaults apply and optional URLs don't fail validation.
  const clean = Object.fromEntries(Object.entries(env).filter(([, v]) => v !== ''));
  // Render tells the app its own public address; use it unless PUBLIC_BASE_URL was set by hand.
  if (!clean.PUBLIC_BASE_URL && clean.RENDER_EXTERNAL_URL) clean.PUBLIC_BASE_URL = clean.RENDER_EXTERNAL_URL;
  // Vercel: its public address, and one proxy hop in front of the app.
  if (!clean.PUBLIC_BASE_URL && clean.VERCEL_PROJECT_PRODUCTION_URL) clean.PUBLIC_BASE_URL = `https://${clean.VERCEL_PROJECT_PRODUCTION_URL}`;
  if (clean.VERCEL && !clean.TRUST_PROXY) clean.TRUST_PROXY = '1';
  const e = EnvSchema.parse(clean);
  return {
    ...e,
    isProd: e.NODE_ENV === 'production',
    // Test accounts exist only outside production unless explicitly enabled.
    seedTestUsers: e.SEED_TEST_USERS ?? e.NODE_ENV !== 'production',
    cookieSecure: e.COOKIE_SECURE ?? e.PUBLIC_BASE_URL.startsWith('https://'),
    allowedOrigins: e.ALLOWED_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean),
    qf: {
      ...QF_HOSTS[e.QF_ENV],
      clientId: e.QF_CLIENT_ID,
      clientSecret: e.QF_CLIENT_SECRET,
      configured: Boolean(e.QF_CLIENT_ID && e.QF_CLIENT_SECRET),
    },
    llmProvider: (e.ANTHROPIC_API_KEY ? 'anthropic' : e.LLM_BASE_URL && e.LLM_MODEL ? 'openai-compatible' : 'none') as 'anthropic' | 'openai-compatible' | 'none',
  };
}

export const config = buildConfig();
