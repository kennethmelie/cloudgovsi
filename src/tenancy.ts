import { addStandardWatch } from './watch';
/**
 * Multi-company SaaS. Every company gets its own workspace; row-level security keeps each one's rows
 * to its own members, and the platform operator sees counts, never content. Each customer brings its
 * own SAM.gov API key (SAM.gov's terms forbid sharing a key), stored encrypted and readable only by the
 * server. AI use is metered per workspace against its plan.
 */
import { Db, enc } from './db';
import { Env, HttpError } from './types';

/**
 * The subscription schedule. Monthly price in USD; annual billing is ten months' price (two months free).
 * APEX Accelerator clients get 25% off any annual plan; adviser seats (APEX counselor, mentor, CPA) are free and do not count.
 */
export const PLANS: Record<string, { name: string; claudeCalls: number; seats: number; price: string; monthly: number | null; annual: number | null; campaignMax: number; sources: string; features: string[] }> = {
  trial: { name: 'Trial (14 days)', claudeCalls: 150, seats: 3, price: 'Free', monthly: 0, annual: 0, campaignMax: 2, sources: 'Everything in Pro', features: ['Everything in Pro for 14 days', 'No card needed'] },
  scout: { name: 'Scout', claudeCalls: 300, seats: 1, price: '$29/month or $290/year', monthly: 29, annual: 290, campaignMax: 1, sources: 'SAM.gov, NJSTART and state portals, forecasts, local bid pages, news', features: ['Opportunity search and daily brief', 'Bid scoring (win chance and fit)', 'First Win shortlist', 'Document vault', 'APEX Accelerator workspace', '1 governed submission a day'] },
  starter: { name: 'Starter', claudeCalls: 1500, seats: 3, price: '$79/month or $790/year', monthly: 79, annual: 790, campaignMax: 3, sources: 'Everything in Scout plus bid emails (BidNet, Public Purchase, IonWave)', features: ['Everything in Scout', 'Requirements extraction and compliance matrix', 'Proposal drafts and package bundles', 'Teaming and subcontracting finder', 'Up to 3 governed submissions a day'] },
  pro: { name: 'Pro', claudeCalls: 6000, seats: 10, price: '$199/month or $1,990/year', monthly: 199, annual: 1990, campaignMax: 13, sources: 'Everything in Starter', features: ['Everything in Starter', 'Auto campaign, up to 13 governed submissions a day', 'Capture plans, go/no-go and risk review', 'GSA labor-rate benchmarks and contacts', 'API keys and MCP for your own AI tools'] },
  enterprise: { name: 'Agency', claudeCalls: 20000, seats: 25, price: 'From $499/month', monthly: 499, annual: 4990, campaignMax: 13, sources: 'Everything in Pro', features: ['Everything in Pro', 'For consultants and capture firms running several clients', 'Priority onboarding', 'Invoice billing'] },
  internal: { name: 'Operator', claudeCalls: 1e9, seats: 100, price: '—', monthly: null, annual: null, campaignMax: 13, sources: 'All', features: [] },
};
export const ADVISER_SEATS = 3;
export const APEX_DISCOUNT = 0.25;
export const planOf = (plan?: string) => PLANS[plan || ''] || PLANS.trial;

const svc = (env: Env) => new Db(env, 'service');
const month = () => new Date().toISOString().slice(0, 7);
const today = () => new Date().toISOString().slice(0, 10);

/* ---------- secrets: AES-GCM, key derived from the service role key (server-only) ---------- */

async function secretKey(env: Env) {
  if (!env.SUPABASE_SERVICE_ROLE_KEY) throw new HttpError(500, 'Server key missing.');
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(env.SUPABASE_SERVICE_ROLE_KEY), 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: new TextEncoder().encode('cloudgovsi-tenant-secrets'), info: new TextEncoder().encode('v1') }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
const b64 = (u: Uint8Array) => btoa(String.fromCharCode(...u));
const unb64 = (s: string) => Uint8Array.from(atob(s), c => c.charCodeAt(0));

export async function setSecret(env: Env, ws: string, name: string, value: string, who: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await secretKey(env), new TextEncoder().encode(value)));
  await svc(env).upsert('workspace_secrets', { workspace_id: ws, name, value_enc: b64(iv) + '.' + b64(ct), set_at: new Date().toISOString(), set_by: who, last4: value.slice(-4) }, 'workspace_id,name');
  await svc(env).audit(ws, 'secret', `${name} set by ${who} (ends …${value.slice(-4)})`);
}

