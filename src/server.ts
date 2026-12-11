import { config } from './config.ts';
import { createApp } from './app.ts';
import { createServices } from './services/container.ts';
import { log } from './lib/log.ts';

const services = createServices();
await services.users.init?.();
if (config.seedTestUsers) await services.users.seedTestUsers();
await services.qaf.init?.();
const app = createApp(services);

const server = app.listen(config.PORT, () => {
  log.info(
    {
      port: config.PORT,
      llm: services.llm.configured,
      quranFoundation: services.qf.configured ? config.QF_ENV : false,
      qaf: services.qaf.status,
    },
    `QURIO listening on http://localhost:${config.PORT}`,
  );
  if (config.seedTestUsers) log.warn('Test accounts are enabled (amina, yusuf, maryam). They are public: set SEED_TEST_USERS=false when real users arrive.');
  if (config.isProd && !config.SESSION_SECRET) log.warn('SESSION_SECRET is not set: everyone is signed out whenever the server restarts.');
  if (config.isProd && !config.DATABASE_URL) log.warn('DATABASE_URL is not set: accounts and journals are kept in local files, which many hosts erase on restart.');
  if (!services.qf.configured) log.warn('Quran Foundation credentials missing: verses fall back to the bundled dataset.');
  if (!services.llm.configured) log.warn('No LLM configured (ANTHROPIC_API_KEY, or LLM_BASE_URL + LLM_MODEL): analysis falls back to keyword/theme matching.');
  if (services.qaf.status === 'unauthenticated') log.warn('Qaf not signed in: run `npm run qaf:login` to enable classical-book search.');
});

// Bound slow clients and keep-alive connections.
server.requestTimeout = 60_000;
server.headersTimeout = 20_000;

function shutdown(signal: string) {
  log.info({ signal }, 'shutting down');
  server.close(async () => {
    await services.qaf.close().catch(() => {});
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('unhandledRejection', (err) => log.error({ err }, 'unhandled rejection'));
