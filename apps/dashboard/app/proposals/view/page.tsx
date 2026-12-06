'use client';

import { Suspense, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { AlertTriangle, ArrowLeft, CheckCircle2, ExternalLink, Globe, Link2, RefreshCcw, RotateCcw, Save, ShieldCheck, Wand2 } from 'lucide-react';
import { enforceProposalStyle, type JobStatus } from '@uba/shared';
import { Badge, Button, Card, CardBody, CardHeader, CopyButton, Dialog, EmptyState, ErrorBox, Field, KeyValue, LinkButton, Notice, SectionTitle, Skeleton, Textarea } from '@/components/ui';
import { useToast } from '@/components/toast';
import { JobStatusBadge } from '@/components/status';
import { formatDate, formatMoney, hostOf, timeAgo } from '@/lib/format';
import { errorMessage, rpc, supabase } from '@/lib/supabase';
import { useUpworkSafety } from '@/lib/safety';
import { unwrap, useQuery } from '@/lib/hooks';
import type { JobRow, ProposalRow } from '@/lib/types';

interface Detail {
  proposal: ProposalRow | null;
  job: Pick<JobRow, 'id' | 'title' | 'url' | 'status'> | null;
  versions: Pick<ProposalRow, 'id' | 'version' | 'status' | 'created_at'>[];
}

async function load(id: string): Promise<Detail> {
  const sb = supabase();
  const proposal = unwrap(await sb.from('proposals').select('*').eq('id', id).maybeSingle()) as ProposalRow | null;
  if (!proposal) return { proposal: null, job: null, versions: [] };
  const [job, versions] = await Promise.all([
    sb.from('jobs').select('id, title, url, status').eq('id', proposal.job_id).maybeSingle(),
    sb.from('proposals').select('id, version, status, created_at').eq('job_id', proposal.job_id).order('version', { ascending: false }),
  ]);
  return { proposal, job: unwrap(job) as Detail['job'], versions: (unwrap(versions) as Detail['versions']) ?? [] };
}

function ProposalInner() {
  const id = useSearchParams().get('id') ?? '';
  const toast = useToast();
  const q = useQuery(() => load(id), [id], { realtime: ['proposals', 'jobs'], enabled: !!id });
  const [text, setText] = useState('');
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [regenOpen, setRegenOpen] = useState(false);
  const [instructions, setInstructions] = useState('');
  const [busy, setBusy] = useState<null | 'regen' | 'submit'>(null);
  const [confirmSubmit, setConfirmSubmit] = useState(false);
  const safety = useUpworkSafety();

  const p = q.data?.proposal;
  useEffect(() => {
    if (p && !dirty) setText(p.edited_body ?? p.body);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p?.id, p?.edited_body, p?.body]);

  if (!id) return <EmptyState title="No proposal selected" />;
  if (q.loading && !q.data) return <Skeleton className="h-96" />;
  if (q.error) return <ErrorBox error={q.error} />;
  if (!p) return <EmptyState title="Proposal not found" />;
  const job = q.data!.job;
  const words = text.split(/\s+/).filter(Boolean).length;
  const liveCheck = enforceProposalStyle(text);
  const readOnly = p.status === 'superseded' || p.status === 'submitted';

  async function save() {
    setSaving(true);
    try {
      const { error } = await supabase()
        .from('proposals')
        .update({ edited_body: text === p!.body ? null : text })
        .eq('id', p!.id);
      if (error) throw error;
      setDirty(false);
      toast.success('Proposal saved');
      void q.reload();
    } catch (e) {
      toast.error('Save failed', e);
    } finally {
      setSaving(false);
    }
  }

  async function markCopied() {
    if (p!.status !== 'draft') return;
    const { error } = await supabase().from('proposals').update({ status: 'copied', copied_at: new Date().toISOString() }).eq('id', p!.id);
    if (error) toast.error('Could not update status', errorMessage(error));
    else void q.reload();
  }

  async function regenerate() {
    setBusy('regen');
    try {
      await rpc('regenerate_proposal', { p_job_id: p!.job_id, p_instructions: instructions.trim() || null });
      toast.success('Regeneration queued', 'A new version will appear when the agent finishes.');
      setRegenOpen(false);
      setInstructions('');
      void q.reload();
    } catch (e) {
      toast.error('Could not regenerate', e);
    } finally {
      setBusy(null);
    }
  }

  async function markSubmitted() {
    setBusy('submit');
    try {
      await rpc('mark_job_submitted', { p_job_id: p!.job_id });
      toast.success('Marked as submitted');
      setConfirmSubmit(false);
      void q.reload();
    } catch (e) {
      toast.error('Could not mark as submitted', e);
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <a href="/proposals/" className="mb-4 inline-flex items-center gap-1 text-sm text-muted hover:text-fg">
        <ArrowLeft className="size-4" /> Proposals
      </a>
      <div className="mb-6 flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="min-w-0">
          <h1 className="text-xl font-semibold tracking-tight text-fg">{job?.title ?? 'Proposal'}</h1>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted">
            {job && <JobStatusBadge status={job.status as JobStatus} />}
            <Badge tone={p.status === 'submitted' ? 'success' : p.status === 'copied' ? 'info' : 'neutral'}>{p.status}</Badge>
            <span>
              v{p.version} · {p.model ?? 'model unknown'} · {formatDate(p.created_at, true)}
            </span>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {job?.url && (
            <LinkButton href={job.url} external variant="primary" icon={<ExternalLink className="size-4" />}>
              Open Upwork job
            </LinkButton>
          )}
          {job?.status === 'READY_FOR_REVIEW' && (
            <>
              <Button icon={<RefreshCcw className="size-4" />} onClick={() => setRegenOpen(true)}>
                Regenerate
              </Button>
              <Button icon={<CheckCircle2 className="size-4" />} onClick={() => setConfirmSubmit(true)}>
                Mark as submitted
              </Button>
            </>
          )}
        </div>
      </div>

      {p.status === 'superseded' && (
        <Notice tone="warning" className="mb-4" title="This is an older version">
          A newer version of this proposal exists. See the version list.
        </Notice>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Card>
            <CardHeader
              title="Proposal draft"
              description={`${words} words${p.edited_body ? ' · edited by you' : ''}`}
              action={
                <div className="flex gap-2">
                  {p.edited_body && !readOnly && (
                    <Button
                      size="sm"
                      variant="ghost"
                      icon={<RotateCcw className="size-3.5" />}
                      onClick={() => {
                        setText(p.body);
                        setDirty(true);
                      }}
                    >
                      Original
                    </Button>
                  )}
                  <CopyButton text={text} label="Copy" variant="primary" onCopied={() => void markCopied()} />
                </div>
              }
            />
            <CardBody>
              <Textarea
                value={text}
                readOnly={readOnly}
                onChange={(e) => {
                  setText(e.target.value);
                  setDirty(true);
                }}
                rows={18}
                className="text-[15px] leading-7"
              />
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap gap-1.5">
                  {liveCheck.warnings.map((w) => (
                    <Badge key={w} tone="warning">
                      {w}
                    </Badge>
                  ))}
                  {!readOnly && liveCheck.text !== text.replace(/\r\n/g, '\n').trim() && (
                    <Button
                      size="sm"
                      variant="ghost"
                      icon={<Wand2 className="size-3.5" />}
                      onClick={() => {
                        setText(liveCheck.text);
                        setDirty(true);
                      }}
                    >
                      Apply style fixes
                    </Button>
                  )}
                </div>
                {!readOnly && (
                  <Button variant="primary" size="sm" icon={<Save className="size-3.5" />} loading={saving} disabled={!dirty} onClick={save}>
                    Save edits
                  </Button>
                )}
              </div>
            </CardBody>
          </Card>
          <Notice tone="info" icon={<ShieldCheck className="size-4" />}>
            Copy the text, open the Upwork job and submit it yourself. The agent never submits proposals or spends Connects.
          </Notice>
        </div>

        <div className="space-y-6">
          <Card>
            <CardHeader title="Bid recommendation" />
            <CardBody>
              <dl className="divide-y divide-border">
                <KeyValue label="Suggested bid" value={p.suggested_bid_amount != null ? `${formatMoney(p.suggested_bid_amount)}${p.suggested_bid_type === 'hourly' ? '/hr' : ' fixed'}` : null} />
                <KeyValue label="Timeline" value={p.suggested_timeline} />
                <KeyValue
                  label="Demo"
                  value={
                    p.demo_url ? (
                      <a href={p.demo_url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-brand hover:underline">
                        <Globe className="size-3.5" /> {hostOf(p.demo_url)}
                      </a>
                    ) : null
                  }
                />
                <KeyValue
                  label="Job URL"
                  value={
                    job?.url ? (
                      <a href={job.url} target="_blank" rel="noopener noreferrer" className="text-brand hover:underline">
                        {hostOf(job.url)}
                      </a>
                    ) : null
                  }
                />
              </dl>
              {p.demo_url && (
                <div className="mt-3">
                  <CopyButton text={p.demo_url} label="Copy demo URL" />
                </div>
              )}
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Portfolio links used" icon={<Link2 className="size-4" />} />
            <CardBody>
              {p.portfolio_links?.length ? (
                <ul className="space-y-2">
                  {p.portfolio_links.map((l) => (
                    <li key={l.url} className="text-sm">
                      <a href={l.url} target="_blank" rel="noopener noreferrer" className="font-medium text-brand hover:underline">
                        {l.title}
                      </a>
                      <div className="text-xs text-muted">{hostOf(l.url)}</div>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-subtle italic">No portfolio items matched this job closely enough.</p>
              )}
            </CardBody>
          </Card>

          {p.style_report && (p.style_report.fixes.length > 0 || p.style_report.warnings.length > 0) && (
            <Card>
              <CardHeader title="Style check" description="Automatic fixes applied to the AI draft" />
              <CardBody className="space-y-3">
                {!!p.style_report.fixes.length && (
                  <div>
                    <SectionTitle>Fixed</SectionTitle>
                    <ul className="space-y-1 text-sm text-fg">
                      {p.style_report.fixes.map((f) => (
                        <li key={f} className="flex gap-2">
                          <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-success" /> {f}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {!!p.style_report.warnings.length && (
                  <div>
                    <SectionTitle>Warnings</SectionTitle>
                    <ul className="space-y-1 text-sm text-fg">
                      {p.style_report.warnings.map((w) => (
                        <li key={w} className="flex gap-2">
                          <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-warning" /> {w}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </CardBody>
            </Card>
          )}

          {q.data!.versions.length > 1 && (
            <Card>
              <CardHeader title="Versions" />
              <CardBody>
                <ul className="space-y-1.5 text-sm">
                  {q.data!.versions.map((v) => (
                    <li key={v.id}>
                      <a href={`/proposals/view/?id=${v.id}`} className={v.id === p.id ? 'font-semibold text-fg' : 'text-brand hover:underline'}>
                        v{v.version}
                      </a>{' '}
                      <span className="text-xs text-muted">
                        {v.status} · {timeAgo(v.created_at)}
                      </span>
                    </li>
                  ))}
                </ul>
              </CardBody>
            </Card>
          )}
        </div>
      </div>

      <Dialog
        open={regenOpen}
        onClose={() => setRegenOpen(false)}
        title="Regenerate proposal"
        description="The Proposal Writer will create a new version. Your current version is kept in the history."
        footer={
          <>
            <Button variant="ghost" onClick={() => setRegenOpen(false)}>
              Cancel
            </Button>
            <Button variant="primary" loading={busy === 'regen'} onClick={regenerate}>
              Regenerate
            </Button>
          </>
        }
      >
        <Field label="Instructions (optional)" hint="e.g. Shorter, mention my Wix experience, ask about their launch date">
          <Textarea rows={4} value={instructions} onChange={(e) => setInstructions(e.target.value)} maxLength={2000} />
        </Field>
      </Dialog>
      <Dialog
        open={confirmSubmit}
        onClose={() => setConfirmSubmit(false)}
        title="Mark as submitted?"
        description="Only after you've submitted it yourself on Upwork."
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirmSubmit(false)}>
              Cancel
            </Button>
            <Button variant="primary" loading={busy === 'submit'} onClick={markSubmitted}>
              Yes, I submitted it
            </Button>
          </>
        }
      >
        <p className="text-sm text-muted">This updates the job status to Submitted and records it in the activity log.</p>
        {safety.submissionWarning && <Notice tone="warning" className="mt-3">{safety.submissionWarning}</Notice>}
      </Dialog>
    </>
  );
}

export default function ProposalViewPage() {
  return (
    <Suspense fallback={<Skeleton className="h-96" />}>
      <ProposalInner />
    </Suspense>
  );
}
