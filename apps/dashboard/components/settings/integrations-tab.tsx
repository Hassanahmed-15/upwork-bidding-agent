'use client';

import { useState } from 'react';
import { Bot, Cloud, Cpu, FolderGit2, Globe, MessageCircle, RefreshCcw, Shield, TestTube2 } from 'lucide-react';
import { INTEGRATION_KEYS, type IntegrationKey } from '@uba/shared';
import { Button, Card, CardBody, Notice } from '../ui';
import { IntegrationBadge } from '../status';
import { useToast } from '../toast';
import { formatDate, timeAgo } from '@/lib/format';
import { rpc } from '@/lib/supabase';
import type { HeartbeatRow } from '@/lib/types';

const META: Record<IntegrationKey, { title: string; icon: React.ReactNode; purpose: string; setup: React.ReactNode }> = {
  ollama: {
    title: 'Ollama (local AI)',
    icon: <Cpu className="size-4" />,
    purpose: 'Runs every AI agent role locally. Never exposed to the internet.',
    setup: (
      <>
        Install with <code>brew install ollama</code>, run <code>ollama serve</code>, then <code>ollama pull qwen3.5:9b</code>. Optionally set <code>OLLAMA_HOST</code> in <code>apps/agent/.env</code> (default
        http://127.0.0.1:11434).
      </>
    ),
  },
  upwork_mcp: {
    title: 'Upwork MCP',
    icon: <Globe className="size-4" />,
    purpose: 'Official Upwork MCP server (mcp.upwork.com) for job discovery. OAuth tokens are kept in your macOS Keychain.',
    setup: (
      <>
        Run <code>npm run agent -- upwork:login</code> on your Mac and approve access in the browser. Then <code>npm run agent -- upwork:tools</code> lists what your account is allowed to do. If job search isn&apos;t available, use
        Import job on the Jobs page.
      </>
    ),
  },
  github: {
    title: 'GitHub',
    icon: <FolderGit2 className="size-4" />,
    purpose: 'Creates one repository per demo and pushes the code.',
    setup: (
      <>
        Create a fine-grained token with <em>Administration</em> and <em>Contents</em> read/write on your repositories, and set <code>GITHUB_TOKEN</code> in <code>apps/agent/.env</code>.
      </>
    ),
  },
  cloudflare: {
    title: 'Cloudflare Pages',
    icon: <Cloud className="size-4" />,
    purpose: 'Hosts each demo on a free *.pages.dev URL.',
    setup: (
      <>
        Create an API token with <em>Cloudflare Pages: Edit</em>, then set <code>CLOUDFLARE_API_TOKEN</code> and <code>CLOUDFLARE_ACCOUNT_ID</code> in <code>apps/agent/.env</code>.
      </>
    ),
  },
  telegram: {
    title: 'Telegram',
    icon: <MessageCircle className="size-4" />,
    purpose: 'Sends notifications for new jobs, approvals, deployments, QA failures and proposals.',
    setup: (
      <>
        Create a bot with @BotFather, set <code>TELEGRAM_BOT_TOKEN</code> in <code>apps/agent/.env</code>, then add your chat ID under Notifications.
      </>
    ),
  },
  playwright: {
    title: 'Playwright',
    icon: <TestTube2 className="size-4" />,
    purpose: 'Tests every deployed demo: pages, navigation, forms, responsiveness, console and network errors, screenshots.',
    setup: (
      <>
        Run <code>npx playwright install chromium</code> in the repository.
      </>
    ),
  },
  sandbox: {
    title: 'Build sandbox',
    icon: <Shield className="size-4" />,
    purpose: 'Demo builds run in isolated workspaces under macOS sandbox-exec with a scrubbed environment, so generated code can’t read your files or secrets.',
    setup: <>Uses the built-in macOS sandbox-exec. If unavailable, builds still run in isolated directories with a scrubbed environment, and this card shows a warning.</>,
  },
};

export function IntegrationsTab({ heartbeat, online }: { heartbeat: HeartbeatRow | null; online: boolean }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);

  async function recheck() {
    setBusy(true);
    try {
      await rpc('check_integrations_now');
      toast.success('Re-check queued', online ? 'Results appear here in a few seconds.' : 'The agent is offline; it will re-check when it reconnects.');
    } catch (e) {
      toast.error('Could not queue re-check', e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <Card>
        <CardBody className="flex flex-wrap items-center gap-4">
          <div className="flex size-10 items-center justify-center rounded-xl bg-surface-2 text-muted">
            <Bot className="size-5" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-sm font-semibold text-fg">Local agent: {!heartbeat ? 'never connected' : online ? 'online' : 'offline'}</div>
            <div className="text-xs text-muted">
              {heartbeat
                ? `${heartbeat.hostname || heartbeat.agent_id} · v${heartbeat.version || '?'} · last heartbeat ${timeAgo(heartbeat.last_seen_at)} (${formatDate(heartbeat.last_seen_at, true)})`
                : 'Create an agent token, put it in apps/agent/.env and start the agent. See SETUP.md.'}
            </div>
          </div>
          <Button icon={<RefreshCcw className="size-4" />} loading={busy} onClick={recheck}>
            Re-check
          </Button>
        </CardBody>
      </Card>
      {heartbeat && !online && <Notice tone="warning">These statuses are from the last heartbeat and may be out of date while the agent is offline.</Notice>}
      <div className="grid gap-4 md:grid-cols-2">
        {INTEGRATION_KEYS.map((key) => {
          const meta = META[key];
          const state = heartbeat?.integrations?.[key];
          const ok = state?.status === 'connected';
          const tools = key === 'upwork_mcp' ? (state?.meta?.tools as string[] | undefined) : undefined;
          return (
            <Card key={key} className="flex flex-col">
              <div className="flex items-start justify-between gap-3 border-b border-border px-5 py-4">
                <div className="flex items-start gap-3">
                  <div className="mt-0.5 text-muted">{meta.icon}</div>
                  <div>
                    <div className="text-sm font-semibold text-fg">{meta.title}</div>
                    <p className="mt-0.5 text-xs text-muted">{meta.purpose}</p>
                  </div>
                </div>
                <IntegrationBadge status={state?.status} />
              </div>
              <CardBody className="flex-1 space-y-3 text-sm">
                {state?.detail && <p className="text-fg">{state.detail}</p>}
                {state?.checked_at && <p className="text-xs text-subtle">Checked {timeAgo(state.checked_at)}</p>}
                {!!tools?.length && (
                  <div>
                    <div className="mb-1 text-xs font-medium text-muted">Available MCP tools ({tools.length})</div>
                    <div className="flex flex-wrap gap-1">
                      {tools.map((t) => (
                        <code key={t} className="rounded bg-surface-2 px-1.5 py-0.5 text-[11px] text-muted">
                          {t}
                        </code>
                      ))}
                    </div>
                  </div>
                )}
                {!ok && <div className="rounded-lg bg-surface-2 p-3 text-xs leading-relaxed text-muted [&_code]:rounded [&_code]:bg-surface-3 [&_code]:px-1 [&_code]:text-fg">{meta.setup}</div>}
              </CardBody>
            </Card>
          );
        })}
      </div>
    </div>
  );
}
