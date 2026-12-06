'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import {
  Activity,
  Bot,
  BriefcaseBusiness,
  CheckSquare,
  FileText,
  LayoutDashboard,
  Loader2,
  LogOut,
  Menu,
  MonitorPlay,
  Settings,
  X,
} from 'lucide-react';
import { cn, timeAgo } from '@/lib/format';
import { isConfigured, supabase } from '@/lib/supabase';
import { unwrap, useAgentStatus, useQuery, useSession } from '@/lib/hooks';
import type { DashboardStats } from '@/lib/types';
import { SetupRequired } from './setup-required';
import { ToastProvider } from './toast';

const NAV = [
  { href: '/', label: 'Overview', icon: LayoutDashboard, countKey: null },
  { href: '/jobs/', label: 'Jobs', icon: BriefcaseBusiness, countKey: null },
  { href: '/approvals/', label: 'Approvals', icon: CheckSquare, countKey: 'awaiting_approval' },
  { href: '/demos/', label: 'Demo projects', icon: MonitorPlay, countKey: 'building' },
  { href: '/proposals/', label: 'Proposals', icon: FileText, countKey: 'proposals_ready' },
  { href: '/activity/', label: 'Activity & logs', icon: Activity, countKey: null },
  { href: '/settings/', label: 'Settings', icon: Settings, countKey: null },
] as const;

function norm(p: string): string {
  return p.endsWith('/') ? p : `${p}/`;
}

export function isActive(pathname: string, href: string): boolean {
  const p = norm(pathname);
  if (href === '/') return p === '/';
  return p.startsWith(href);
}

export function Providers({ children }: { children: ReactNode }) {
  return <ToastProvider>{isConfigured ? <AuthGate>{children}</AuthGate> : <SetupRequired />}</ToastProvider>;
}

function AuthGate({ children }: { children: ReactNode }) {
  const { session, loading } = useSession();
  const pathname = usePathname() ?? '/';
  const router = useRouter();
  const onLogin = norm(pathname) === '/login/';
  const onPrivacy = norm(pathname) === '/privacy/'; // public (Upwork API & MCP Terms §9.4)

  useEffect(() => {
    if (loading) return;
    if (!session && !onLogin && !onPrivacy) router.replace('/login/');
    if (session && onLogin) router.replace('/');
  }, [session, loading, onLogin, router]);

  if (loading || (!session && !onLogin && !onPrivacy) || (session && onLogin)) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <Loader2 className="size-5 animate-spin text-muted" />
      </div>
    );
  }
  if (onLogin || (onPrivacy && !session)) return <>{children}</>;
  return <Shell email={session?.user.email ?? ''}>{children}</Shell>;
}

function AgentPill() {
  const { heartbeat, online } = useAgentStatus();
  const label = !heartbeat ? 'Agent never connected' : online ? (heartbeat.status === 'busy' ? 'Agent busy' : 'Agent online') : 'Agent offline';
  return (
    <a
      href="/settings/?tab=integrations"
      title={heartbeat ? `${heartbeat.hostname || heartbeat.agent_id} · last seen ${timeAgo(heartbeat.last_seen_at)}` : 'Start the local agent on your MacBook'}
      className={cn(
        'inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-medium',
        online ? 'border-transparent bg-success-soft text-success' : 'border-border bg-surface-2 text-muted',
      )}
    >
      <span className={cn('size-2 rounded-full', online ? 'animate-pulse bg-success' : 'bg-subtle')} />
      <span className="hidden sm:inline">{label}</span>
      <Bot className="size-3.5 sm:hidden" />
    </a>
  );
}

