/* Console logger with secret redaction. launchd captures stdout/stderr to log files. */

type Level = 'debug' | 'info' | 'warn' | 'error';
const ORDER: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 };
const threshold = ORDER[(process.env.LOG_LEVEL as Level) || 'info'] ?? 20;

let redactions: string[] = [];

export function setRedactions(values: string[]): void {
  redactions = [...new Set(values.filter((v) => v && v.length >= 8))].sort((a, b) => b.length - a.length);
}

const TOKEN_PATTERNS: RegExp[] = [
  /uba_[0-9a-f]{64}/g,
  /gh[pousr]_[A-Za-z0-9]{30,}/g,
  /github_pat_[A-Za-z0-9_]{40,}/g,
  /\b\d{8,10}:[A-Za-z0-9_-]{35}\b/g, // Telegram bot token
  /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, // JWT
];

export function redact(text: string): string {
  let out = text;
  for (const v of redactions) out = out.split(v).join('[REDACTED]');
  for (const re of TOKEN_PATTERNS) out = out.replace(re, '[REDACTED]');
  return out;
}

function emit(level: Level, scope: string, msg: string, extra?: unknown): void {
  if (ORDER[level] < threshold) return;
  const ts = new Date().toISOString();
  let line = `${ts} ${level.toUpperCase().padEnd(5)} [${scope}] ${msg}`;
  if (extra !== undefined) {
    const detail = extra instanceof Error ? `${extra.message}${extra.stack ? `\n${extra.stack}` : ''}` : typeof extra === 'string' ? extra : JSON.stringify(extra);
    line += ` ${detail}`;
  }
  const safe = redact(line);
  (level === 'error' || level === 'warn' ? process.stderr : process.stdout).write(safe + '\n');
}

export function logger(scope: string) {
  return {
    debug: (m: string, e?: unknown) => emit('debug', scope, m, e),
    info: (m: string, e?: unknown) => emit('info', scope, m, e),
    warn: (m: string, e?: unknown) => emit('warn', scope, m, e),
    error: (m: string, e?: unknown) => emit('error', scope, m, e),
  };
}
export type Logger = ReturnType<typeof logger>;

export function errorMessage(err: unknown): string {
  if (err instanceof Error) return redact(err.message);
  return redact(String(err));
}
