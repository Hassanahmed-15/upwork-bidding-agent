/**
 * Pre-commit / pre-deploy secret scan. A demo is never pushed or deployed if any
 * file contains an agent secret or a credential-looking string.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const SKIP_DIRS = new Set(['node_modules', '.next', '.git', '.sandbox-home', '.turbo']);
const PATTERNS: [string, RegExp][] = [
  ['Agent token', /uba_[0-9a-f]{64}/],
  ['GitHub token', /\bgh[pousr]_[A-Za-z0-9]{30,}\b|\bgithub_pat_[A-Za-z0-9_]{40,}\b/],
  ['Telegram bot token', /\b\d{8,10}:[A-Za-z0-9_-]{35}\b/],
  ['Private key', /-----BEGIN (RSA |EC |OPENSSH |)PRIVATE KEY-----/],
  ['AWS key', /\bAKIA[0-9A-Z]{16}\b/],
  ['Supabase service JWT', /eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]*cm9sZSI6InNlcnZpY2Vfcm9sZS[A-Za-z0-9_-]*\.[A-Za-z0-9_-]+/],
  ['Generic API key assignment', /\b(api[_-]?key|secret|access[_-]?token)\b\s*[:=]\s*['"][A-Za-z0-9_\-]{24,}['"]/i],
];

export interface SecretFinding {
  file: string;
  kind: string;
}

export function scanForSecrets(root: string, secretValues: string[], opts: { includeOut?: boolean } = {}): SecretFinding[] {
  const findings: SecretFinding[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      if (SKIP_DIRS.has(name) || (!opts.includeOut && name === 'out' && dir === root)) continue;
      const full = join(dir, name);
      const st = statSync(full);
      if (st.isDirectory()) {
        walk(full);
        continue;
      }
      const rel = relative(root, full);
      if (/^\.env/.test(name) || /\.(pem|key|p12)$/.test(name) || name === '.npmrc') {
        findings.push({ file: rel, kind: 'Sensitive file type' });
        continue;
      }
      if (st.size > 3_000_000 || /\.(png|jpe?g|webp|gif|ico|woff2?)$/i.test(name)) continue;
      const text = readFileSync(full, 'utf8');
      for (const v of secretValues) if (v && text.includes(v)) findings.push({ file: rel, kind: 'Agent secret value' });
      for (const [kind, re] of PATTERNS) if (re.test(text)) findings.push({ file: rel, kind });
    }
  };
  walk(root);
  return findings;
}
