'use client';

import { useUpworkSafety } from '@/lib/safety';
import { useState } from 'react';
import { Archive, Bookmark, CheckCircle2, ExternalLink, Hammer, RefreshCcw, RotateCcw, Send, ShieldCheck, Sparkles, ThumbsDown } from 'lucide-react';
import type { JobStatus } from '@uba/shared';
import { Button, Dialog, Field, LinkButton, Notice, Textarea } from './ui';
import { useToast } from './toast';
import { rpc } from '@/lib/supabase';
import type { DemoPlan } from '@uba/shared';

/**
 * The approval form. Nothing is built until the user presses "Approve & build demo".
 */
export function ApprovalPanel({
  jobId,
  initialRequirements,
  plan,
  onDone,
  compact,
}: {
  jobId: string;
  initialRequirements: string;
  plan: DemoPlan | null;
  onDone?: (decision: 'approved' | 'rejected' | 'saved') => void;
  compact?: boolean;
}) {
  const toast = useToast();
  const [requirements, setRequirements] = useState(initialRequirements);
  const [busy, setBusy] = useState<null | 'approve' | 'reject' | 'save'>(null);
  const [rejectOpen, setRejectOpen] = useState(false);
  const [rejectNotes, setRejectNotes] = useState('');

  async function act(kind: 'approve' | 'reject' | 'save') {
    setBusy(kind);
    try {
      if (kind === 'approve') {
        await rpc('approve_job', { p_job_id: jobId, p_demo_requirements: requirements.trim() || null, p_demo_plan: plan });
        toast.success('Demo approved', 'The build task is queued for your local agent.');
        onDone?.('approved');
      } else if (kind === 'reject') {
        await rpc('reject_job', { p_job_id: jobId, p_notes: rejectNotes.trim() || null });
        toast.info('Job rejected');
        setRejectOpen(false);
        onDone?.('rejected');
      } else {
        await rpc('save_job_for_later', { p_job_id: jobId });
        toast.info('Saved for later', 'Moved to Shortlisted. You can approve it any time.');
        onDone?.('saved');
      }
    } catch (e) {
      toast.error(kind === 'approve' ? 'Approval failed' : kind === 'reject' ? 'Reject failed' : 'Save failed', e);
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-3">
      <Field label="Demo requirements" hint="Edit before approving. The Demo Builder follows this text alongside the job description.">
        <Textarea rows={compact ? 8 : 12} value={requirements} onChange={(e) => setRequirements(e.target.value)} className="font-mono text-xs" maxLength={20000} />
      </Field>
      <Notice tone="warning" icon={<ShieldCheck className="size-4" />}>
        Nothing is built, pushed to GitHub or deployed until you click <strong>Approve &amp; build demo</strong>.
      </Notice>
      <div className="flex flex-wrap gap-2">
        <Button variant="success" icon={<Hammer className="size-4" />} loading={busy === 'approve'} disabled={!!busy} onClick={() => act('approve')}>
          Approve &amp; build demo
        </Button>
        <Button variant="secondary" icon={<Bookmark className="size-4" />} loading={busy === 'save'} disabled={!!busy} onClick={() => act('save')}>
          Save for later
        </Button>
        <Button variant="danger" icon={<ThumbsDown className="size-4" />} disabled={!!busy} onClick={() => setRejectOpen(true)}>
          Reject
        </Button>
      </div>
      <Dialog
        open={rejectOpen}
        onClose={() => setRejectOpen(false)}
        title="Reject this job?"
        description="It moves to Rejected and any queued work is cancelled. You can restore it later."
        footer={
          <>
            <Button variant="ghost" onClick={() => setRejectOpen(false)}>
              Cancel
            </Button>
            <Button variant="danger" loading={busy === 'reject'} onClick={() => act('reject')}>
              Reject job
            </Button>
          </>
        }
      >
        <Field label="Reason (optional)" hint="Saved in the job history; useful for tuning your filters.">
          <Textarea rows={3} value={rejectNotes} onChange={(e) => setRejectNotes(e.target.value)} />
        </Field>
      </Dialog>
    </div>
  );
}

type ActionKey = 'request' | 'reanalyse' | 'retry' | 'archive' | 'submitted' | 'save';

const RPC: Record<ActionKey, string> = {
  request: 'request_job_approval',
  reanalyse: 'reanalyse_job',
  retry: 'retry_job',
  archive: 'archive_job',
  submitted: 'mark_job_submitted',
  save: 'save_job_for_later',
};

const SUCCESS: Record<ActionKey, string> = {
  request: 'Moved to the approval queue',
  reanalyse: 'Analysis queued',
  retry: 'Retry queued',
  archive: 'Job archived',
  submitted: 'Marked as submitted',
  save: 'Saved for later',
};

/** Status-aware action buttons for a job (approval itself lives in ApprovalPanel). */
export function JobActions({
  jobId,
  status,
  url,
  hasAnalysis = false,
  onChanged,
  onApprove,
}: {
  jobId: string;
  status: JobStatus;
  url: string | null;
  hasAnalysis?: boolean;
  onChanged?: () => void;
  onApprove?: () => void;
}) {
  const toast = useToast();
  const [busy, setBusy] = useState<ActionKey | null>(null);
  const [confirmSubmit, setConfirmSubmit] = useState(false);
  const safety = useUpworkSafety();

  async function run(key: ActionKey) {
    setBusy(key);
    try {
      await rpc(RPC[key], { p_job_id: jobId });
      toast.success(SUCCESS[key]);
      onChanged?.();
    } catch (e) {
      toast.error('Action failed', e);
    } finally {
      setBusy(null);
      setConfirmSubmit(false);
    }
  }

  const btn = (key: ActionKey, label: string, icon: React.ReactNode, variant: 'secondary' | 'danger' | 'primary' = 'secondary') => (
    <Button key={key} size="sm" variant={variant} icon={icon} loading={busy === key} disabled={!!busy} onClick={() => (key === 'submitted' ? setConfirmSubmit(true) : run(key))}>
      {label}
    </Button>
  );

  const buttons: React.ReactNode[] = [];
  if (status === 'AWAITING_DEMO_APPROVAL' && onApprove)
    buttons.push(
      <Button key="approve" size="sm" variant="success" icon={<CheckCircle2 className="size-3.5" />} onClick={onApprove}>
        Review &amp; approve
      </Button>,
    );
  if (['SHORTLISTED', 'REJECTED', 'ARCHIVED'].includes(status)) buttons.push(btn('request', 'Move to approval', <Send className="size-3.5" />, 'primary'));
  if (status === 'AWAITING_DEMO_APPROVAL') buttons.push(btn('save', 'Save for later', <Bookmark className="size-3.5" />));
  // Analysis runs only on jobs the user picks (Upwork API & MCP Terms §5.9).
  const canAnalyse = ['DISCOVERED', 'SHORTLISTED', 'AWAITING_DEMO_APPROVAL', 'ARCHIVED', 'FAILED'].includes(status);
  if (canAnalyse) {
    if (hasAnalysis) buttons.push(btn('reanalyse', 'Analyse again', <RefreshCcw className="size-3.5" />));
    else buttons.unshift(btn('reanalyse', 'Analyse this job', <Sparkles className="size-3.5" />, 'primary'));
  }
  if (status === 'FAILED') buttons.push(btn('retry', 'Retry', <RotateCcw className="size-3.5" />, 'primary'));
  if (status === 'READY_FOR_REVIEW') buttons.push(btn('submitted', 'Mark as submitted', <CheckCircle2 className="size-3.5" />, 'primary'));
  if (['SHORTLISTED', 'AWAITING_DEMO_APPROVAL', 'REJECTED', 'READY_FOR_REVIEW', 'SUBMITTED', 'FAILED'].includes(status))
    buttons.push(btn('archive', 'Archive', <Archive className="size-3.5" />, 'danger'));

  return (
    <div className="flex flex-col gap-1.5 lg:items-end">
    <div className="flex flex-wrap gap-2">
      {buttons}
      {url && (
        <LinkButton href={url} external size="sm" icon={<ExternalLink className="size-3.5" />}>
          Open on Upwork
        </LinkButton>
      )}
    </div>
      {canAnalyse && <p className="text-xs text-subtle">Analysis runs only on jobs you choose (Upwork API terms).</p>}
      <Dialog
        open={confirmSubmit}
        onClose={() => setConfirmSubmit(false)}
        title="Mark as submitted?"
        description="Only do this after you've submitted the proposal yourself on Upwork. The agent never submits proposals or spends Connects."
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirmSubmit(false)}>
              Cancel
            </Button>
            <Button variant="primary" loading={busy === 'submitted'} onClick={() => run('submitted')}>
              Yes, I submitted it
            </Button>
          </>
        }
      >
        <p className="text-sm text-muted">This records the submission in your pipeline and activity log.</p>
        {safety.submissionWarning && <Notice tone="warning" className="mt-2">{safety.submissionWarning}</Notice>}
      </Dialog>
    </div>
  );
}
