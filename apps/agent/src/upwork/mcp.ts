/**
 * Official Upwork MCP server client (https://mcp.upwork.com/mcp).
 *
 * Auth: OAuth 2.1 authorization code + PKCE through the MCP TypeScript SDK.
 * The server advertises dynamic client registration and public clients
 * (token_endpoint_auth_method "none"), so no Upwork API key is required. The user
 * signs in on upwork.com in their own browser; we receive the code on a loopback
 * redirect (127.0.0.1) and store tokens in the macOS Keychain.
 *
 * We never scrape Upwork pages; only tools the server exposes to this account are used.
 */
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { UnauthorizedError, type OAuthClientProvider } from '@modelcontextprotocol/sdk/client/auth.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { OAuthClientInformationMixed, OAuthClientMetadata, OAuthTokens } from '@modelcontextprotocol/sdk/shared/auth.js';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { appendFileSync } from 'node:fs';
import { join } from 'node:path';
import type { UsageLimits } from '@uba/shared';
import type { AgentConfig } from '../core/config';
import { guardCall } from '../core/usage-guard';
import { AGENT_VERSION } from '../core/config';
import { logger } from '../core/log';
import { SecureJsonStore } from '../core/secrets';

const log = logger('upwork-mcp');

/**
 * Read-only allowlist. The Upwork MCP server also exposes WRITE tools (submit proposals with
 * Connects, send messages, offers, contracts, profile edits). This agent may only read job
 * postings and look up the account id; everything else is refused before any request is sent.
 */
export const READ_ONLY_TOOLS = new Set(['upwork__find_jobs', 'upwork__list_accounts', 'upwork__search_help_center', 'upwork__get_tool_help']);
const WRITE_HINT = /submit|manage|send|post_|create|update|delete|respond|withdraw|save_job|set_tool|upload|accept|decline|invite|hire|offer|milestone|contract|feedback|message/i;

export function isReadOnlyTool(name: string): boolean {
  return READ_ONLY_TOOLS.has(name) && !WRITE_HINT.test(name.replace(/^upwork__/, ''));
}

/**
 * §10.6 audit trail: one JSON line per Upwork tool call, attributing it to the Principal
 * (your OAuth login), the Agent (this Mac's agent id) and the scope (read-only allowlist).
 * Stored at <AGENT_DATA_DIR>/mcp-audit.jsonl; argument values are summarised, not stored.
 */
export function auditMcpCall(cfg: AgentConfig, tool: string, args: Record<string, unknown>): void {
  try {
    const params = (args.params ?? {}) as Record<string, unknown>;
    const line = {
      at: new Date().toISOString(),
      principal: 'oauth:upwork-account-owner',
      agent: cfg.agentId,
      scope: 'read-only-allowlist',
      tool,
      action: args.action ?? null,
      param_keys: Object.keys(params).sort(),
    };
    appendFileSync(join(cfg.dataDir, 'mcp-audit.jsonl'), JSON.stringify(line) + '\n', { mode: 0o600 });
  } catch {
    /* auditing must never break the call path */
  }
}

export class UpworkLoginRequiredError extends Error {
  constructor() {
    super('Upwork MCP is not connected. Run `npm run agent -- upwork:login` on your Mac to sign in with Upwork.');
  }
}

export interface McpToolInfo {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

class KeychainOAuthProvider implements OAuthClientProvider {
  private clientStore: SecureJsonStore;
  private tokenStore: SecureJsonStore;
  private verifier: string | null = null;
  private stateValue = randomBytes(16).toString('hex');
  private interactive: boolean;
  private port: number;
  authorizationUrl: URL | null = null;

  constructor(cfg: AgentConfig, interactive: boolean) {
    this.clientStore = new SecureJsonStore('upwork-mcp-client', join(cfg.dataDir, 'upwork-client.json'));
    this.tokenStore = new SecureJsonStore('upwork-mcp-tokens', join(cfg.dataDir, 'upwork-tokens.json'));
    this.interactive = interactive;
    this.port = cfg.upworkOAuthPort;
  }

