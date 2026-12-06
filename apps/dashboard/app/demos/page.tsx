'use client';

import { ExternalLink, FolderGit2, Globe, ImageOff, MonitorPlay } from 'lucide-react';
import { Card, EmptyState, ErrorBox, PageHeader, Skeleton } from '@/components/ui';
import { DemoStatusBadge, QaBadge } from '@/components/status';
import { hostOf, timeAgo } from '@/lib/format';
import { supabase } from '@/lib/supabase';
import { unwrap, useQuery } from '@/lib/hooks';
import { one, signScreenshots } from '@/lib/demos';
import type { DemoProjectRow, GithubRepoRow, JobRow, QaScreenshotRow } from '@/lib/types';

type DemoListRow = DemoProjectRow & {
  jobs: Pick<JobRow, 'id' | 'title' | 'url' | 'status'> | Pick<JobRow, 'id' | 'title' | 'url' | 'status'>[] | null;
  github_repositories: Pick<GithubRepoRow, 'html_url' | 'full_name'> | Pick<GithubRepoRow, 'html_url' | 'full_name'>[] | null;
};

async function load() {
  const sb = supabase();
  const demos = unwrap(
    await sb.from('demo_projects').select('*, jobs(id, title, url, status), github_repositories(html_url, full_name)').order('updated_at', { ascending: false }),
  ) as DemoListRow[];
  let thumbs = new Map<string, string>();
  if (demos.length) {
    const shots = unwrap(
      await sb
        .from('qa_screenshots')
        .select('demo_id, page_path, viewport, storage_path, created_at')
        .in(
          'demo_id',
          demos.map((d) => d.id),
        )
        .order('created_at', { ascending: false })
        .limit(500),
    ) as Pick<QaScreenshotRow, 'demo_id' | 'page_path' | 'viewport' | 'storage_path' | 'created_at'>[];
    // Newest first: prefer the latest desktop homepage shot, else the latest of any kind.
    const paths = new Map<string, string>();
    for (const s of shots) if (s.viewport.startsWith('desktop') && s.page_path === '/' && !paths.has(s.demo_id)) paths.set(s.demo_id, s.storage_path);
    for (const s of shots) if (!paths.has(s.demo_id)) paths.set(s.demo_id, s.storage_path);
    const signed = await signScreenshots([...paths.values()]);
    thumbs = new Map([...paths].map(([demoId, p]) => [demoId, signed.get(p) ?? '']));
  }
  return { demos, thumbs };
}

export default function DemosPage() {
  const q = useQuery(load, [], { realtime: ['demo_projects'] });
  const demos = q.data?.demos ?? [];

  return (
    <>
      <PageHeader title="Demo projects" description="Custom demos built for jobs you approved. Each has its own isolated workspace, GitHub repository and Cloudflare Pages deployment." />
      <ErrorBox error={q.error} className="mb-4" />
      {q.loading && !q.data ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-72" />
          ))}
        </div>
      ) : !demos.length ? (
        <Card>
          <EmptyState icon={<MonitorPlay className="size-5" />} title="No demos yet" description="Approve a job on the Approvals page and the Demo Builder will create, deploy and test a custom demo for it." />
        </Card>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {demos.map((d) => {
            const job = one(d.jobs);
            const repo = one(d.github_repositories);
            const thumb = q.data?.thumbs.get(d.id);
            return (
              <Card key={d.id} className="flex flex-col overflow-hidden">
                <a href={`/demos/view/?id=${d.id}`} className="block aspect-[16/10] overflow-hidden border-b border-border bg-surface-2">
                  {thumb ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={thumb} alt={`${d.name} screenshot`} className="size-full object-cover object-top transition hover:scale-[1.02]" loading="lazy" />
                  ) : (
                    <div className="flex size-full flex-col items-center justify-center gap-2 text-subtle">
                      <ImageOff className="size-6" />
                      <span className="text-xs">No screenshots yet</span>
                    </div>
                  )}
                </a>
                <div className="flex flex-1 flex-col p-4">
                  <a href={`/demos/view/?id=${d.id}`} className="text-sm font-semibold text-fg hover:text-brand">
                    {d.name}
                  </a>
                  {job && (
                    <a href={`/jobs/view/?id=${job.id}`} className="mt-0.5 line-clamp-1 text-xs text-muted hover:text-fg">
                      {job.title}
                    </a>
                  )}
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    <DemoStatusBadge status={d.status} />
                    <QaBadge status={d.qa_status} />
                  </div>
                  <div className="mt-auto space-y-1.5 pt-4 text-xs">
                    {d.live_url ? (
                      <a href={d.live_url} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1.5 text-brand hover:underline">
                        <Globe className="size-3.5" /> {hostOf(d.live_url)} <ExternalLink className="size-3" />
                      </a>
                    ) : (
                      <span className="flex items-center gap-1.5 text-subtle">
                        <Globe className="size-3.5" /> Not deployed yet
                      </span>
                    )}
                    {repo ? (
                      <a href={repo.html_url} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1.5 text-muted hover:text-fg">
                        <FolderGit2 className="size-3.5" /> {repo.full_name}
                      </a>
                    ) : (
                      <span className="flex items-center gap-1.5 text-subtle">
                        <FolderGit2 className="size-3.5" /> No repository yet
                      </span>
                    )}
                    <div className="text-subtle">Updated {timeAgo(d.updated_at)}</div>
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </>
  );
}