export async function getSecret(env: Env, ws: string, name: string): Promise<string | null> {
  const [r] = await svc(env).select('workspace_secrets', `select=value_enc&workspace_id=eq.${ws}&name=eq.${enc(name)}`);
  if (!r) return null;
  const [iv, ct] = String(r.value_enc).split('.');
  try { return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(iv) }, await secretKey(env), unb64(ct))); } catch { return null; }
}

export async function secretInfo(env: Env, ws: string) {
  const rows = await svc(env).select('workspace_secrets', `select=name,set_at,last4&workspace_id=eq.${ws}`);
  return Object.fromEntries(rows.map((r: any) => [r.name, { setAt: r.set_at, last4: r.last4, ageDays: Math.floor((Date.now() - Date.parse(r.set_at)) / 864e5) }]));
}

/* ---------- the per-workspace environment every request and cron run uses ---------- */

export type TenantEnv = Env & { __ws: string; __calls: { n: number }; __blocked?: string; __kind: string; __plan: string };

export async function tenantEnv(env: Env, ws: string): Promise<TenantEnv> {
  const [w] = await svc(env).select('workspaces', `select=id,kind,plan,status,trial_ends,usage_month,claude_calls,plan_lapsed&id=eq.${ws}`);
  if (!w) throw new HttpError(404, 'Workspace not found.');
  const t: TenantEnv = { ...env, __ws: ws, __calls: { n: 0 }, __kind: w.kind, __plan: w.plan };
  if (w.kind !== 'internal') {
    // A customer workspace uses only its own SAM.gov key, never the operator's.
    t.SAM_API_KEY = (await getSecret(env, ws, 'sam_api_key')) || undefined;
    const plan = planOf(w.plan);
    const used = w.usage_month === month() ? w.claude_calls : 0;
    if (w.status !== 'active') t.__blocked = 'This workspace is suspended. Contact the CloudGovSI operator.';
    else if (w.plan === 'trial' && w.trial_ends && w.trial_ends < today()) t.__blocked = w.plan_lapsed ? 'Your subscription has ended. Choose a plan under Workspace & team → Plan.' : 'Your free trial has ended. Choose a plan under Workspace & team → Plan.';
    else if (used >= plan.claudeCalls) t.__blocked = `This month's AI allowance (${plan.claudeCalls} actions on ${plan.name}) is used up. It resets on the 1st.`;
  }
  return t;
}

/** Records the AI calls a request or run made. */
export async function flushUsage(env: Env, t: TenantEnv) {
  if (!t.__calls.n) return;
  await svc(env).rpc('bump_usage', { ws: t.__ws, n: t.__calls.n, m: month() }).catch(e => console.error('usage', e));
  t.__calls.n = 0;
}

/* ---------- workspaces and members ---------- */

export async function myWorkspaces(env: Env, userId: string) {
  const rows = await svc(env).select('workspace_members', `select=workspace_id,role,workspaces(name,kind,plan,status)&user_id=eq.${userId}`);
  return rows.map((r: any) => ({ id: r.workspace_id, role: r.role, name: r.workspaces?.name, kind: r.workspaces?.kind, plan: r.workspaces?.plan, status: r.workspaces?.status }));
}

/** Picks the workspace a request acts on: the one asked for if the caller belongs to it, else their first. */
export async function pickWorkspace(env: Env, userId: string, wanted: string | null) {
  const mine = await myWorkspaces(env, userId);
  if (!mine.length) throw new HttpError(409, 'no_workspace');
  // A named workspace must be one of yours: never fall back silently, or a request meant for one tenant lands in another.
  if (wanted) { const hit = mine.find(m => m.id === wanted); if (!hit) throw new HttpError(403, 'not_member'); return hit; }
  return mine.find(m => m.kind === 'internal') || mine[0];
}

