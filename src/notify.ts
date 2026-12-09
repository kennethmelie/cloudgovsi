import { EmailMessage } from 'cloudflare:email';
import { Db } from './db';
import { Env } from './types';

export interface Settings {
  alert_email?: string | null;
  digest_enabled?: boolean;
  reminder_days?: number[];
  stale_days?: number;
  slack_webhook?: string | null;
  teams_webhook?: string | null;
  webhook_url?: string | null;
}

export async function settingsOf(db: Db, ws: string): Promise<Settings> {
  const [s] = await db.select('workspace_settings', `select=*&workspace_id=eq.${ws}`);
  return s || {};
}

const hooksOk = (u?: string | null) => !!u && /^https:\/\//.test(u);

/**
 * Sends an alert to the team's own channels: the alert email (Cloudflare
 * Email Routing send binding, to a verified address), Slack, Teams and the
 * generic webhook. These go only to destinations the owner set in Settings.
 */
export async function notify(env: Env, s: Settings, event: string, subject: string, lines: string[], payload: object = {}) {
  const text = [subject, '', ...lines].join('\n');
  const jobs: Promise<unknown>[] = [];
  if (s.alert_email && env.MAILER && env.ALERT_FROM) {
    const raw = [
      `From: CloudGovSI <${env.ALERT_FROM}>`,
      `To: ${s.alert_email}`,
      `Subject: ${subject.replace(/[\r\n]+/g, ' ').slice(0, 200)}`,
      `Message-ID: <${crypto.randomUUID()}@${env.ALERT_FROM.split('@')[1]}>`,
      `Date: ${new Date().toUTCString()}`,
      'MIME-Version: 1.0',
      'Content-Type: text/plain; charset=utf-8',
      '',
      text,
    ].join('\r\n');
    jobs.push(env.MAILER.send(new EmailMessage(env.ALERT_FROM, s.alert_email, raw)));
  }
  if (hooksOk(s.slack_webhook)) jobs.push(fetch(s.slack_webhook!, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text }) }));
  if (hooksOk(s.teams_webhook)) jobs.push(fetch(s.teams_webhook!, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: text.replace(/\n/g, '<br>') }) }));
  if (hooksOk(s.webhook_url)) jobs.push(fetch(s.webhook_url!, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ event, subject, lines, ...payload, at: new Date().toISOString() }) }));
  const results = await Promise.allSettled(jobs);
  results.filter(r => r.status === 'rejected').forEach(r => console.error('notify', (r as PromiseRejectedResult).reason));
}
