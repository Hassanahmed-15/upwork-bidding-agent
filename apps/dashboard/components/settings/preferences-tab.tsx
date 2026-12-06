'use client';

import { DEFAULT_SCORING_WEIGHTS, SCORE_DIMENSIONS, type Preferences } from '@uba/shared';
import { RotateCcw } from 'lucide-react';
import { Button, Field, Input, Notice, Select, SectionTitle, Switch, TagInput } from '../ui';
import { SaveBar, usePrefs } from './prefs-context';
import { cn } from '@/lib/format';

const DIM_LABELS: Record<string, string> = {
  skills_match: 'Skills match',
  budget_suitability: 'Budget suitability',
  demo_feasibility: 'Demo feasibility',
  client_quality: 'Client quality',
  requirements_clarity: 'Requirements clarity',
  competition: 'Competition',
};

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
  const weightSum = SCORE_DIMENSIONS.reduce((a, k) => a + (p.scoring_weights[k] ?? 0), 0);

  const toggleLevel = (lvl: 'entry' | 'intermediate' | 'expert') =>
    set('experience_levels', p.experience_levels.includes(lvl) ? p.experience_levels.filter((x) => x !== lvl) : [...p.experience_levels, lvl]);

  return (
    <div>
      {!!storedInvalid.length && (
        <Notice tone="warning" title="Stored preferences didn't validate, so defaults are shown" className="mb-6">
          {storedInvalid.join('; ')}
        </Notice>
      )}

      <Section title="Search keywords" description="What the agent searches for through the Upwork MCP, and what it filters out.">
        <Field label="Keywords to search" className="sm:col-span-2">
          <TagInput value={p.search_keywords} onChange={(v) => set('search_keywords', v)} placeholder="landing page, Next.js…" />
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
        <Field label="Types of websites you can build">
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
          <TagInput value={p.excluded_countries} onChange={(v) => set('excluded_countries', v)} placeholder="Country name as shown on Upwork" />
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
        </div>
      </Section>

      <Section title="Scoring weights" description="How the 0–100 match score is weighted. Weights are normalised, so they don't need to add to exactly 100.">
        <div className="space-y-3 sm:col-span-2">
          {SCORE_DIMENSIONS.map((k) => (
            <div key={k} className="grid grid-cols-[1fr_auto] items-center gap-3 sm:grid-cols-[180px_1fr_64px]">
              <span className="text-sm text-fg">{DIM_LABELS[k]}</span>
              <input
                type="range"
                min={0}
                max={50}
                value={p.scoring_weights[k]}
                onChange={(e) => update((d) => ({ ...d, scoring_weights: { ...d.scoring_weights, [k]: Number(e.target.value) } }))}
                className="order-3 col-span-2 accent-[var(--brand)] sm:order-none sm:col-span-1"
              />
              <Input
                type="number"
                min={0}
                max={100}
                value={p.scoring_weights[k]}
                onChange={(e) => update((d) => ({ ...d, scoring_weights: { ...d.scoring_weights, [k]: Math.max(0, Math.min(100, Number(e.target.value) || 0)) } }))}
                className="h-8 w-16 text-right"
              />
            </div>
          ))}
          <div className="flex items-center justify-between border-t border-border pt-3 text-sm">
            <span className={cn('font-medium', weightSum === 100 ? 'text-success' : 'text-warning')}>
              Total: {weightSum}
              {weightSum !== 100 && ' (will be normalised to 100)'}
            </span>
            <Button size="sm" variant="ghost" icon={<RotateCcw className="size-3.5" />} onClick={() => set('scoring_weights', { ...DEFAULT_SCORING_WEIGHTS })}>
              Reset to 25/20/20/15/10/10
            </Button>
          </div>
        </div>
      </Section>

      <Section title="Thresholds" description="Scores at or above the approval threshold go to Awaiting demo approval; between the two, Shortlisted; below, Archived.">
        <NumberField label="Approval threshold" value={p.approval_threshold} onChange={(v) => set('approval_threshold', Math.round(v ?? 70))} error={errors.approval_threshold} step="1" />
        <NumberField label="Shortlist threshold" value={p.shortlist_threshold} onChange={(v) => set('shortlist_threshold', Math.round(v ?? 50))} error={errors.shortlist_threshold} step="1" />
        <Field label="Timezone" hint="Used for schedules and dates" className="sm:col-span-2">
          <Input value={p.timezone} onChange={(e) => set('timezone', e.target.value)} />
        </Field>
        <Field label="Your name (for proposals)" className="sm:col-span-2">
          <Input value={p.freelancer_name} onChange={(e) => set('freelancer_name', e.target.value)} placeholder="Optional" />
        </Field>
      </Section>
      <SaveBar />
    </div>
  );
}