export async function createWorkspace(env: Env, userId: string, email: string, b: any) {
  const name = String(b.company || '').trim().slice(0, 120);
  if (name.length < 2) throw new HttpError(400, 'Enter your company name.');
  const db = svc(env);
  const owned = await db.select('workspace_members', `select=workspace_id&user_id=eq.${userId}&role=eq.owner`);
  if (owned.length >= 3) throw new HttpError(429, 'You already own three workspaces.');
  const trialEnds = new Date(Date.now() + 14 * 864e5).toISOString().slice(0, 10);
  const [w] = await db.insert('workspaces', { name, kind: 'customer', plan: 'trial', status: 'active', trial_ends: trialEnds, created_by: email });
  await db.insert('workspace_members', { workspace_id: w.id, user_id: userId, role: 'owner' });
  const uei = /^[A-Z0-9]{12}$/i.test(String(b.uei || '').trim()) ? String(b.uei).trim().toUpperCase() : '';
  const naics = String(b.naics || '').split(/[,\s]+/).filter(n => /^\d{6}$/.test(n)).slice(0, 12);
  await db.upsert('capture_profiles', { workspace_id: w.id, data: { legalName: name, uei, naics, contact: email, updatedAt: new Date().toISOString() } }, 'workspace_id');
  await db.insert('workspace_settings', { workspace_id: w.id, alert_email: email, digest_enabled: true }).catch(() => {});
  await addStandardWatch(db, w.id).catch(() => {});
  if (b.samKey && String(b.samKey).trim().length >= 20) await setSecret(env, w.id, 'sam_api_key', String(b.samKey).trim(), email);
  await db.audit(w.id, 'workspace', `created by ${email} on the trial plan (ends ${trialEnds})`);
  return { id: w.id, name, plan: 'trial', trialEnds };
}

const EMAIL = /^[^\s@<>]+@[^\s@<>]+\.[a-z]{2,}$/i;

/** Owners add teammates or an outside adviser (for example an APEX counselor as a viewer). */
export async function addMember(env: Env, ws: string, by: string, b: any) {
  const email = String(b.email || '').trim().toLowerCase();
  const role = ['owner', 'editor', 'viewer'].includes(b.role) ? b.role : 'viewer';
  if (!EMAIL.test(email)) throw new HttpError(400, 'Enter a valid email address.');
  const db = svc(env);
  const [w] = await db.select('workspaces', `select=plan,kind&id=eq.${ws}`);
  const seats = planOf(w?.plan).seats;
  // An adviser (APEX counselor, mentor, accountant) gets a free read-only seat; it does not count against the plan.
  const adviser = !!b.adviser;
  const [members, invites] = await Promise.all([db.select('workspace_members', `select=user_id,adviser&workspace_id=eq.${ws}`), db.select('workspace_invites', `select=email,adviser&workspace_id=eq.${ws}`)]);
  const paid = members.filter((m: any) => !m.adviser).length + invites.filter((i: any) => !i.adviser).length;
  const advisers = members.filter((m: any) => m.adviser).length + invites.filter((i: any) => i.adviser).length;
  if (w?.kind !== 'internal') {
    if (adviser && advisers >= ADVISER_SEATS) throw new HttpError(402, `Up to ${ADVISER_SEATS} free adviser seats per workspace.`);
    if (!adviser && paid >= seats) throw new HttpError(402, `Your plan has ${seats} seat${seats === 1 ? '' : 's'}. Add an adviser as a free adviser seat, or move up a plan.`);
  }
  const finalRole = adviser ? 'viewer' : role;
  await db.upsert('workspace_invites', { email, workspace_id: ws, role: finalRole, adviser, label: String(b.label || (adviser ? 'Adviser' : '')).slice(0, 80) || null }, 'email,workspace_id');
  // Someone who already has a CloudGovSI login joins at once; others join the first time they sign in.
  const u = await fetch(`${env.SUPABASE_URL}/auth/v1/admin/users?filter=${enc(email)}`, { headers: { apikey: env.SUPABASE_SERVICE_ROLE_KEY!, authorization: 'Bearer ' + env.SUPABASE_SERVICE_ROLE_KEY } }).then(r => r.json()).catch(() => ({})) as any;
  const hit = (u.users || []).find((x: any) => String(x.email).toLowerCase() === email);
  if (hit) {
    await db.upsert('workspace_members', { workspace_id: ws, user_id: hit.id, role: finalRole, adviser }, 'workspace_id,user_id');
    await db.call(`/workspace_invites?workspace_id=eq.${ws}&email=eq.${enc(email)}`, { method: 'DELETE' });
  }
  await db.audit(ws, 'member', `${email} added as ${adviser ? 'adviser (free seat)' : finalRole}${b.label ? ' (' + String(b.label).slice(0, 40) + ')' : ''} by ${by}`);
  return { ok: true, joined: !!hit };
}