function Shell({ children, email }: { children: ReactNode; email: string }) {
  const pathname = usePathname() ?? '/';
  const [open, setOpen] = useState(false);
  const stats = useQuery<DashboardStats>(async () => unwrap(await supabase().rpc('dashboard_stats')) as DashboardStats, [], {
    realtime: ['jobs', 'agent_tasks'],
  });

  useEffect(() => setOpen(false), [pathname]);

  // Upwork data retention: redact job content older than 30 days (once per session).
  useEffect(() => {
    try {
      if (sessionStorage.getItem('uba-purged')) return;
      sessionStorage.setItem('uba-purged', '1');
    } catch {
      /* storage unavailable: purge anyway */
    }
    void supabase().rpc('purge_my_expired_data');
  }, []);

  const nav = (
    <nav className="flex flex-col gap-0.5 px-3">
      {NAV.map((item) => {
        const active = isActive(pathname, item.href);
        const count = item.countKey ? stats.data?.[item.countKey] : undefined;
        return (
          <a
            key={item.href}
            href={item.href}
            className={cn(
              'group flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition',
              active ? 'bg-brand-soft text-brand' : 'text-muted hover:bg-surface-2 hover:text-fg',
            )}
          >
            <item.icon className="size-4 shrink-0" />
            <span className="flex-1">{item.label}</span>
            {!!count && (
              <span className={cn('rounded-full px-1.5 text-[11px] font-semibold tabular-nums', active ? 'bg-brand text-brand-fg' : 'bg-surface-3 text-fg')}>{count}</span>
            )}
          </a>
        );
      })}
    </nav>
  );

  const brand = (
    <div className="flex items-center gap-2.5 px-6 py-5">
      <div className="flex size-8 items-center justify-center rounded-lg bg-brand text-brand-fg shadow-card">
        <Bot className="size-4.5" />
      </div>
      <div className="leading-tight">
        <div className="text-sm font-semibold text-fg">Bidding Agent</div>
        <div className="text-[11px] text-muted">Upwork operations</div>
      </div>
    </div>
  );

  const footer = (
    <div className="mt-auto border-t border-border px-3 py-3">
      <div className="mb-2 truncate px-3 text-xs text-muted" title={email}>
        {email}
      </div>
      <button
        onClick={() => void supabase().auth.signOut()}
        className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm text-muted transition hover:bg-surface-2 hover:text-fg"
      >
        <LogOut className="size-4" /> Sign out
      </button>
      <a href="/privacy/" className="mt-1 block px-3 py-1 text-xs text-subtle hover:text-fg">
        Privacy notice
      </a>
    </div>
  );

  return (
    <div className="min-h-screen lg:pl-64">
      {/* Desktop sidebar */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 flex-col border-r border-border bg-surface lg:flex">
        {brand}
        {nav}
        {footer}
      </aside>

      {/* Mobile drawer */}
      {open && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 bg-black/40" onClick={() => setOpen(false)} />
          <aside className="toast-in absolute inset-y-0 left-0 flex w-72 flex-col border-r border-border bg-surface shadow-pop">
            <div className="flex items-center justify-between pr-3">
              {brand}
              <button onClick={() => setOpen(false)} className="rounded-md p-1.5 text-muted hover:bg-surface-2" aria-label="Close menu">
                <X className="size-4" />
              </button>
            </div>
            {nav}
            {footer}
          </aside>
        </div>
      )}

      <header className="sticky top-0 z-20 flex h-14 items-center gap-3 border-b border-border bg-surface/85 px-4 backdrop-blur sm:px-6">
        <button onClick={() => setOpen(true)} className="rounded-md p-1.5 text-muted hover:bg-surface-2 lg:hidden" aria-label="Open menu">
          <Menu className="size-5" />
        </button>
        <div className="flex-1" />
        {stats.data && stats.data.queued_tasks > 0 && (
          <a href="/activity/?tab=queue" className="rounded-full border border-border bg-surface-2 px-3 py-1 text-xs font-medium text-muted hover:text-fg">
            {stats.data.queued_tasks} queued task{stats.data.queued_tasks === 1 ? '' : 's'}
          </a>
        )}
        <AgentPill />
      </header>

      <main className="mx-auto w-full max-w-7xl px-4 py-6 sm:px-6 lg:py-8">{children}</main>
    </div>
  );
}
