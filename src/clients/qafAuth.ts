import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { OAuthClientProvider } from '@modelcontextprotocol/sdk/client/auth.js';
import type {
  OAuthClientInformationMixed,
  OAuthClientMetadata,
  OAuthTokens,
} from '@modelcontextprotocol/sdk/shared/auth.js';

type DbLike = { query(sql: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[] }> };

interface Stored {
  clientInformation?: OAuthClientInformationMixed;
  tokens?: OAuthTokens;
  codeVerifier?: string;
}

/**
 * OAuth 2.1 (PKCE + dynamic client registration) provider for the Qaf MCP server.
 * Credentials are server-side only, persisted to a 0600 file so a one-time sign-in
 * (`npm run qaf:login`) survives restarts. The MCP SDK refreshes tokens automatically.
 */
export class FileOAuthProvider implements OAuthClientProvider {
  readonly #file: string;
  readonly #redirect: string;
  /** Set when the SDK asks us to send the user to the authorisation page. */
  authorizationUrl: URL | undefined;

  constructor(file: string, redirectUrl: string) {
    this.#file = file;
    this.#redirect = redirectUrl;
  }

  #read(): Stored {
    try {
      return existsSync(this.#file) ? (JSON.parse(readFileSync(this.#file, 'utf8')) as Stored) : {};
    } catch {
      return {};
    }
  }

  #write(patch: Partial<Stored>): void {
    mkdirSync(dirname(this.#file), { recursive: true });
    writeFileSync(this.#file, JSON.stringify({ ...this.#read(), ...patch }, null, 2), { mode: 0o600 });
    try {
      chmodSync(this.#file, 0o600);
    } catch {
      /* best effort on platforms without chmod */
    }
  }

  get redirectUrl(): string {
    return this.#redirect;
  }

  get clientMetadata(): OAuthClientMetadata {
    return {
      client_name: 'QURIO',
      redirect_uris: [this.#redirect],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
    };
  }

  clientInformation() {
    return this.#read().clientInformation;
  }
  saveClientInformation(info: OAuthClientInformationMixed) {
    this.#write({ clientInformation: info });
  }
  tokens() {
    return this.#read().tokens;
  }
  saveTokens(tokens: OAuthTokens) {
    this.#write({ tokens });
  }
  saveCodeVerifier(codeVerifier: string) {
    this.#write({ codeVerifier });
  }
  codeVerifier(): string {
    const v = this.#read().codeVerifier;
    if (!v) throw new Error('No PKCE code verifier saved; restart the sign-in.');
    return v;
  }
  redirectToAuthorization(url: URL) {
    this.authorizationUrl = url;
  }

  get hasTokens(): boolean {
    return Boolean(this.#read().tokens?.access_token);
  }
}

/** The same OAuth provider, but the sign-in lives in PostgreSQL so serverless hosts (no disk) can keep it. */
export class PgOAuthProvider implements OAuthClientProvider {
  readonly #db: DbLike;
  readonly #redirect: string;
  authorizationUrl: URL | undefined;

  constructor(db: DbLike, redirectUrl: string) {
    this.#db = db;
    this.#redirect = redirectUrl;
  }

  async #read(): Promise<Stored> {
    try {
      const { rows } = await this.#db.query('SELECT value FROM qurio_kv WHERE key = $1', ['qaf-oauth']);
      return (rows[0]?.value as Stored | undefined) ?? {};
    } catch {
      return {};
    }
  }

  async #write(patch: Partial<Stored>): Promise<void> {
    const next = { ...(await this.#read()), ...patch };
    await this.#db.query(
      `INSERT INTO qurio_kv (key, value) VALUES ($1, $2::jsonb)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
      ['qaf-oauth', JSON.stringify(next)],
    );
  }

  async init(): Promise<void> {
    await this.#db.query(
      `CREATE TABLE IF NOT EXISTS qurio_kv (key text PRIMARY KEY, value jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now())`,
    );
  }

  get redirectUrl(): string {
    return this.#redirect;
  }
  get clientMetadata(): OAuthClientMetadata {
    return {
      client_name: 'QURIO',
      redirect_uris: [this.#redirect],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
    };
  }
  async clientInformation() {
    return (await this.#read()).clientInformation;
  }
  async saveClientInformation(info: OAuthClientInformationMixed) {
    await this.#write({ clientInformation: info });
  }
  async tokens() {
    return (await this.#read()).tokens;
  }
  async saveTokens(tokens: OAuthTokens) {
    await this.#write({ tokens });
  }
  async saveCodeVerifier(codeVerifier: string) {
    await this.#write({ codeVerifier });
  }
  async codeVerifier(): Promise<string> {
    const v = (await this.#read()).codeVerifier;
    if (!v) throw new Error('No PKCE code verifier saved; restart the sign-in.');
    return v;
  }
  redirectToAuthorization(url: URL) {
    this.authorizationUrl = url;
  }
  async hasTokens(): Promise<boolean> {
    return Boolean((await this.#read()).tokens?.access_token);
  }
}
