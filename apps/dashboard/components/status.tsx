'use client';

import { JOB_STATUS_LABELS, type DemoStatus, type DeploymentStatus, type JobStatus, type QaStatus, type TaskStatus } from '@uba/shared';
import { Badge, type Tone } from './ui';
import type { LogLevel } from '@/lib/types';
import { titleCase } from '@/lib/format';

export const JOB_STATUS_TONE: Record<JobStatus, Tone> = {
  DISCOVERED: 'neutral',
  ANALYSING: 'info',
  SHORTLISTED: 'brand',
  AWAITING_DEMO_APPROVAL: 'warning',
  REJECTED: 'neutral',
  DEMO_QUEUED: 'info',
  BUILDING: 'info',
  TESTING: 'info',
  FIXING: 'warning',
  DEPLOYING: 'info',
  WRITING_PROPOSAL: 'info',
  READY_FOR_REVIEW: 'success',
  SUBMITTED: 'success',
  FAILED: 'danger',
  ARCHIVED: 'neutral',
};

const ACTIVE = new Set<JobStatus>(['ANALYSING', 'DEMO_QUEUED', 'BUILDING', 'TESTING', 'FIXING', 'DEPLOYING', 'WRITING_PROPOSAL']);

export function JobStatusBadge({ status }: { status: JobStatus }) {
  return (
    <Badge tone={JOB_STATUS_TONE[status] ?? 'neutral'} dot className={ACTIVE.has(status) ? '[&>span:first-child]:animate-pulse' : undefined}>
      {JOB_STATUS_LABELS[status] ?? status}
    </Badge>
  );
}

const DEMO_TONE: Record<DemoStatus, Tone> = {
  queued: 'neutral',
  planning: 'info',
  coding: 'info',
  building: 'info',
  deploying: 'info',
  testing: 'info',
  fixing: 'warning',
  ready: 'success',
  failed: 'danger',
};

export function DemoStatusBadge({ status }: { status: DemoStatus }) {
  return (
    <Badge tone={DEMO_TONE[status] ?? 'neutral'} dot>
      {titleCase(status)}
    </Badge>
  );
}

const QA_TONE: Record<QaStatus, Tone> = { pending: 'neutral', passed: 'success', failed: 'danger', partial: 'warning', error: 'danger' };

export function QaBadge({ status }: { status: QaStatus }) {
  return <Badge tone={QA_TONE[status] ?? 'neutral'}>QA: {titleCase(status)}</Badge>;
}

const DEPLOY_TONE: Record<DeploymentStatus, Tone> = { pending: 'neutral', deploying: 'info', verifying: 'info', live: 'success', failed: 'danger', limit_reached: 'warning' };

export function DeploymentBadge({ status }: { status: DeploymentStatus }) {
  return (
    <Badge tone={DEPLOY_TONE[status] ?? 'neutral'} dot>
      {status === 'limit_reached' ? 'Free-tier limit reached' : titleCase(status)}
    </Badge>
  );
}

const TASK_TONE: Record<TaskStatus, Tone> = { queued: 'neutral', running: 'info', succeeded: 'success', failed: 'danger', cancelled: 'neutral' };

export function TaskStatusBadge({ status }: { status: TaskStatus }) {
  return <Badge tone={TASK_TONE[status] ?? 'neutral'}>{titleCase(status)}</Badge>;
}

const LEVEL_TONE: Record<LogLevel, Tone> = { debug: 'neutral', info: 'info', success: 'success', warn: 'warning', error: 'danger' };

export function LevelBadge({ level }: { level: LogLevel }) {
  return <Badge tone={LEVEL_TONE[level] ?? 'neutral'}>{level}</Badge>;
}

export function levelDotClass(level: LogLevel): string {
  return { debug: 'bg-subtle', info: 'bg-info', success: 'bg-success', warn: 'bg-warning', error: 'bg-danger' }[level] ?? 'bg-subtle';
}

export function IntegrationBadge({ status }: { status: 'connected' | 'not_configured' | 'error' | 'unknown' | undefined }) {
  const map: Record<string, [Tone, string]> = {
    connected: ['success', 'Connected'],
    not_configured: ['warning', 'Not configured'],
    error: ['danger', 'Error'],
    unknown: ['neutral', 'Unknown'],
  };
  const [tone, label] = map[status ?? 'unknown'] ?? ['neutral', 'Unknown'];
  return (
    <Badge tone={tone} dot>
      {label}
    </Badge>
  );
}
