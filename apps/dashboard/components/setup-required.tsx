'use client';

import { Database, KeyRound } from 'lucide-react';
import { MISSING_ENV } from '@/lib/supabase';

/**
 * Shown when the dashboard was built without Supabase configuration.
 * Deliberately shows no sample data: nothing here is real until Supabase is connected.
 */
export function SetupRequired() {
  return (
    <div className="flex min-h-screen items-center justify-center px-4 py-12">
      <div className="w-full max-w-xl rounded-2xl border border-border bg-surface p-8 shadow-pop">
        <div className="mb-5 flex size-11 items-center justify-center rounded-xl bg-warning-soft text-warning">
          <Database className="size-5" />
        </div>
        <div className="mb-1 text-xs font-semibold tracking-wide text-warning uppercase">Setup required</div>
        <h1 className="text-xl font-semibold text-fg">Connect the dashboard to Supabase</h1>
        <p className="mt-2 text-sm text-muted">
          This build has no Supabase configuration, so there is no data to show. The dashboard never displays sample or fake data.
        </p>

        <div className="mt-6 rounded-xl border border-border bg-surface-2 p-4">
          <div className="mb-2 flex items-center gap-2 text-sm font-medium text-fg">
            <KeyRound className="size-4" /> Missing build-time variables
          </div>
          <ul className="space-y-1 font-mono text-xs text-danger">
            {MISSING_ENV.map((v) => (
              <li key={v}>{v}</li>
            ))}
          </ul>
        </div>

        <ol className="mt-6 space-y-3 text-sm text-fg">
          <li>
            <span className="font-medium">1.</span> Create a free Supabase project and run the SQL migrations in <code className="rounded bg-surface-2 px-1 text-xs">supabase/migrations</code>.
          </li>
          <li>
            <span className="font-medium">2.</span> Copy <code className="rounded bg-surface-2 px-1 text-xs">apps/dashboard/.env.example</code> to{' '}
            <code className="rounded bg-surface-2 px-1 text-xs">.env.local</code> and set the project URL and the <em>anon/publishable</em> key (Project Settings → API).
          </li>
          <li>
            <span className="font-medium">3.</span> For Cloudflare Pages, add the same two variables in the project&apos;s build settings and redeploy.
          </li>
          <li className="text-muted">Never use the service-role key here. It belongs only in the Pages Function secrets.</li>
        </ol>
        <p className="mt-6 text-xs text-muted">See SETUP.md in the repository for the full walkthrough.</p>
      </div>
    </div>
  );
}