export async function removeMember(env: Env, ws: string, by: string, email: string) {
  email = email.trim().toLowerCase();
  const db = svc(env);
  await db.call(`/workspace_invites?workspace_id=eq.${ws}&email=eq.${enc(email)}`, { method: 'DELETE' });
  const u = await fetch(`${env.SUPABASE_URL}/auth/v1/admin/users?filter=${enc(email)}`, { headers: { apikey: env.SUPABASE_SERVICE_ROLE_KEY!, authorization: 'Bearer ' + env.SUPABASE_SERVICE_ROLE_KEY } }).then(r => r.json()).catch(() => ({})) as any;
  const hit = (u.users || []).find((x: any) => String(x.email).toLowerCase() === email);
  if (hit) {
    const owners = await db.select('workspace_members', `select=user_id&workspace_id=eq.${ws}&role=eq.owner`);
    if (owners.length === 1 && owners[0].user_id === hit.id) throw new HttpError(400, 'A workspace needs at least one owner.');
    await db.call(`/workspace_members?workspace_id=eq.${ws}&user_id=eq.${hit.id}`, { method: 'DELETE' });
  }
  await db.audit(ws, 'member', `${email} removed by ${by}`);
  return { ok: true };
}

export async function listMembers(env: Env, ws: string) {
  const db = svc(env);
  const [members, invites] = await Promise.all([db.select('workspace_members', `select=user_id,role,adviser,created_at&workspace_id=eq.${ws}`), db.select('workspace_invites', `select=email,role,label,adviser,created_at&workspace_id=eq.${ws}`)]);
  return { members, invites };
}

export async function planInfo(env: Env, ws: string) {
  const [w] = await svc(env).select('workspaces', `select=name,kind,plan,status,trial_ends,usage_month,claude_calls,inbound_token,apex_client,plan_requested,stripe_customer_id,billing_status,billing_interval,current_period_end,cancel_at_period_end,plan_lapsed&id=eq.${ws}`);
  const plan = planOf(w.plan);
  const used = w.usage_month === month() ? w.claude_calls : 0;
  const inbound = env.INBOUND_ADDRESS ? (w.kind === 'internal' ? env.INBOUND_ADDRESS : env.INBOUND_ADDRESS.replace('@', `+${w.inbound_token}@`)) : '';
  return { name: w.name, kind: w.kind, plan: w.plan, planName: plan.name, status: w.status, trialEnds: w.trial_ends, used, allowance: w.kind === 'internal' ? null : plan.claudeCalls, seats: plan.seats, campaignMax: plan.campaignMax, price: plan.price, advisers: ADVISER_SEATS, apexClient: !!w.apex_client, requested: w.plan_requested || null, inbound, checkout: !!(env as any).STRIPE_SECRET_KEY, billing: w.stripe_customer_id ? { status: w.billing_status, interval: w.billing_interval, renews: w.current_period_end, cancelling: !!w.cancel_at_period_end } : null, lapsed: !!w.plan_lapsed, secrets: await secretInfo(env, ws) };
}

/** An owner picks a plan; the operator confirms it (billing is invoiced until card checkout is switched on). */
export async function requestPlan(env: Env, ws: string, by: string, b: any) {
  const plan = String(b.plan || '');
  if (!['scout', 'starter', 'pro', 'enterprise'].includes(plan)) throw new HttpError(400, 'Choose Scout, Starter, Pro or Agency.');
  const billing = b.billing === 'monthly' ? 'monthly' : 'annual';
  const p: any = { plan_requested: plan, plan_billing: billing, plan_requested_at: new Date().toISOString() };
  if (typeof b.apexClient === 'boolean') p.apex_client = b.apexClient;
  await svc(env).update('workspaces', `id=eq.${ws}`, p);
  await svc(env).audit(ws, 'plan', `${by} asked for ${PLANS[plan].name} (${billing})${p.apex_client ? ', APEX client' : ''}`);
  return { ok: true, quote: quote(plan, billing, !!p.apex_client) };
}