  get redirectUrl(): string {
    return `http://127.0.0.1:${this.port}/callback`;
  }

  get clientMetadata(): OAuthClientMetadata {
    return {
      client_name: 'Upwork Bidding Agent (personal, local)',
      redirect_uris: [this.redirectUrl],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
    };
  }

  state(): string {
    return this.stateValue;
  }
  get expectedState(): string {
    return this.stateValue;
  }

  clientInformation(): OAuthClientInformationMixed | undefined {
    return this.clientStore.read<OAuthClientInformationMixed>() ?? undefined;
  }
  saveClientInformation(info: OAuthClientInformationMixed): void {
    this.clientStore.write(info);
  }
  tokens(): OAuthTokens | undefined {
    return this.tokenStore.read<OAuthTokens>() ?? undefined;
  }
  saveTokens(tokens: OAuthTokens): void {
    this.tokenStore.write(tokens);
  }
  redirectToAuthorization(url: URL): void {
    if (!this.interactive) throw new UpworkLoginRequiredError();
    this.authorizationUrl = url;
    log.info('Opening Upwork sign-in in your browser...');
    spawn('open', [url.toString()], { stdio: 'ignore', detached: true }).unref();
    process.stdout.write(`\nIf the browser did not open, visit:\n${url.toString()}\n\n`);
  }
  saveCodeVerifier(v: string): void {
    this.verifier = v;
  }
  codeVerifier(): string {
    if (!this.verifier) throw new Error('No PKCE code verifier saved');
    return this.verifier;
  }
  invalidateCredentials(scope: 'all' | 'client' | 'tokens' | 'verifier' | 'discovery'): void {
    if (scope === 'all' || scope === 'client') this.clientStore.clear();
    if (scope === 'all' || scope === 'tokens') this.tokenStore.clear();
    if (scope === 'verifier') this.verifier = null;
  }
  hasTokens(): boolean {
    return !!this.tokenStore.read();
  }
  clearAll(): void {
    this.clientStore.clear();
    this.tokenStore.clear();
  }
}

function newClient() {
  return new Client({ name: 'uba-agent', version: AGENT_VERSION }, { capabilities: {} });
}

/** Wait for the OAuth redirect on the loopback interface. */
function waitForAuthCode(port: number, expectedState: string, timeoutMs = 5 * 60_000): Promise<string> {
  return new Promise((resolve, reject) => {
    const server = createServer((req, res) => {
      const url = new URL(req.url ?? '/', `http://127.0.0.1:${port}`);
      if (url.pathname !== '/callback') {
        res.writeHead(404).end();
        return;
      }
      const code = url.searchParams.get('code');
      const state = url.searchParams.get('state');
      const error = url.searchParams.get('error');
      const page = (msg: string) => `<!doctype html><meta charset="utf-8"><title>Upwork Bidding Agent</title><body style="font-family:system-ui;padding:40px"><h2>${msg}</h2><p>You can close this tab.</p>`;
      if (error) {
        res.writeHead(400, { 'content-type': 'text/html' }).end(page('Upwork sign-in was cancelled or failed.'));
        cleanup();
        reject(new Error(`Upwork authorization error: ${error}`));
        return;
      }
      if (!code || state !== expectedState) {
        res.writeHead(400, { 'content-type': 'text/html' }).end(page('Invalid sign-in response (state mismatch).'));
        return;
      }
      res.writeHead(200, { 'content-type': 'text/html' }).end(page('Upwork connected to your local agent.'));
      cleanup();
      resolve(code);
    });
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error('Timed out waiting for Upwork sign-in'));
    }, timeoutMs);
    function cleanup() {
      clearTimeout(timer);
      server.close();
    }
    server.on('error', reject);
    server.listen(port, '127.0.0.1');
  });
}

