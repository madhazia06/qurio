import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { OAuthClientProvider } from '@modelcontextprotocol/sdk/client/auth.js';
import type {
  OAuthClientInformationMixed,
  OAuthClientMetadata,
  OAuthTokens,
} from '@modelcontextprotocol/sdk/shared/auth.js';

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
