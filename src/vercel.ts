import type { IncomingMessage, ServerResponse } from 'node:http';
import { createApp } from './app.ts';
import { config } from './config.ts';
import { createServices } from './services/container.ts';

// Entry point for Vercel: the same Express app, answering one request at a time instead of listening on a port.
const services = createServices();
const app = createApp(services);

let ready: Promise<void> | undefined;
const init = () =>
  (ready ??= (async () => {
    await services.users.init?.();
    await services.qaf.init?.();
    if (config.seedTestUsers) await services.users.seedTestUsers();
  })().catch((err) => {
    ready = undefined; // try again on the next request
    throw err;
  }));

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  await init();
  app(req as never, res as never);
}
