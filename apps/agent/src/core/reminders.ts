/**
 * Search reminders. Upwork's API & MCP Terms permit searches only as user-directed
 * tasks, so scheduled times send a reminder (Telegram + dashboard) with a link to
 * "Run search now" instead of searching automatically.
 */
import type { AgentApi, ScheduleRow } from './api';
import { errorMessage, logger } from './log';
import type { Notifier } from '../notify/telegram';

const log = logger('reminders');

export async function sendSearchReminder(api: AgentApi, notifier: Notifier, schedule: ScheduleRow, dashboardUrl: string | null): Promise<void> {
  const link = dashboardUrl ? `${dashboardUrl.replace(/\/+$/, '')}/` : null;
  const title = `Search reminder (${schedule.time_of_day} ${schedule.timezone})`;
  const body = 'Time to look for new Upwork jobs. Open the dashboard and click "Run search now". Searches only run when you start them, as Upwork\'s API terms require.';
  await notifier.notify({ event: 'search_reminder', title, body, links: [{ label: 'Open dashboard', url: link }] });
  await api
    .notification({ channel: 'dashboard', event: 'search_reminder', title, body, url: link, status: 'sent' })
    .catch((err) => log.warn(`Could not record dashboard reminder: ${errorMessage(err)}`));
  await api.scheduleRan(schedule.id);
  log.info(`Search reminder sent for ${schedule.time_of_day} ${schedule.timezone}`);
}