/** Interactive sign-in (CLI). Returns the tools available to the account. */
export async function upworkLogin(cfg: AgentConfig): Promise<McpToolInfo[]> {
  const provider = new KeychainOAuthProvider(cfg, true);
  const codePromise = waitForAuthCode(cfg.upworkOAuthPort, provider.expectedState);
  let client = newClient();
  try {
    await client.connect(new StreamableHTTPClientTransport(new URL(cfg.upworkMcpUrl), { authProvider: provider }));
    log.info('Already authorised with Upwork MCP.');
  } catch (err) {
    if (!(err instanceof UnauthorizedError)) throw err;
    const code = await codePromise;
    const transport = new StreamableHTTPClientTransport(new URL(cfg.upworkMcpUrl), { authProvider: provider });
    await transport.finishAuth(code);
    client = newClient();
    await client.connect(new StreamableHTTPClientTransport(new URL(cfg.upworkMcpUrl), { authProvider: provider }));
  }
  try {
    return await listTools(client);
  } finally {
    await client.close().catch(() => {});
  }
}

export function upworkLogout(cfg: AgentConfig): void {
  new KeychainOAuthProvider(cfg, false).clearAll();
}

export function upworkHasTokens(cfg: AgentConfig): boolean {
  return new KeychainOAuthProvider(cfg, false).hasTokens();
}

async function listTools(client: Client): Promise<McpToolInfo[]> {
  const tools: McpToolInfo[] = [];
  let cursor: string | undefined;
  do {
    const res = await client.listTools(cursor ? { cursor } : undefined);
    for (const t of res.tools) tools.push({ name: t.name, description: t.description ?? '', inputSchema: (t.inputSchema ?? {}) as Record<string, unknown> });
    cursor = res.nextCursor;
  } while (cursor);
  return tools;
}

/** Non-interactive session for the daemon. Refreshes tokens automatically via the SDK. */
export class UpworkSession {
  private client: Client | null = null;
  private cfg: AgentConfig;
  private limits: UsageLimits | null;
  tools: McpToolInfo[] = [];

  /** With `limits`, every call goes through the safety governor (caps + human pacing). */
  constructor(cfg: AgentConfig, limits: UsageLimits | null = null) {
    this.cfg = cfg;
    this.limits = limits;
  }

  async connect(): Promise<void> {
    const provider = new KeychainOAuthProvider(this.cfg, false);
    if (!provider.hasTokens()) throw new UpworkLoginRequiredError();
    const client = newClient();
    try {
      await client.connect(new StreamableHTTPClientTransport(new URL(this.cfg.upworkMcpUrl), { authProvider: provider }));
    } catch (err) {
      if (err instanceof UnauthorizedError || err instanceof UpworkLoginRequiredError) throw new UpworkLoginRequiredError();
      throw err;
    }
    this.client = client;
    this.tools = await listTools(client);
  }

  async callTool(name: string, args: Record<string, unknown>): Promise<unknown> {
    if (!this.client) throw new Error('Upwork MCP session not connected');
    if (!isReadOnlyTool(name)) {
      throw new Error(`Blocked: "${name}" is not on the read-only allowlist. This agent never submits proposals, spends Connects, sends messages or changes anything on Upwork.`);
    }
    if (!this.tools.some((t) => t.name === name)) throw new Error(`Tool ${name} is not available to this account`);
    if (this.limits) await guardCall(this.cfg, this.limits, name, typeof args.action === 'string' ? args.action : null);
    auditMcpCall(this.cfg, name, args);
    const res = await this.client.callTool({ name, arguments: args }, undefined, { timeout: 60_000 });
    if (res.isError) {
      const text = Array.isArray(res.content) ? res.content.map((c) => ('text' in c ? c.text : '')).join(' ') : '';
      throw new Error(`Upwork tool ${name} returned an error: ${text.slice(0, 500)}`);
    }
    return res;
  }

  async close(): Promise<void> {
    await this.client?.close().catch(() => {});
    this.client = null;
  }
}
