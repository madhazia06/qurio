/**
 * One-time Qaf sign-in (OAuth 2.1 + PKCE). Run: npm run qaf:login
 * Opens a temporary local callback server, prints the authorisation URL, and stores the
 * resulting tokens in QAF_TOKEN_FILE (mode 0600). The backend then refreshes them itself.
 */
import { createServer } from 'node:http';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { UnauthorizedError } from '@modelcontextprotocol/sdk/client/auth.js';
import { config } from '../src/config.ts';
import pg from 'pg';
import { FileOAuthProvider, PgOAuthProvider } from '../src/clients/qafAuth.ts';

const PORT = Number(process.env.QAF_LOGIN_PORT ?? 8976);
const redirect = `http://localhost:${PORT}/callback`;
// With DATABASE_URL set the sign-in is saved in the database (needed for Vercel); otherwise in a local file.
const pool = config.DATABASE_URL ? new pg.Pool({ connectionString: config.DATABASE_URL, max: 1 }) : undefined;
const provider = pool ? new PgOAuthProvider(pool, redirect) : new FileOAuthProvider(config.QAF_TOKEN_FILE, redirect);
if (provider instanceof PgOAuthProvider) {
  await provider.init();
  console.log('Saving the Qaf sign-in in your database.');
}

const waitForCode = () =>
  new Promise<string>((resolve, reject) => {
    const server = createServer((req, res) => {
      const url = new URL(req.url ?? '/', redirect);
      if (url.pathname !== '/callback') {
        res.writeHead(404).end();
        return;
      }
      const code = url.searchParams.get('code');
      const err = url.searchParams.get('error');
      res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
      res.end(code ? 'Qaf sign-in complete. You can close this tab and return to the terminal.' : `Sign-in failed: ${err ?? 'no code'}`);
      server.close();
      code ? resolve(code) : reject(new Error(err ?? 'no authorisation code'));
    });
    server.listen(PORT, '127.0.0.1');
    setTimeout(() => {
      server.close();
      reject(new Error('Timed out waiting for sign-in (5 minutes).'));
    }, 5 * 60_000).unref();
  });

const transport = new StreamableHTTPClientTransport(new URL(config.QAF_MCP_URL), { authProvider: provider });
const client = new Client({ name: 'qurio-login', version: '0.1.0' });

try {
  await client.connect(transport);
  console.log('Already signed in to Qaf.');
} catch (err) {
  if (!(err instanceof UnauthorizedError) || !provider.authorizationUrl) throw err;
  console.log('\nOpen this URL in your browser and sign in with your Qaf account:\n');
  console.log(provider.authorizationUrl.toString(), '\n');
  const code = await waitForCode();
  await transport.finishAuth(code);
  await client.connect(new StreamableHTTPClientTransport(new URL(config.QAF_MCP_URL), { authProvider: provider }));
}

const { tools } = await client.listTools();
console.log('Connected. Qaf tools:', tools.map((t) => t.name).join(', '));
await client.close();
await pool?.end();
