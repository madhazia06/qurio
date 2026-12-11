import { config as defaultConfig, type Config } from '../config.ts';
import { getQuranIndex, type QuranIndex } from '../data/quran.ts';
import { QuranFoundationClient } from '../clients/quranFoundation.ts';
import { QafClient } from '../clients/qaf.ts';
import { PgOAuthProvider } from '../clients/qafAuth.ts';
import { AnthropicLlm, type Llm } from './llm.ts';
import { OpenAiCompatLlm } from './llmOpenAi.ts';
import { isAbsolute, join } from 'node:path';
import { ROOT } from '../lib/paths.ts';
import { UserDataStore, UserStore, type UserDataRepo, type UserRepo } from '../auth/stores.ts';
import { PgUserDataStore, PgUserStore } from '../auth/pgStores.ts';
import pg from 'pg';
import { Sessions, loadSessionSecret } from '../auth/sessions.ts';

const fromRoot = (p: string) => (isAbsolute(p) ? p : join(ROOT, p));

export interface Services {
  cfg: Config;
  index: QuranIndex;
  qf: QuranFoundationClient;
  qaf: QafClient;
  llm: Llm;
  users: UserRepo;
  userData: UserDataRepo;
  sessions: Sessions;
}

export function createServices(overrides: Partial<Services> = {}): Services {
  const cfg = overrides.cfg ?? defaultConfig;
  // With DATABASE_URL set, accounts and journals live in PostgreSQL; otherwise in files under data/.
  let users = overrides.users;
  let userData = overrides.userData;
  let pool: pg.Pool | undefined;
  if (!users && cfg.DATABASE_URL) {
    pool = new pg.Pool({ connectionString: cfg.DATABASE_URL, max: 4, idleTimeoutMillis: 20_000, connectionTimeoutMillis: 15_000 });
    pool.on('error', () => {}); // an idle connection dropped by the host is replaced on the next query
    users = new PgUserStore(pool);
    userData ??= new PgUserDataStore(pool);
  }
  users ??= new UserStore(fromRoot(cfg.USERS_FILE));
  userData ??= new UserDataStore(fromRoot(cfg.USER_DATA_DIR));
  return {
    users,
    userData,
    sessions: overrides.sessions ?? new Sessions(cfg, users, loadSessionSecret(cfg, fromRoot('data/.session-secret'))),
    cfg,
    index: overrides.index ?? getQuranIndex(),
    qf: overrides.qf ?? new QuranFoundationClient(cfg),
    qaf:
      overrides.qaf ??
      new QafClient(cfg, pool ? { provider: new PgOAuthProvider(pool, `http://localhost:${process.env.QAF_LOGIN_PORT ?? 8976}/callback`) } : {}),
    llm: overrides.llm ?? (cfg.llmProvider === 'openai-compatible' ? new OpenAiCompatLlm(cfg) : new AnthropicLlm(cfg)),
  };
}
