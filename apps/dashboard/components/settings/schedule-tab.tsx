'use client';

import { useState } from 'react';
import { CalendarClock, Plus, Trash2 } from 'lucide-react';
import { DEFAULT_TIMEZONE, isValidTimeZone, nextOccurrence, TIME_OF_DAY_RE } from '@uba/shared';
import { Button, Card, EmptyState, ErrorBox, Input, Notice, Switch } from '../ui';
import { useToast } from '../toast';
import { formatDate, timeAgo } from '@/lib/format';
import { supabase } from '@/lib/supabase';
import { unwrap, useQuery } from '@/lib/hooks';
import type { ScheduleRow } from '@/lib/types';

export function ScheduleTab({ userId }: { userId: string }) {
  const toast = useToast();
  const q = useQuery<ScheduleRow[]>(async () => unwrap(await supabase().from('search_schedules').select('*').order('time_of_day')) as ScheduleRow[], []);
  const [time, setTime] = useState('');
  const [tz, setTz] = useState(DEFAULT_TIMEZONE);
  const [adding, setAdding] = useState(false);

  async function add() {
    if (!TIME_OF_DAY_RE.test(time)) return toast.error('Use 24-hour HH:MM, e.g. 09:00');
    if (!isValidTimeZone(tz)) return toast.error('Unknown timezone', 'Use an IANA name like Asia/Karachi');
    setAdding(true);
    const { error } = await supabase().from('search_schedules').insert({ user_id: userId, time_of_day: time, timezone: tz, enabled: true });
    setAdding(false);
    if (error) return toast.error('Could not add schedule', error.message.includes('duplicate') ? 'That time already exists' : error);
    setTime('');
    toast.success('Reminder added');
    void q.reload();
  }

  async function patch(id: string, values: Partial<ScheduleRow>) {
    const { error } = await supabase().from('search_schedules').update(values).eq('id', id);
    if (error) toast.error('Update failed', error);
    void q.reload();
  }

  async function remove(id: string) {
    const { error } = await supabase().from('search_schedules').delete().eq('id', id);
    if (error) toast.error('Delete failed', error);
    else toast.info('Schedule removed');
    void q.reload();
  }

  return (
    <div className="space-y-5">
      <Notice tone="info" icon={<CalendarClock className="size-4" />}>
        At these times you get a <strong>reminder</strong> (Telegram and dashboard) to search for jobs. Searches never run automatically: Upwork&apos;s API &amp; MCP Terms only allow searches you start yourself, so click <strong>Run search now</strong> on the Overview page. The local agent registers these times with macOS <code>launchd</code> in your Mac&apos;s local time; a reminder missed while the Mac was asleep is sent when it wakes (within 3 hours).
      </Notice>
      <ErrorBox error={q.error} />
      <Card>
        {!q.data?.length && !q.loading ? (
          <EmptyState icon={<CalendarClock className="size-5" />} title="No search reminders" description="Add a time below to get a reminder. Searches run only when you click Run search now on the Overview page." />
        ) : (
          <ul className="divide-y divide-border">
            {(q.data ?? []).map((s) => {
              let next = '';
              try {
                next = s.enabled ? formatDate(nextOccurrence(s.time_of_day, s.timezone).toISOString(), true) : 'Disabled';
              } catch {
                next = 'Invalid timezone';
              }
              return (
                <li key={s.id} className="flex flex-wrap items-center gap-4 px-5 py-3">
                  <Input
                    type="time"
                    defaultValue={s.time_of_day}
                    onBlur={(e) => e.target.value !== s.time_of_day && TIME_OF_DAY_RE.test(e.target.value) && patch(s.id, { time_of_day: e.target.value })}
                    className="w-32"
                    aria-label="Time of day"
                  />
                  <div className="min-w-0 flex-1 text-sm">
                    <div className="text-fg">{s.timezone}</div>
                    <div className="text-xs text-muted">
                      Next: {next}
                      {s.last_run_at && ` · last reminder ${timeAgo(s.last_run_at)}`}
                    </div>
                  </div>
                  <Switch checked={s.enabled} onChange={(v) => patch(s.id, { enabled: v })} label={s.enabled ? 'On' : 'Off'} />
                  <Button size="sm" variant="ghost" icon={<Trash2 className="size-3.5" />} onClick={() => remove(s.id)} aria-label="Delete schedule" />
                </li>
              );
            })}
          </ul>
        )}
      </Card>
      <Card className="p-4">
        <div className="flex flex-wrap items-end gap-3">
          <label className="block">
            <span className="mb-1.5 block text-xs font-medium text-fg">Time (24h)</span>
            <Input type="time" value={time} onChange={(e) => setTime(e.target.value)} className="w-32" />
          </label>
          <label className="block flex-1">
            <span className="mb-1.5 block text-xs font-medium text-fg">Timezone</span>
            <Input value={tz} onChange={(e) => setTz(e.target.value)} />
          </label>
          <Button variant="primary" icon={<Plus className="size-4" />} loading={adding} onClick={add}>
            Add time
          </Button>
        </div>
      </Card>
    </div>
  );
}
