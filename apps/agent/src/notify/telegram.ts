/**
 * Telegram notifications via the Bot API (free). The bot token lives only on this
 * Mac (Keychain or apps/agent/.env); the chat id and event toggles come from the
 * dashboard settings. Every notification is also recorded in the notifications table.
 */
import type { NotificationEvent, Preferences } from '@uba/shared';
import type { AgentApi } from '../core/api';
import { errorMessage, logger } from '../core/log';

const log = logger('telegram');

export interface NotifyInput {
  event: NotificationEvent;
  title: string;
  body?: string;
  jobId?: string | null;
  links?: { label: string; url: string | null | undefined }[];
}

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export class Notifier {
  private api: AgentApi;
  private botToken: string | null;
  private prefs: Preferences;

  constructor(api: AgentApi, botToken: string | null, prefs: Preferences) {
    this.api = api;
    this.botToken = botToken;
    this.prefs = prefs;
  }

  updatePrefs(prefs: Preferences) {
    this.prefs = prefs;
  }

  get configured(): boolean {
    return !!(this.botToken && this.prefs.telegram_chat_id);
  }

  async notify(n: NotifyInput): Promise<void> {
    const primaryUrl = n.links?.find((l) => l.url)?.url ?? null;
    const enabled = this.prefs.telegram_enabled && this.prefs.notify_events.includes(n.event);
    let status: 'sent' | 'failed' | 'skipped' = 'skipped';
    let error: string | null = null;

    if (enabled && this.configured) {
      try {
        await this.send(this.format(n));
        status = 'sent';
      } catch (err) {
        status = 'failed';
        error = errorMessage(err);
        log.warn(`Telegram send failed: ${error}`);
      }
    } else if (enabled) {
      error = 'Telegram not configured (bot token or chat id missing)';
    }

    await this.api
      .notification({ job_id: n.jobId ?? null, channel: 'telegram', event: n.event, title: n.title.slice(0, 300), body: (n.body ?? '').slice(0, 4000), url: primaryUrl, status, error })
      .catch((err) => log.warn(`Could not record notification: ${errorMessage(err)}`));
  }

  format(n: NotifyInput): string {
    const lines = [`<b>${esc(n.title)}</b>`];
    if (n.body) lines.push(esc(n.body));
    const links = (n.links ?? []).filter((l) => l.url && /^https:\/\//.test(l.url));
    if (links.length) lines.push(links.map((l) => `<a href="${esc(l.url!)}">${esc(l.label)}</a>`).join('  ·  '));
    return lines.join('\n\n').slice(0, 4000);
  }

  async send(html: string, chatId = this.prefs.telegram_chat_id): Promise<void> {
    if (!this.botToken || !chatId) throw new Error('Telegram bot token or chat id missing');
    const res = await fetch(`https://api.telegram.org/bot${this.botToken}/sendMessage`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text: html, parse_mode: 'HTML', disable_web_page_preview: true }),
      signal: AbortSignal.timeout(15_000),
    });
    const json = (await res.json().catch(() => ({}))) as { ok?: boolean; description?: string };
    if (!res.ok || !json.ok) throw new Error(`Telegram API: ${json.description ?? res.status}`);
  }

  /** Used by the integration check: validates the bot token without sending anything. */
  async checkBot(): Promise<{ ok: boolean; detail: string }> {
    if (!this.botToken) return { ok: false, detail: 'TELEGRAM_BOT_TOKEN not set' };
    try {
      const res = await fetch(`https://api.telegram.org/bot${this.botToken}/getMe`, { signal: AbortSignal.timeout(10_000) });
      const json = (await res.json()) as { ok?: boolean; result?: { username?: string }; description?: string };
      if (!json.ok) return { ok: false, detail: json.description ?? 'Invalid bot token' };
      return { ok: true, detail: `Bot @${json.result?.username}${this.prefs.telegram_chat_id ? '' : ' (set your chat id in Settings)'}` };
    } catch (err) {
      return { ok: false, detail: errorMessage(err) };
    }
  }
}
