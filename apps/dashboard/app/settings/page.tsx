'use client';

import { Suspense, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Card, CardBody, PageHeader, Skeleton, Tabs } from '@/components/ui';
import { PrefsProvider } from '@/components/settings/prefs-context';
import { PreferencesTab } from '@/components/settings/preferences-tab';
import { ScheduleTab } from '@/components/settings/schedule-tab';
import { ModelsTab, NotificationsTab, UsageTab } from '@/components/settings/prefs-tabs';
import { IntegrationsTab } from '@/components/settings/integrations-tab';
import { PortfolioTab } from '@/components/settings/portfolio-tab';
import { TokensTab } from '@/components/settings/tokens-tab';
import { useAgentStatus, useQuery, useSession } from '@/lib/hooks';
import { rpc } from '@/lib/supabase';
import type { DashboardStats } from '@/lib/types';

const TABS = [
  { id: 'preferences', label: 'Job preferences' },
  { id: 'schedule', label: 'Search reminders' },
  { id: 'models', label: 'AI models' },
  { id: 'integrations', label: 'Integrations' },
  { id: 'notifications', label: 'Notifications' },
  { id: 'portfolio', label: 'Portfolio' },
  { id: 'tokens', label: 'Agent tokens' },
  { id: 'usage', label: 'Usage limits' },
] as const;
type TabId = (typeof TABS)[number]['id'];

function SettingsInner() {
  const params = useSearchParams();
  const router = useRouter();
  const requested = params.get('tab') as TabId | null;
  const [tab, setTabState] = useState<TabId>(TABS.some((t) => t.id === requested) ? (requested as TabId) : 'preferences');
  const { user } = useSession();
  const agent = useAgentStatus();
  const stats = useQuery<DashboardStats>(() => rpc<DashboardStats>('dashboard_stats'), [], { enabled: tab === 'usage' });

  const setTab = (id: TabId) => {
    setTabState(id);
    router.replace(`/settings/?tab=${id}`, { scroll: false });
  };

  if (!user) return <Skeleton className="h-64" />;

  return (
    <>
      <PageHeader title="Settings" description="Everything the agent uses is editable here. No code changes needed." />
      <PrefsProvider userId={user.id}>
        <Card>
          <div className="px-5 pt-2">
            <Tabs tabs={[...TABS]} value={tab} onChange={setTab} />
          </div>
          <CardBody className="py-6">
            {tab === 'preferences' && <PreferencesTab />}
            {tab === 'schedule' && <ScheduleTab userId={user.id} />}
            {tab === 'models' && <ModelsTab heartbeat={agent.heartbeat} />}
            {tab === 'integrations' && <IntegrationsTab heartbeat={agent.heartbeat} online={agent.online} />}
            {tab === 'notifications' && <NotificationsTab heartbeat={agent.heartbeat} />}
            {tab === 'portfolio' && <PortfolioTab />}
            {tab === 'tokens' && <TokensTab />}
            {tab === 'usage' && <UsageTab deploymentsThisMonth={stats.data?.deployments_this_month} />}
          </CardBody>
        </Card>
      </PrefsProvider>
    </>
  );
}

export default function SettingsPage() {
  return (
    <Suspense fallback={<Skeleton className="h-64" />}>
      <SettingsInner />
    </Suspense>
  );
}
