'use client';

import { Cpu, MemoryStick, Send } from 'lucide-react';
import { LLM_ROLES, NOTIFICATION_EVENTS, UPWORK_SAFETY_CEILINGS, type LlmRole, type NotificationEvent, type UsageLimits } from '@uba/shared';
import { useUpworkSafety } from '@/lib/safety';
import { Badge, Card, CardBody, CardHeader, Field, Input, Notice, Switch } from '../ui';
import { SaveBar, usePrefs } from './prefs-context';
import { titleCase } from '@/lib/format';
import type { HeartbeatRow } from '@/lib/types';

const ROLE_HELP: Record<LlmRole, string> = {
  job_analyst: 'Reads each job and scores fit, feasibility and clarity',
  client_analyst: 'Summarises client history and red flags',
  website_planner: 'Turns requirements into pages, sections and a style',
  website_coder: 'Writes the demo code (benefits most from a coder model)',
  qa: 'Reviews QA failures and proposes fixes',
  proposal_writer: 'Writes the tailored proposal',
};

const RECOMMENDED = [
  { name: 'qwen3.5:9b', size: '6.6 GB', note: 'Recommended default for this 16 GB M4 MacBook. Good at structured JSON, writing and code.', fit: 'fits' },
  { name: 'qwen2.5-coder:7b', size: '4.7 GB', note: 'Lighter coding model. Use it for website_coder if memory is tight.', fit: 'fits' },
  { name: 'qwen2.5-coder:14b', size: '9.0 GB', note: 'Stronger coder; close other apps first. Close to the ~10–11 GB GPU limit on 16 GB.', fit: 'tight' },
  { name: 'qwen3-coder:30b', size: '19 GB', note: 'Excellent coder, but needs a 32 GB+ Mac.', fit: 'too big' },
  { name: 'glm-4.7-flash', size: '19 GB', note: 'Strong agentic coder, but needs a 32 GB+ Mac.', fit: 'too big' },
];

