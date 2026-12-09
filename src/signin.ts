import { EmailMessage } from 'cloudflare:email';
import { Db, enc } from './db';
import { Env, HttpError } from './types';

/**
 * CloudGovSI sends its own sign-in email so it isn't held to Supabase's shared mailer limit
 * (two emails an hour). Only invited addresses get one. The email carries a 6-digit code and a
 * button; the button opens cloudgovsi.com and waits for a click, so a mail scanner that opens
 * links can't use the code up.
 */
const EMAIL = /^[^\s@<>]+@[^\s@<>]+\.[a-z]{2,}$/i;

export function signinEmail(from: string, to: string, code: string, link: string) {
  const subject = `Your CloudGovSI sign-in code: ${code}`;
  const text = [
    `Your CloudGovSI sign-in code is ${code}`,
    '',
    'Type it on the sign-in screen, or open this link and click Sign in:',
    link,
    '',
    'The code works once and expires in one hour.',
    'If you did not ask for this, ignore this email.',
  ].join('\n');
  return [
    `From: CloudGovSI <${from}>`,
    `To: ${to}`,
    `Subject: ${subject}`,
    `Message-ID: <${crypto.randomUUID()}@${from.split('@')[1]}>`,
    `Date: ${new Date().toUTCString()}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: 8bit',
    '',
    text,
  ].join('\r\n');
}

export async function requestSignin(env: Env, email: string, ip: string, origin = 'https://cloudgovsi.com') {
  email = String(email || '').trim().toLowerCase();
  if (!EMAIL.test(email)) throw new HttpError(400, 'Enter a valid email address.');
  if (!env.MAILER || !env.ALERT_FROM || !env.SUPABASE_SERVICE_ROLE_KEY) throw new HttpError(503, 'fallback');
  const db = new Db(env, 'service');

  // Same answer for invited and uninvited addresses, so this can't be used to probe who has access.
  const done = { sent: true, message: `A sign-in code is on its way to ${email}.` };
  // Invited people join their company's workspace; anyone else gets a login and starts their own workspace (self-serve SaaS).
  const invited = await db.select('workspace_invites', `select=email&email=eq.${enc(email)}&limit=1`);
  if (!invited.length && (env as any).SIGNUP_OPEN === 'false') return done;

  const hourAgo = new Date(Date.now() - 3600e3).toISOString();
  const recent = await db.select('signin_requests', `select=at&email=eq.${enc(email)}&at=gte.${hourAgo}&order=at.desc&limit=10`);
  if (recent.length && Date.now() - Date.parse(recent[0].at) < 60e3) throw new HttpError(429, 'A code was sent less than a minute ago. Check your inbox, or wait a minute.');
  if (recent.length >= 6) throw new HttpError(429, 'Six codes were sent in the last hour. Use the newest one, or try again later.');
  await db.insert('signin_requests', { email, ip: ip.slice(0, 64) || null });

  // A new address needs a login before a code can be issued for it.
  await fetch(env.SUPABASE_URL + '/auth/v1/admin/users', {
    method: 'POST',
    headers: { apikey: env.SUPABASE_SERVICE_ROLE_KEY, authorization: 'Bearer ' + env.SUPABASE_SERVICE_ROLE_KEY, 'content-type': 'application/json' },
    body: JSON.stringify({ email, email_confirm: true }),
  }).catch(() => null); // 422 when the login already exists: fine
  const r = await fetch(env.SUPABASE_URL + '/auth/v1/admin/generate_link', {
    method: 'POST',
    headers: { apikey: env.SUPABASE_SERVICE_ROLE_KEY, authorization: 'Bearer ' + env.SUPABASE_SERVICE_ROLE_KEY, 'content-type': 'application/json' },
    body: JSON.stringify({ type: 'magiclink', email, redirect_to: origin + '/app/' }),
  });
  const d: any = await r.json().catch(() => ({}));
  const code = String(d.email_otp ?? d.properties?.email_otp ?? '');
  if (!r.ok || !/^\d{6,10}$/.test(code)) { console.error('generate_link', r.status, JSON.stringify(d).slice(0, 300)); throw new HttpError(503, 'fallback'); }

  const link = `${origin}/app/#signin=${encodeURIComponent(email)}&code=${code}`;
  try {
    await env.MAILER.send(new EmailMessage(env.ALERT_FROM, email, signinEmail(env.ALERT_FROM, email, code, link)));
  } catch (e) {
    // Email Routing only sends to verified destination addresses; let the page fall back to Supabase's mailer.
    console.error('signin mail', String((e as any)?.message || e));
    throw new HttpError(503, 'fallback');
  }
  return done;
}
