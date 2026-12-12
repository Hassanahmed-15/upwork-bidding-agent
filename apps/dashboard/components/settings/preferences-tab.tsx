'use client';

import { AI_PRESET, type Preferences } from '@uba/shared';
import { Sparkles } from 'lucide-react';
import { Button, Field, Input, Notice, Select, Switch, TagInput } from '../ui';
import { SaveBar, usePrefs } from './prefs-context';
import { cn } from '@/lib/format';

function numOrNull(v: string): number | null {
  if (v.trim() === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function NumberField({ label, value, onChange, hint, error, step, placeholder }: { label: string; value: number | null; onChange: (v: number | null) => void; hint?: string; error?: string; step?: string; placeholder?: string }) {
  return (
    <Field label={label} hint={hint} error={error}>
      <Input type="number" step={step ?? 'any'} min={0} value={value ?? ''} placeholder={placeholder ?? 'Any'} onChange={(e) => onChange(numOrNull(e.target.value))} />
    </Field>
  );
}

function Section({ title, description, children }: { title: string; description?: string; children: React.ReactNode }) {
  return (
    <section className="grid grid-cols-1 gap-4 border-b border-border py-6 first:pt-0 last:border-0 lg:grid-cols-3">
      <div>
        <h3 className="text-sm font-semibold text-fg">{title}</h3>
        {description && <p className="mt-1 text-xs text-muted">{description}</p>}
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:col-span-2">{children}</div>
    </section>
  );
}

export function PreferencesTab() {
  const { draft: p, set, update, errors, storedInvalid } = usePrefs();

  const toggleLevel = (lvl: 'entry' | 'intermediate' | 'expert') =>
    set('experience_levels', p.experience_levels.includes(lvl) ? p.experience_levels.filter((x) => x !== lvl) : [...p.experience_levels, lvl]);

  return (
    <div>
      {!!storedInvalid.length && (
        <Notice tone="warning" title="Stored preferences didn't validate, so defaults are shown" className="mb-6">
          {storedInvalid.join('; ')}
        </Notice>
      )}

      <Notice tone="info" title="AI specialist preset" className="mb-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span>Voice agents & voice cloning, AI chatbots & RAG, and full AI apps. AI jobs only, $200+ fixed or $15+/hr. Fills the fields below; review, then Save.</span>
          <Button size="sm" icon={<Sparkles className="size-3.5" />} onClick={() => update((d) => ({ ...d, ...AI_PRESET }))}>
            Apply AI preset
          </Button>
        </div>
      </Notice>

      <Section title="Who you are" description="How the analyst and proposal writer describe you.">
        <Field label="Your role" className="sm:col-span-2">
          <Input value={p.freelancer_role} onChange={(e) => set('freelancer_role', e.target.value)} placeholder="AI engineer and full-stack developer" />
        </Field>
      </Section>

      <Section title="Job source" description="Best Matches uses Upwork's own recommendations for your profile: the same feed as Find Work → Best Matches. Upwork does the matching; the agent never scores jobs.">
        <Field label="Find jobs from" className="sm:col-span-2">
          <Select value={p.search_mode} onChange={(e) => set('search_mode', e.target.value as Preferences['search_mode'])}>
            <option value="best_match">Upwork Best Matches for my profile (recommended)</option>
            <option value="most_recent">Upwork Most Recent, matched to my profile</option>
            <option value="keywords">My keywords below</option>
          </Select>
        </Field>
        <div className="sm:col-span-2">
          <Switch checked={p.only_jobs_i_can_apply} onChange={(v) => set('only_jobs_i_can_apply', v)} label="Only show jobs I can apply to (opens each job on Upwork; skips ones you can't apply to or already applied to)" />
        </div>
        <div className="sm:col-span-2">
          <Switch checked={p.filter_jobs} onChange={(v) => set('filter_jobs', v)} label="Hide jobs that don't match my filters (off = show every job Upwork finds)" />
        </div>
      </Section>

      <Section title="Search keywords" description="Used when the job source is “My keywords”, and for filtering out jobs.">
        <Field label="Keywords to search" className="sm:col-span-2">
          <TagInput value={p.search_keywords} onChange={(v) => set('search_keywords', v)} placeholder="landing page, Next.js…" />
        </Field>
        <Field label="Job must mention at least one of" hint="Leave empty to allow any job. With AI terms here, non-AI jobs are hidden." className="sm:col-span-2">
          <TagInput value={p.require_any_keywords} onChange={(v) => set('require_any_keywords', v)} placeholder="AI, LLM, chatbot, voice agent…" />
        </Field>
        <Field label="Keywords to exclude" hint="Jobs mentioning these are archived without analysis" className="sm:col-span-2">
          <TagInput value={p.exclude_keywords} onChange={(v) => set('exclude_keywords', v)} placeholder="wordpress, shopify…" />
        </Field>
      </Section>

      <Section title="Skills & project types" description="Used for skills matching, demo feasibility and portfolio selection.">
        <Field label="Your skills" className="sm:col-span-2">
          <TagInput value={p.skills} onChange={(v) => set('skills', v)} />
        </Field>
        <Field label="Preferred categories">
          <TagInput value={p.preferred_categories} onChange={(v) => set('preferred_categories', v)} placeholder="Web Development…" />
        </Field>
        <Field label="Types of projects you build">
          <TagInput value={p.website_types} onChange={(v) => set('website_types', v)} />
        </Field>
        <Field label="Project types you don't want" hint="Matching jobs are archived with the reason shown" className="sm:col-span-2">
          <TagInput value={p.unwanted_project_types} onChange={(v) => set('unwanted_project_types', v)} />
        </Field>
      </Section>

      <Section title="Budget" description="Only stated budgets are checked; a missing budget never excludes a job.">
        <Field label="Job type preference">
          <Select value={p.job_type_preference} onChange={(e) => set('job_type_preference', e.target.value as Preferences['job_type_preference'])}>
            <option value="any">Fixed or hourly</option>
            <option value="fixed">Fixed price only</option>
            <option value="hourly">Hourly only</option>
          </Select>
        </Field>
        <NumberField label="Minimum hourly rate ($)" value={p.min_hourly_rate} onChange={(v) => set('min_hourly_rate', v)} error={errors.min_hourly_rate} />
        <NumberField label="Minimum fixed budget ($)" value={p.min_budget} onChange={(v) => set('min_budget', v)} error={errors.min_budget} />
        <NumberField label="Maximum fixed budget ($)" value={p.max_budget} onChange={(v) => set('max_budget', v)} error={errors.max_budget} />
      </Section>

      <Section title="Client & competition" description="Checked only when the data is available.">
        <NumberField label="Minimum client rating (0–5)" value={p.min_client_rating} onChange={(v) => set('min_client_rating', v)} error={errors.min_client_rating} step="0.1" />
        <NumberField label="Minimum client hires" value={p.min_client_hires} onChange={(v) => set('min_client_hires', v == null ? null : Math.round(v))} step="1" />
        <NumberField label="Maximum proposals already sent" value={p.max_proposals} onChange={(v) => set('max_proposals', v == null ? null : Math.round(v))} step="1" />
        <NumberField label="Maximum job age (hours)" value={p.max_job_age_hours} onChange={(v) => set('max_job_age_hours', v == null ? null : Math.round(v))} step="1" />
        <Field label="Countries to exclude" className="sm:col-span-2">
          <TagInput value={p.excluded_countries} onChange={(v) => set('excluded_countries', v)} placeholder="e.g. India, Pakistan (names or codes like IN, PK)" />
        </Field>
        <div className="space-y-3 sm:col-span-2">
          <div>
            <span className="mb-1.5 block text-xs font-medium text-fg">Experience levels</span>
            <div className="flex flex-wrap gap-2">
              {(['entry', 'intermediate', 'expert'] as const).map((lvl) => (
                <button
                  type="button"
                  key={lvl}
                  onClick={() => toggleLevel(lvl)}
                  className={cn(
                    'rounded-lg border px-3 py-1.5 text-sm capitalize transition',
                    p.experience_levels.includes(lvl) ? 'border-brand bg-brand-soft text-brand' : 'border-border text-muted hover:text-fg',
                  )}
                >
                  {lvl}
                </button>
              ))}
            </div>
            <p className="mt-1 text-xs text-muted">None selected means any level.</p>
          </div>
          <Switch checked={p.require_payment_verified} onChange={(v) => set('require_payment_verified', v)} label="Require payment-verified clients" />
          <Switch checked={p.exclude_if_interviewing} onChange={(v) => set('exclude_if_interviewing', v)} label="Hide jobs where the client is already interviewing someone" />
        </div>
      </Section>

      <Section title="General" description="The agent never scores or ranks jobs (Upwork API terms §5.9). Your filters above decide which search results are hidden; you choose which jobs to analyse.">
        <Field label="Timezone" hint="Used for schedules and dates" className="sm:col-span-2">
          <Input value={p.timezone} onChange={(e) => set('timezone', e.target.value)} />
        </Field>
        <Field label="Your name (for proposals)" className="sm:col-span-2">
          <Input value={p.freelancer_name} onChange={(e) => set('freelancer_name', e.target.value)} placeholder="Optional" />
        </Field>
        <Field label="AI-assistance note on proposals" className="sm:col-span-2">
          <Switch checked={p.proposal_ai_disclosure} onChange={(v) => set('proposal_ai_disclosure', v)} label={p.proposal_ai_disclosure ? 'On: adds "(AI-assisted draft, reviewed and sent by me.)"' : 'Off'} />
          <p className="mt-1 text-xs text-muted">Upwork API &amp; MCP Terms §9.7 ask for AI-assisted content to be disclosed. Recommended: on.</p>
        </Field>
      </Section>
      <SaveBar />
    </div>
  );
}
