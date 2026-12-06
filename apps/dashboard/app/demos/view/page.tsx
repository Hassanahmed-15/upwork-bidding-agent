'use client';

import { Suspense, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { AlertTriangle, ArrowLeft, CheckCircle2, CircleSlash, ExternalLink, FolderGit2, Globe, ImageOff, MinusCircle, ScrollText, XCircle } from 'lucide-react';
import type { QaItem } from '@uba/shared';
import { Badge, Card, CardBody, CardHeader, Dialog, EmptyState, ErrorBox, KeyValue, LinkButton, List, Notice, SectionTitle, Skeleton, Tabs } from '@/components/ui';
import { DemoPlanView } from '@/components/analysis-view';
import { DemoStatusBadge, DeploymentBadge, JobStatusBadge, levelDotClass, QaBadge } from '@/components/status';
import { cn, formatDate, hostOf, timeAgo } from '@/lib/format';
import { supabase } from '@/lib/supabase';
import { unwrap, useQuery } from '@/lib/hooks';
import { signScreenshots } from '@/lib/demos';
import type { DemoBuildLogRow, DemoProjectRow, DeploymentRow, GithubRepoRow, JobRow, QaResultRow, QaScreenshotRow } from '@/lib/types';

interface Detail {
  demo: DemoProjectRow | null;
  job: Pick<JobRow, 'id' | 'title' | 'url' | 'status'> | null;
  repo: GithubRepoRow | null;
  deployments: DeploymentRow[];
  qa: QaResultRow[];
  shots: (QaScreenshotRow & { url: string | null })[];
  logs: DemoBuildLogRow[];
}

async function load(id: string): Promise<Detail> {
  const sb = supabase();
  const demo = unwrap(await sb.from('demo_projects').select('*').eq('id', id).maybeSingle()) as DemoProjectRow | null;
  if (!demo) return { demo: null, job: null, repo: null, deployments: [], qa: [], shots: [], logs: [] };
  const [job, repo, deployments, qa, logs] = await Promise.all([
    sb.from('jobs').select('id, title, url, status').eq('id', demo.job_id).maybeSingle(),
    sb.from('github_repositories').select('*').eq('demo_id', id).maybeSingle(),
    sb.from('deployments').select('*').eq('demo_id', id).order('created_at', { ascending: false }),
    sb.from('qa_results').select('*').eq('demo_id', id).order('created_at', { ascending: false }),
    sb.from('demo_build_logs').select('*').eq('demo_id', id).order('created_at', { ascending: true }).limit(1000),
  ]);
  const qaRows = (unwrap(qa) as QaResultRow[]) ?? [];
  let shots: Detail['shots'] = [];
  if (qaRows[0]) {
    const rows = (unwrap(await sb.from('qa_screenshots').select('*').eq('qa_result_id', qaRows[0].id).order('page_path')) as QaScreenshotRow[]) ?? [];
    const signed = await signScreenshots(rows.map((r) => r.storage_path));
    shots = rows.map((r) => ({ ...r, url: signed.get(r.storage_path) ?? null }));
  }
  return {
    demo,
    job: unwrap(job) as Detail['job'],
    repo: unwrap(repo) as GithubRepoRow | null,
    deployments: (unwrap(deployments) as DeploymentRow[]) ?? [],
    qa: qaRows,
    shots,
    logs: (unwrap(logs) as DemoBuildLogRow[]) ?? [],
  };
}

function QaList({ title, items, icon, tone }: { title: string; items: QaItem[]; icon: React.ReactNode; tone: string }) {
  if (!items?.length) return null;
  return (
    <div>
      <SectionTitle>
        <span className="inline-flex items-center gap-1.5">
          {icon} {title} ({items.length})
        </span>
      </SectionTitle>
      <ul className="divide-y divide-border rounded-lg border border-border">
        {items.map((it, i) => (
          <li key={i} className="px-3 py-2 text-sm">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <span className={cn('font-medium', tone)}>{it.name}</span>
              <span className="font-mono text-[11px] text-subtle">
                {it.page}
                {it.viewport ? ` · ${it.viewport}` : ''}
              </span>
            </div>
            {it.detail && <div className="prose-pre mt-0.5 text-xs text-muted">{it.detail}</div>}
          </li>
        ))}
      </ul>
    </div>
  );
}

function DemoDetailInner() {
  const id = useSearchParams().get('id') ?? '';
  const q = useQuery(() => load(id), [id], { realtime: ['demo_projects'], enabled: !!id, pollMs: 30_000 });
  const [tab, setTab] = useState<'qa' | 'screens' | 'logs' | 'deploys' | 'plan'>('qa');
  const [lightbox, setLightbox] = useState<string | null>(null);

  if (!id) return <EmptyState title="No demo selected" />;
  if (q.loading && !q.data) return <Skeleton className="h-96" />;
  if (q.error) return <ErrorBox error={q.error} />;
  const d = q.data!;
  if (!d.demo) return <EmptyState title="Demo not found" />;
  const demo = d.demo;
  const latestQa = d.qa[0] ?? null;
  const latestDeploy = d.deployments[0] ?? null;

  return (
    <>
      <a href="/demos/" className="mb-4 inline-flex items-center gap-1 text-sm text-muted hover:text-fg">
        <ArrowLeft className="size-4" /> Demo projects
      </a>
      <div className="mb-6 flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="min-w-0">
          <h1 className="text-xl font-semibold tracking-tight text-fg">{demo.name}</h1>
          {d.job && (
            <a href={`/jobs/view/?id=${d.job.id}`} className="mt-1 block text-sm text-muted hover:text-fg">
              For: {d.job.title}
            </a>
          )}
          <div className="mt-2 flex flex-wrap gap-1.5">
            <DemoStatusBadge status={demo.status} />
            <QaBadge status={demo.qa_status} />
            {d.job && <JobStatusBadge status={d.job.status} />}
            <Badge>{demo.stack}</Badge>
            {demo.fix_iterations > 0 && <Badge tone="warning">{demo.fix_iterations} fix iteration{demo.fix_iterations === 1 ? '' : 's'}</Badge>}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {demo.live_url && (
            <LinkButton href={demo.live_url} external variant="primary" icon={<Globe className="size-4" />}>
              Open live demo
            </LinkButton>
          )}
          {d.repo && (
            <LinkButton href={d.repo.html_url} external icon={<FolderGit2 className="size-4" />}>
              Repository
            </LinkButton>
          )}
          {d.job?.url && (
            <LinkButton href={d.job.url} external icon={<ExternalLink className="size-4" />}>
              Upwork job
            </LinkButton>
          )}
        </div>
      </div>

      {demo.error && (
        <Notice tone="danger" title="Last error" icon={<AlertTriangle className="size-4" />} className="mb-4">
          <span className="prose-pre">{demo.error}</span>
        </Notice>
      )}
      {latestDeploy?.status === 'limit_reached' && (
        <Notice tone="warning" title="Cloudflare free-tier limit reached" className="mb-4">
          Deployment was stopped rather than switching to a paid service. It can be retried when the limit resets.
        </Notice>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <Card>
            <div className="px-5 pt-2">
              <Tabs
                value={tab}
                onChange={setTab}
                tabs={[
                  { id: 'qa', label: 'QA report' },
                  { id: 'screens', label: 'Screenshots', count: d.shots.length },
                  { id: 'logs', label: 'Build logs', count: d.logs.length },
                  { id: 'deploys', label: 'Deployments', count: d.deployments.length },
                  { id: 'plan', label: 'Plan' },
                ]}
              />
            </div>
            <CardBody>
              {tab === 'qa' &&
                (latestQa ? (
                  <div className="space-y-5">
                    <div className="flex flex-wrap items-center gap-3">
                      <QaBadge status={latestQa.status} />
                      <span className="text-xs text-muted">
                        Iteration {latestQa.iteration} · {formatDate(latestQa.created_at, true)} · {hostOf(latestQa.target_url)}
                      </span>
                    </div>
                    <div className="grid grid-cols-3 gap-3 text-center">
                      {[
                        ['Passed', latestQa.passed.length, 'text-success'],
                        ['Failed', latestQa.failed.length, 'text-danger'],
                        ['Skipped', latestQa.skipped.length, 'text-muted'],
                      ].map(([label, n, cls]) => (
                        <div key={label as string} className="rounded-lg border border-border p-3">
                          <div className={cn('text-2xl font-semibold tabular-nums', cls as string)}>{n as number}</div>
                          <div className="text-xs text-muted">{label as string}</div>
                        </div>
                      ))}
                    </div>
                    {latestQa.summary && <p className="text-sm text-fg">{latestQa.summary}</p>}
                    <QaList title="Failed" items={latestQa.failed} icon={<XCircle className="size-3.5" />} tone="text-danger" />
                    <QaList title="Console errors" items={latestQa.console_errors} icon={<AlertTriangle className="size-3.5" />} tone="text-danger" />
                    <QaList title="Failed network requests" items={latestQa.network_failures} icon={<AlertTriangle className="size-3.5" />} tone="text-warning" />
                    <QaList title="Broken links" items={latestQa.broken_links} icon={<CircleSlash className="size-3.5" />} tone="text-warning" />
                    <QaList title="Visual issues" items={latestQa.visual_issues} icon={<AlertTriangle className="size-3.5" />} tone="text-warning" />
                    {!!latestQa.suggested_fixes.length && (
                      <div>
                        <SectionTitle>Suggested fixes</SectionTitle>
                        <List items={latestQa.suggested_fixes} />
                      </div>
                    )}
                    <QaList title="Skipped (could not be completed)" items={latestQa.skipped} icon={<MinusCircle className="size-3.5" />} tone="text-muted" />
                    <QaList title="Passed" items={latestQa.passed} icon={<CheckCircle2 className="size-3.5" />} tone="text-success" />
                    {d.qa.length > 1 && (
                      <div>
                        <SectionTitle>Earlier runs</SectionTitle>
                        <ul className="space-y-1 text-xs text-muted">
                          {d.qa.slice(1).map((r) => (
                            <li key={r.id}>
                              Iteration {r.iteration}: {r.status} · {r.passed.length} passed, {r.failed.length} failed · {timeAgo(r.created_at)}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                ) : (
                  <EmptyState title="No QA run yet" description="Playwright tests run against the deployed site after each deployment." />
                ))}

              {tab === 'screens' &&
                (d.shots.length ? (
                  <div className="grid gap-4 sm:grid-cols-2">
                    {d.shots.map((s) => (
                      <figure key={s.id} className="overflow-hidden rounded-lg border border-border">
                        {s.url ? (
                          <button onClick={() => setLightbox(s.url)} className="block aspect-[4/3] w-full overflow-hidden bg-surface-2">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src={s.url} alt={`${s.page_path} at ${s.viewport}`} className="size-full object-cover object-top" loading="lazy" />
                          </button>
                        ) : (
                          <div className="flex aspect-[4/3] items-center justify-center bg-surface-2 text-subtle">
                            <ImageOff className="size-5" />
                          </div>
                        )}
                        <figcaption className="flex justify-between px-3 py-2 text-xs text-muted">
                          <code>{s.page_path}</code>
                          <span>
                            {s.viewport}
                            {s.width ? ` · ${s.width}px` : ''}
                          </span>
                        </figcaption>
                      </figure>
                    ))}
                  </div>
                ) : (
                  <EmptyState icon={<ImageOff className="size-5" />} title="No screenshots" description="Screenshots from the latest QA run appear here." />
                ))}

              {tab === 'logs' &&
                (d.logs.length ? (
                  <ol className="space-y-2">
                    {d.logs.map((l) => (
                      <li key={l.id} className="flex gap-3 text-sm">
                        <span className={cn('mt-1.5 size-2 shrink-0 rounded-full', levelDotClass(l.level))} />
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-baseline gap-x-2">
                            <span className="font-mono text-[11px] text-subtle">{new Date(l.created_at).toLocaleTimeString()}</span>
                            <span className="rounded bg-surface-2 px-1.5 text-[11px] text-muted">{l.step}</span>
                            <span className="text-fg">{l.message}</span>
                          </div>
                          {l.output && (
                            <details className="mt-1">
                              <summary className="cursor-pointer text-xs text-brand">output</summary>
                              <pre className="prose-pre mt-1 max-h-72 overflow-auto rounded-lg bg-surface-2 p-3 font-mono text-[11px] text-muted">{l.output}</pre>
                            </details>
                          )}
                        </div>
                      </li>
                    ))}
                  </ol>
                ) : (
                  <EmptyState icon={<ScrollText className="size-5" />} title="No build logs yet" />
                ))}

              {tab === 'deploys' &&
                (d.deployments.length ? (
                  <ul className="space-y-3">
                    {d.deployments.map((dep) => (
                      <li key={dep.id} className="rounded-lg border border-border p-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <DeploymentBadge status={dep.status} />
                            {dep.verified && <Badge tone="success">URL verified</Badge>}
                          </div>
                          <span className="text-xs text-muted">{formatDate(dep.created_at, true)}</span>
                        </div>
                        <dl className="mt-2 divide-y divide-border">
                          <KeyValue label="Project" value={dep.project_name} mono />
                          <KeyValue
                            label="URL"
                            value={
                              dep.url ? (
                                <a href={dep.url} target="_blank" rel="noopener noreferrer" className="text-brand hover:underline">
                                  {hostOf(dep.url)}
                                </a>
                              ) : null
                            }
                          />
                          <KeyValue label="Commit" value={dep.commit_sha?.slice(0, 7)} mono />
                        </dl>
                        {dep.error && <p className="mt-2 text-xs text-danger">{dep.error}</p>}
                        {dep.build_log && (
                          <details className="mt-2">
                            <summary className="cursor-pointer text-xs text-brand">Build log</summary>
                            <pre className="prose-pre mt-1 max-h-72 overflow-auto rounded-lg bg-surface-2 p-3 font-mono text-[11px] text-muted">{dep.build_log}</pre>
                          </details>
                        )}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <EmptyState title="Not deployed yet" description="A demo is only marked deployed after its Cloudflare Pages URL has been verified." />
                ))}

              {tab === 'plan' && (demo.plan ? <DemoPlanView plan={demo.plan} /> : <p className="text-sm text-subtle italic">No plan stored.</p>)}
              {tab === 'plan' && demo.requirements && (
                <div className="mt-5">
                  <SectionTitle>Approved requirements</SectionTitle>
                  <pre className="prose-pre rounded-lg bg-surface-2 p-3 font-mono text-[11px] text-muted">{demo.requirements}</pre>
                </div>
              )}
            </CardBody>
          </Card>
        </div>

        <div className="space-y-6">
          <Card>
            <CardHeader title="Summary" />
            <CardBody>
              <dl className="divide-y divide-border">
                <KeyValue label="Slug" value={demo.slug} mono />
                <KeyValue
                  label="Live URL"
                  value={
                    demo.live_url ? (
                      <a href={demo.live_url} target="_blank" rel="noopener noreferrer" className="text-brand hover:underline">
                        {hostOf(demo.live_url)}
                      </a>
                    ) : null
                  }
                />
                <KeyValue label="Latest deploy" value={latestDeploy ? `${latestDeploy.status} · ${timeAgo(latestDeploy.created_at)}` : null} />
                <KeyValue label="QA" value={latestQa ? `${latestQa.passed.length} passed, ${latestQa.failed.length} failed` : null} />
                <KeyValue label="Created" value={formatDate(demo.created_at, true)} />
                <KeyValue label="Updated" value={timeAgo(demo.updated_at)} />
                <KeyValue label="Workspace" value={demo.workspace_path} mono />
              </dl>
            </CardBody>
          </Card>
          {d.repo && (
            <Card>
              <CardHeader title="GitHub" icon={<FolderGit2 className="size-4" />} />
              <CardBody>
                <a href={d.repo.html_url} target="_blank" rel="noopener noreferrer" className="text-sm font-medium text-brand hover:underline">
                  {d.repo.full_name}
                </a>
                <div className="mt-1 text-xs text-muted">
                  {d.repo.private ? 'Private' : 'Public'} · {d.repo.default_branch}
                </div>
                {!!d.repo.commits?.length && (
                  <ul className="mt-3 space-y-2">
                    {[...d.repo.commits].reverse().slice(0, 10).map((c) => (
                      <li key={c.sha} className="text-xs">
                        <a href={`${d.repo!.html_url}/commit/${c.sha}`} target="_blank" rel="noopener noreferrer" className="font-mono text-brand hover:underline">
                          {c.sha.slice(0, 7)}
                        </a>{' '}
                        <span className="text-fg">{c.message}</span>
                        <div className="text-subtle">{timeAgo(c.at)}</div>
                      </li>
                    ))}
                  </ul>
                )}
              </CardBody>
            </Card>
          )}
        </div>
      </div>

      <Dialog open={!!lightbox} onClose={() => setLightbox(null)} wide title="Screenshot">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {lightbox && <img src={lightbox} alt="QA screenshot" className="w-full rounded-lg" />}
      </Dialog>
    </>
  );
}

export default function DemoDetailPage() {
  return (
    <Suspense fallback={<Skeleton className="h-96" />}>
      <DemoDetailInner />
    </Suspense>
  );
}