/** Price for a plan: annual is ten months' price; APEX Accelerator clients get 25% off annual. */
export function quote(plan: string, billing: 'monthly' | 'annual', apex: boolean) {
  const p = PLANS[plan];
  if (!p || p.monthly == null) return null;
  const list = billing === 'annual' ? p.annual! : p.monthly;
  const off = apex && billing === 'annual' ? list - Math.round(list * (1 - APEX_DISCOUNT)) : 0;
  return { plan: p.name, billing, list, discount: off, total: list - off, per: billing === 'annual' ? 'year' : 'month' };
}

/** The public price list (for the pricing page; no sign-in). */
export function priceList() {
  return ['scout', 'starter', 'pro', 'enterprise'].map(id => {
    const p = PLANS[id];
    return { id, name: p.name, monthly: p.monthly, annual: p.annual, apexAnnual: p.annual ? Math.round(p.annual * (1 - APEX_DISCOUNT)) : null, aiActions: p.claudeCalls, seats: p.seats, advisers: ADVISER_SEATS, campaignMax: p.campaignMax, sources: p.sources, features: p.features };
  });
}

/* ---------- operator console: counts only, never a tenant's content ---------- */

export function isOperator(env: Env & { PLATFORM_ADMINS?: string }, email: string) {
  const list = String(env.PLATFORM_ADMINS || env.INBOUND_OWNER_ADDRESSES || '').toLowerCase().split(/[,\s]+/).filter(Boolean);
  return list.includes(email.toLowerCase());
}

export async function tenants(env: Env) {
  return svc(env).rpc('tenant_summary', {});
}

export async function setTenant(env: Env, id: string, by: string, b: any) {
  const p: any = {};
  if (b.plan && PLANS[b.plan] && b.plan !== 'internal') { p.plan = b.plan; p.plan_requested = null; }
  if (typeof b.apex_client === 'boolean') p.apex_client = b.apex_client;
  if (['active', 'suspended'].includes(b.status)) p.status = b.status;
  if (/^\d{4}-\d{2}-\d{2}$/.test(b.trial_ends || '')) p.trial_ends = b.trial_ends;
  if (!Object.keys(p).length) throw new HttpError(400, 'Nothing to change.');
  const [w] = await svc(env).select('workspaces', `select=kind&id=eq.${enc(id)}`);
  if (!w || w.kind === 'internal') throw new HttpError(400, 'That workspace cannot be changed here.');
  await svc(env).update('workspaces', `id=eq.${enc(id)}`, p);
  await svc(env).audit(id, 'operator', `${Object.entries(p).map(([k, v]) => `${k}=${v}`).join(', ')} by ${by}`);
  return { ok: true };
}

/** Workspaces whose morning run hasn't happened today, oldest first (customers; the operator's runs on its own cron). */
export async function dueForDaily(env: Env, n = 1) {
  return svc(env).select('workspaces', `select=id,name&kind=eq.customer&status=eq.active&or=(last_daily.is.null,last_daily.lt.${today()})&order=last_daily.asc.nullsfirst&limit=${n}`);
}

export async function markDaily(env: Env, ws: string) {
  await svc(env).update('workspaces', `id=eq.${ws}`, { last_daily: today() });
}

export async function workspaceForInbound(env: Env, to: string) {
  const m = String(to || '').toLowerCase().match(/\+([a-z0-9]{6,32})@/);
  if (!m) return env.DEFAULT_WORKSPACE_ID;
  const [w] = await svc(env).select('workspaces', `select=id&inbound_token=eq.${enc(m[1])}&status=eq.active`);
  return w?.id || null;
}

/** Where to send mail a person must act on: the operator's own address for the operator workspace, else the first owner. */
export async function ownerEmail(env: Env, ws: string) {
  const db = svc(env);
  const [w] = await db.select('workspaces', `select=kind&id=eq.${ws}`);
  if (w?.kind === 'internal') return String(env.INBOUND_OWNER_ADDRESSES || '').split(',')[0].trim();
  const [m] = await db.select('workspace_members', `select=user_id&workspace_id=eq.${ws}&role=eq.owner&adviser=eq.false&order=created_at.asc&limit=1`);
  if (!m) return '';
  const u = await fetch(`${env.SUPABASE_URL}/auth/v1/admin/users/${m.user_id}`, { headers: { apikey: env.SUPABASE_SERVICE_ROLE_KEY!, authorization: 'Bearer ' + env.SUPABASE_SERVICE_ROLE_KEY } }).then(r => r.json()).catch(() => ({})) as any;
  return String(u.email || '');
}
