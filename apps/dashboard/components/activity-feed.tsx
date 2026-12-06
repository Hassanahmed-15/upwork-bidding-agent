'use client';

import { useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { cn, formatDate, timeAgo, titleCase } from '@/lib/format';
import type { ActivityRow } from '@/lib/types';
import { levelDotClass } from './status';
import { EmptyState, Skeleton } from './ui';

export function ActivityFeed({ rows, loading, compact }: { rows: ActivityRow[] | undefined; loading?: boolean; compact?: boolean }) {
  const [open, setOpen] = useState<number | null>(null);
  if (loading && !rows) {
    return (
      <div className="space-y-3 py-2">
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-8" />
        ))}
      </div>
    );
  }
  if (!rows?.length) return <EmptyState title="No activity yet" description="Every agent action and dashboard decision is recorded here." />;
  return (
    <ol className="relative">
      {rows.map((r, i) => {
        const hasDetails = r.details && Object.keys(r.details).length > 0;
        return (
          <li key={r.id} className="relative flex gap-3 py-2">
            {i < rows.length - 1 && <span className="absolute top-5 bottom-0 left-[4px] w-px bg-border" />}
            <span className={cn('relative mt-1.5 size-2.5 shrink-0 rounded-full ring-4 ring-surface', levelDotClass(r.level))} />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-baseline gap-x-2">
                <span className={cn('text-sm text-fg', compact && 'line-clamp-2')}>{r.message}</span>
              </div>
              <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] text-subtle">
                <span title={formatDate(r.created_at, true)}>{timeAgo(r.created_at)}</span>
                <span>·</span>
                <span>{titleCase(r.event)}</span>
                <span>·</span>
                <span>{r.source}</span>
                {r.job_id && (
                  <>
                    <span>·</span>
                    <a className="text-brand hover:underline" href={`/jobs/view/?id=${r.job_id}`}>
                      job
                    </a>
                  </>
                )}
                {!compact && hasDetails && (
                  <button onClick={() => setOpen(open === r.id ? null : r.id)} className="inline-flex items-center text-brand hover:underline">
                    details <ChevronRight className={cn('size-3 transition', open === r.id && 'rotate-90')} />
                  </button>
                )}
              </div>
              {open === r.id && hasDetails && (
                <pre className="prose-pre mt-2 max-h-64 overflow-auto rounded-lg bg-surface-2 p-3 font-mono text-[11px] text-muted">{JSON.stringify(r.details, null, 2)}</pre>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
