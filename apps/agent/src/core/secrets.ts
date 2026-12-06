/**
 * Secret storage. Prefers the macOS Keychain (service "uba-agent"); falls back to
 * environment variables from apps/agent/.env. Values are never written to logs.
 */
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

const SERVICE = 'uba-agent';
const isMac = process.platform === 'darwin';

function keychainAvailable(): boolean {
  return isMac && spawnSync('which', ['security']).status === 0;
}

export function keychainGet(account: string): string | null {
  if (!keychainAvailable()) return null;
  const res = spawnSync('security', ['find-generic-password', '-s', SERVICE, '-a', account, '-w'], { encoding: 'utf8' });
  if (res.status !== 0) return null;
  const v = res.stdout.replace(/\n$/, '');
  return v || null;
}

/** Writes via `security -i` (stdin) so the secret never appears in the process list. */
export function keychainSet(account: string, value: string): void {
  if (!keychainAvailable()) throw new Error('macOS Keychain is not available on this system');
  if (/[\n\r"\\]/.test(value) || /[\n\r"\\\s]/.test(account)) throw new Error('Secret contains unsupported characters');
  const cmd = `add-generic-password -U -s ${SERVICE} -a "${account}" -w "${value}"\n`;
  const res = spawnSync('security', ['-i'], { input: cmd, encoding: 'utf8' });
  if (res.status !== 0) throw new Error(`Keychain write failed: ${res.stderr || res.stdout}`);
}

export function keychainDelete(account: string): void {
  if (!keychainAvailable()) return;
  spawnSync('security', ['delete-generic-password', '-s', SERVICE, '-a', account]);
}

/** Secret lookup order: environment variable, then Keychain. */
export function getSecret(name: string): string | null {
  const env = process.env[name];
  if (env && env.trim()) return env.trim();
  return keychainGet(name);
}

/** JSON blobs (e.g. OAuth tokens) stored in Keychain, or a 0600 file when Keychain is unavailable. */
export class SecureJsonStore {
  private account: string;
  private fallbackPath: string;
  constructor(account: string, fallbackPath: string) {
    this.account = account;
    this.fallbackPath = fallbackPath;
  }

  read<T>(): T | null {
    try {
      const raw = keychainAvailable() ? keychainGet(this.account) : existsSync(this.fallbackPath) ? readFileSync(this.fallbackPath, 'utf8') : null;
      if (!raw) return null;
      return JSON.parse(Buffer.from(raw, 'base64').toString('utf8')) as T;
    } catch {
      return null;
    }
  }

  write(value: unknown): void {
    const encoded = Buffer.from(JSON.stringify(value), 'utf8').toString('base64');
    if (keychainAvailable()) {
      keychainSet(this.account, encoded);
      return;
    }
    mkdirSync(dirname(this.fallbackPath), { recursive: true, mode: 0o700 });
    writeFileSync(this.fallbackPath, encoded, { mode: 0o600 });
    chmodSync(this.fallbackPath, 0o600);
  }

  clear(): void {
    if (keychainAvailable()) keychainDelete(this.account);
    else if (existsSync(this.fallbackPath)) writeFileSync(this.fallbackPath, '', { mode: 0o600 });
  }
}