export function ModelsTab({ heartbeat }: { heartbeat: HeartbeatRow | null }) {
  const { draft, update, errors } = usePrefs();
  const m = draft.ai_models;
  const setModel = (patch: Partial<typeof m>) => update((d) => ({ ...d, ai_models: { ...d.ai_models, ...patch } }));
  const installed = (heartbeat?.integrations?.ollama?.meta?.models as string[] | undefined) ?? [];
  const ollama = heartbeat?.integrations?.ollama;

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader title="Ollama" description="All models run locally on your MacBook. No OpenAI or Anthropic key is needed." icon={<Cpu className="size-4" />} />
        <CardBody>
          {ollama ? (
            <div className="text-sm">
              <span className="font-medium text-fg">{ollama.status === 'connected' ? 'Connected' : titleCase(ollama.status)}</span>
              <span className="text-muted"> · {ollama.detail}</span>
              {!!installed.length && (
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {installed.map((name) => (
                    <button key={name} type="button" onClick={() => setModel({ default_model: name })} title="Use as default">
                      <Badge tone={name === m.default_model ? 'brand' : 'neutral'}>{name}</Badge>
                    </button>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <p className="text-sm text-muted">The agent hasn&apos;t reported Ollama status yet. Start the local agent to see installed models.</p>
          )}
        </CardBody>
      </Card>

      <Card>
        <CardHeader title="Model selection" description="Model names must match `ollama list`. Role overrides fall back to the default when empty." />
        <CardBody className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Default model" error={errors['ai_models.default_model']}>
              <Input value={m.default_model} onChange={(e) => setModel({ default_model: e.target.value.trim() })} list="installed-models" />
            </Field>
            <Field label="Vision model for QA screenshots (optional)" hint="e.g. qwen2.5vl:7b. Leave empty to skip visual AI review." error={errors['ai_models.vision_model']}>
              <Input value={m.vision_model} onChange={(e) => setModel({ vision_model: e.target.value.trim() })} list="installed-models" />
            </Field>
            <Field label="Temperature" hint="0 to 2. Lower is more consistent.">
              <Input type="number" step="0.1" min={0} max={2} value={m.temperature} onChange={(e) => setModel({ temperature: Number(e.target.value) })} />
            </Field>
            <Field label="Context window (tokens)" hint="16k fits comfortably with a 9B model on 16 GB.">
              <Input type="number" step="1024" min={2048} max={262144} value={m.context_window} onChange={(e) => setModel({ context_window: Number(e.target.value) })} />
            </Field>
          </div>
          <div className="border-t border-border pt-4">
            <div className="mb-3 text-xs font-semibold tracking-wide text-muted uppercase">Per-role overrides</div>
            <div className="grid gap-4 sm:grid-cols-2">
              {LLM_ROLES.map((role) => (
                <Field key={role} label={titleCase(role)} hint={ROLE_HELP[role]}>
                  <Input
                    value={m.role_models[role] ?? ''}
                    placeholder={`Default (${m.default_model})`}
                    list="installed-models"
                    onChange={(e) => setModel({ role_models: { ...m.role_models, [role]: e.target.value.trim() } })}
                  />
                </Field>
              ))}
            </div>
          </div>
          <datalist id="installed-models">
            {installed.map((n) => (
              <option key={n} value={n} />
            ))}
          </datalist>
        </CardBody>
      </Card>

      <Card>
        <CardHeader title="Recommendations for this Mac" description="Apple M4, 16 GB unified memory. macOS lets the GPU use roughly 10–11 GB of it." icon={<MemoryStick className="size-4" />} />
        <ul className="divide-y divide-border">
          {RECOMMENDED.map((r) => (
            <li key={r.name} className="px-5 py-3">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <code className="text-sm font-medium text-fg">{r.name}</code>
                <span className="text-sm text-muted tabular-nums">{r.size}</span>
                <Badge tone={r.fit === 'fits' ? 'success' : r.fit === 'tight' ? 'warning' : 'danger'}>{r.fit}</Badge>
              </div>
              <p className="mt-1 text-sm text-muted">{r.note}</p>
            </li>
          ))}
        </ul>
        <CardBody className="border-t border-border text-xs text-muted">
          Install with <code className="rounded bg-surface-2 px-1">ollama pull qwen3.5:9b</code>. Ollama listens on 127.0.0.1 only; the cloud dashboard never connects to it.
        </CardBody>
      </Card>
      <SaveBar />
    </div>
  );
}

const EVENT_LABELS: Record<NotificationEvent, string> = {
  new_jobs: 'New relevant jobs found',
  approval_needed: 'Jobs need demo approval',
  demo_started: 'Demo creation started',
  demo_deployed: 'Demo deployment completed',
  qa_failed: 'QA failed',
  proposal_ready: 'Proposal ready',
  task_failed: 'An agent task failed',
  search_reminder: 'Search reminders at your scheduled times',
};

export function NotificationsTab({ heartbeat }: { heartbeat: HeartbeatRow | null }) {
  const { draft, set, errors } = usePrefs();
  const tg = heartbeat?.integrations?.telegram;
  const toggle = (ev: NotificationEvent) => set('notify_events', draft.notify_events.includes(ev) ? draft.notify_events.filter((e) => e !== ev) : [...draft.notify_events, ev]);

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader title="Telegram" description="Notifications are sent by the local agent through your own bot." icon={<Send className="size-4" />} />
        <CardBody className="space-y-4">
          <Switch checked={draft.telegram_enabled} onChange={(v) => set('telegram_enabled', v)} label="Send Telegram notifications" />
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Chat ID" hint="Message your bot, then open https://api.telegram.org/bot<TOKEN>/getUpdates to find chat.id" error={errors.telegram_chat_id}>
              <Input value={draft.telegram_chat_id} onChange={(e) => set('telegram_chat_id', e.target.value.trim())} placeholder="123456789" />
            </Field>
            <Field label="Dashboard URL" hint="Used for links in notifications, e.g. https://your-dashboard.pages.dev" error={errors.dashboard_url}>
              <Input value={draft.dashboard_url} onChange={(e) => set('dashboard_url', e.target.value.trim())} placeholder="https://…pages.dev" />
            </Field>
          </div>
          <Notice tone={tg?.status === 'connected' ? 'success' : 'warning'}>
            {tg?.status === 'connected'
              ? `Bot connected: ${tg.detail}`
              : 'The bot token lives only on your Mac: set TELEGRAM_BOT_TOKEN in apps/agent/.env (create a bot with @BotFather). It is never stored in the cloud.'}
          </Notice>
        </CardBody>
      </Card>
      <Card>
        <CardHeader title="Notify me when…" />
        <CardBody className="grid gap-3 sm:grid-cols-2">
          {NOTIFICATION_EVENTS.map((ev) => (
            <Switch key={ev} checked={draft.notify_events.includes(ev)} onChange={() => toggle(ev)} label={EVENT_LABELS[ev]} />
          ))}
        </CardBody>
      </Card>
      <SaveBar />
    </div>
  );
}

const LIMIT_FIELDS: { key: keyof UsageLimits; label: string; hint: string }[] = [
  { key: 'max_jobs_per_search', label: 'Jobs per search', hint: 'Maximum jobs fetched from the MCP per search run' },
  { key: 'max_analyses_per_day', label: 'Analyses per day', hint: 'Caps local LLM time spent on analysis' },
  { key: 'max_demos_per_day', label: 'Demo builds per day', hint: 'Extra approved demos wait until the next day' },
  { key: 'max_deployments_per_month', label: 'Deployments per month', hint: 'Cloudflare Pages free plan allows 500' },
  { key: 'max_fix_iterations', label: 'QA fix iterations', hint: 'Test → fix → redeploy loops per demo' },
  { key: 'max_deploy_fix_attempts', label: 'Deployment fix attempts', hint: 'Automatic fixes after a failed deployment' },
  { key: 'task_timeout_minutes', label: 'Task timeout (minutes)', hint: 'A task is stopped after this long' },
  { key: 'max_task_attempts', label: 'Task attempts', hint: 'Retries for a failing task (1–5)' },
];

const SAFETY_FIELDS: { key: keyof typeof UPWORK_SAFETY_CEILINGS; label: string; hint: string; min?: boolean }[] = [
  { key: 'max_upwork_searches_per_day', label: 'Searches per 24 hours', hint: 'Hard maximum 12' },
  { key: 'min_minutes_between_searches', label: 'Minutes between searches', hint: 'Hard minimum 10', min: true },
  { key: 'max_upwork_calls_per_day', label: 'Upwork calls per 24 hours', hint: 'All MCP calls; hard maximum 120' },
  { key: 'max_job_fetches_per_day', label: 'Full job fetches per 24 hours', hint: 'When you analyse a job; hard maximum 40' },
  { key: 'upwork_call_spacing_seconds', label: 'Seconds between Upwork calls', hint: 'Human pacing; hard minimum 3', min: true },
  { key: 'max_proposals_per_day', label: 'Proposal drafts per 24 hours', hint: 'Hard maximum 25' },
  { key: 'submissions_warning_per_day', label: 'Warn after submissions per 24 hours', hint: 'Shown when you mark proposals submitted' },
];

function SafetyCard() {
  const { draft, update, errors } = usePrefs();
  const { usage } = useUpworkSafety();
  const limits = draft.usage_limits;
  const meter = (label: string, used: number | undefined, max: number) => (
    <div key={label}>
      <div className="flex items-baseline justify-between text-sm">
        <span className="text-fg">{label}</span>
        <span className="tabular-nums text-muted">{used ?? '…'} / {max}</span>
      </div>
      <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-surface-3">
        <div className={(used ?? 0) / max > 0.8 ? 'h-full bg-warning' : 'h-full bg-brand'} style={{ width: `${Math.min(100, ((used ?? 0) / max) * 100)}%` }} />
      </div>
    </div>
  );
  return (
    <Card>
      <CardHeader
        title="Upwork safety limits"
        description="Keeps your Upwork usage at a normal, human pace so it never looks like bulk access, monitoring or spam. The agent blocks anything over these limits; they can't be raised past the hard ceilings."
      />
      <CardBody className="space-y-5">
        <div className="grid gap-4 sm:grid-cols-2">
          {meter('Searches (last 24h)', usage?.searches_today, limits.max_upwork_searches_per_day)}
          {meter('Upwork calls (last 24h)', usage?.calls_today, limits.max_upwork_calls_per_day)}
          {meter('Full job fetches (last 24h)', usage?.fetches_today, limits.max_job_fetches_per_day)}
          {meter('Proposal drafts (last 24h)', usage?.proposals_today, limits.max_proposals_per_day)}
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          {SAFETY_FIELDS.map((f) => (
            <Field key={f.key} label={f.label} hint={f.hint} error={errors[`usage_limits.${f.key}`]}>
              <Input
                type="number"
                min={f.min ? UPWORK_SAFETY_CEILINGS[f.key] : 1}
                max={f.min ? undefined : UPWORK_SAFETY_CEILINGS[f.key]}
                step={1}
                value={limits[f.key]}
                onChange={(e) => update((d) => ({ ...d, usage_limits: { ...d.usage_limits, [f.key]: Math.round(Number(e.target.value) || 0) } }))}
              />
            </Field>
          ))}
        </div>
      </CardBody>
    </Card>
  );
}

export function UsageTab({ deploymentsThisMonth }: { deploymentsThisMonth: number | undefined }) {
  const { draft, update, errors } = usePrefs();
  const limits = draft.usage_limits;
  const pct = deploymentsThisMonth != null ? Math.min(100, (deploymentsThisMonth / 500) * 100) : 0;
  return (
    <div className="space-y-6">
      <Card>
        <CardHeader title="Free-tier usage" description="Everything runs on free tiers. When a limit is reached the agent stops and tells you; it never switches to a paid service." />
        <CardBody className="space-y-4">
          <div>
            <div className="flex items-baseline justify-between text-sm">
              <span className="text-fg">Cloudflare Pages deployments this month</span>
              <span className="text-muted tabular-nums">{deploymentsThisMonth ?? '…'} / 500</span>
            </div>
            <div className="mt-2 h-2 overflow-hidden rounded-full bg-surface-3">
              <div className={pct > 80 ? 'h-full bg-warning' : 'h-full bg-brand'} style={{ width: `${pct}%` }} />
            </div>
          </div>
          <ul className="space-y-1 text-xs text-muted">
            <li>Supabase free: 500 MB database, 1 GB file storage, 50k monthly active users. Old screenshots can be pruned from Storage.</li>
            <li>Cloudflare Pages free: 500 deployments/month, 20,000 files per site, unlimited bandwidth.</li>
            <li>Pages Functions (agent API) free: 100,000 requests/day; the agent uses about 5–8k/day.</li>
            <li>GitHub free: unlimited public and private repositories.</li>
            <li>Ollama: free and local; limited only by your Mac&apos;s memory and time.</li>
          </ul>
        </CardBody>
      </Card>
      <SafetyCard />
      <Card>
        <CardHeader title="Agent limits" />
        <CardBody className="grid gap-4 sm:grid-cols-2">
          {LIMIT_FIELDS.map((f) => (
            <Field key={f.key} label={f.label} hint={f.hint} error={errors[`usage_limits.${f.key}`]}>
              <Input
                type="number"
                min={0}
                step={1}
                value={limits[f.key]}
                onChange={(e) => update((d) => ({ ...d, usage_limits: { ...d.usage_limits, [f.key]: Math.round(Number(e.target.value) || 0) } }))}
              />
            </Field>
          ))}
        </CardBody>
      </Card>
      <SaveBar />
    </div>
  );
}
