/**
 * Stripe adapter. Stripe is the merchant of record (Managed Payments), so tax, receipts and disputes are Stripe's.
 * Stripe adapter. The rest of the app knows plans and workspaces only; this file turns them into
 * Stripe Checkout and Customer Portal sessions, and turns Stripe events back into a workspace's plan.
 * Events are not trusted as posted: each one is fetched again from Stripe by id before it is applied.
 */
import { Db, enc } from './db';
import { PLANS } from './tenancy';
import { Env, HttpError } from './types';

export type BillingEnv = Env & { STRIPE_SECRET_KEY?: string; STRIPE_PORTAL_CONFIG?: string };
const PORTAL_CONFIG = 'bpc_1UoX6bI8MiaWjRGYEXaSsmIP';
const APEX_COUPON = 'CGSI_APEX25';
const PAID = ['scout', 'starter', 'pro', 'enterprise'];
const svc = (env: Env) => new Db(env, 'service');

export const checkoutOn = (env: BillingEnv) => !!env.STRIPE_SECRET_KEY;

/** Form-encodes nested params the way Stripe expects (a[b][0]=c). */
export function form(o: any, pre = '', out: string[] = []): string[] {
  for (const [k, v] of Object.entries(o ?? {})) {
    if (v === undefined || v === null) continue;
    const key = pre ? `${pre}[${k}]` : k;
    if (typeof v === 'object') form(v, key, out);
    else out.push(`${enc(key)}=${enc(String(v))}`);
  }
  return out;
}

async function stripe(env: BillingEnv, method: 'GET' | 'POST', path: string, params?: any) {
  if (!env.STRIPE_SECRET_KEY) throw new HttpError(503, 'Card checkout is not switched on yet.');
  const q = params ? form(params).join('&') : '';
  const r = await fetch(`https://api.stripe.com/v1/${path}${method === 'GET' && q ? '?' + q : ''}`, {
    method,
    headers: { authorization: 'Bearer ' + env.STRIPE_SECRET_KEY, 'content-type': 'application/x-www-form-urlencoded', 'stripe-version': '2025-03-31.basil' },
    body: method === 'POST' ? q : undefined,
  });
  const d: any = await r.json().catch(() => ({}));
  if (!r.ok) {
    // A webhook naming an event Stripe never sent is someone probing the endpoint, not a fault: warn, don't alert.
    if (r.status === 404 && path.startsWith('events/')) { console.warn(JSON.stringify({ at: 'stripe', note: 'unknown event id posted to webhook' })); throw new HttpError(400, 'Unknown event.'); }
    console.error(JSON.stringify({ at: 'stripe', path: path.split('?')[0], status: r.status, error: d?.error?.message }));
    throw new HttpError(502, `The payment service could not complete that (${r.status === 401 || r.status === 403 ? 'the Stripe key is missing a permission' : d?.error?.code || 'error ' + r.status}). Try again in a minute.`);
  }
  return d;
}

async function workspace(env: Env, ws: string) {
  const [w] = await svc(env).select('workspaces', `select=id,name,kind,plan,stripe_customer_id,stripe_subscription_id,billing_status&id=eq.${enc(ws)}`);
  if (!w) throw new HttpError(404, 'Workspace not found.');
  return w;
}

const live = (s?: string) => ['active', 'trialing', 'past_due'].includes(s || '');

/** Starts Stripe Checkout for a plan. Returns the page to send the owner to. */
export async function startCheckout(env: BillingEnv, ws: string, email: string, b: any, origin: string) {
  const plan = String(b.plan || '');
  if (!PAID.includes(plan)) throw new HttpError(400, 'Choose Scout, Starter, Pro or Agency.');
  const billing = b.billing === 'monthly' ? 'monthly' : 'annual';
  const w = await workspace(env, ws);
  if (w.kind === 'internal') throw new HttpError(400, "The operator workspace isn't billed.");
  if (w.stripe_subscription_id && live(w.billing_status)) throw new HttpError(409, 'This workspace already has a subscription. Use Manage billing to change plan or card.');
  const prices = await stripe(env, 'GET', 'prices', { lookup_keys: [`cgsi_${plan}_${billing}`], active: 'true' });
  const price = prices.data?.[0];
  if (!price) throw new HttpError(503, 'That plan is not set up for card payment yet.');
  const apex = !!b.apexClient && billing === 'annual';
  const meta: Record<string, string> = { ws, plan, ...(apex ? { apex: '1' } : {}) };
  const s = await stripe(env, 'POST', 'checkout/sessions', {
    mode: 'subscription',
    line_items: [{ price: price.id, quantity: 1 }],
    client_reference_id: ws,
    ...(w.stripe_customer_id ? { customer: w.stripe_customer_id } : { customer_email: email }),
    managed_payments: { enabled: 'true' }, // Stripe (Link) is the merchant of record: it calculates, collects and remits sales tax and VAT
    ...(apex ? { discounts: [{ coupon: APEX_COUPON }] } : { allow_promotion_codes: 'true' }),
    billing_address_collection: 'required',
    metadata: meta,
    subscription_data: { metadata: meta, description: `CloudGovSI ${PLANS[plan].name} for ${w.name}` },
    success_url: `${origin}/app/?billing=done#workspace`,
    cancel_url: `${origin}/app/?billing=cancel#workspace`,
  });
  await svc(env).audit(ws, 'billing', `${email} opened checkout for ${PLANS[plan].name} (${billing}${apex ? ', APEX 25% off' : ''})`);
  return { url: s.url };
}

/** Opens the Stripe Customer Portal: change plan, update card, see invoices, cancel. */
export async function openPortal(env: BillingEnv, ws: string, email: string, origin: string) {
  const w = await workspace(env, ws);
  if (!w.stripe_customer_id) throw new HttpError(400, 'There is no card subscription on this workspace yet.');
  const s = await stripe(env, 'POST', 'billing_portal/sessions', { customer: w.stripe_customer_id, configuration: env.STRIPE_PORTAL_CONFIG || PORTAL_CONFIG, return_url: `${origin}/app/#workspace` });
  await svc(env).audit(ws, 'billing', `${email} opened billing settings`);
  return { url: s.url };
}

/** Writes a subscription's state onto its workspace (the entitlement the app reads). */
export async function applySubscription(env: BillingEnv, sub: any, wsHint?: string) {
  const db = svc(env);
  let ws = wsHint || sub.metadata?.ws;
  if (!ws && sub.customer) { const [w] = await db.select('workspaces', `select=id&stripe_customer_id=eq.${enc(sub.customer)}`); ws = w?.id; }
  if (!ws) { console.error(JSON.stringify({ at: 'stripe', note: 'subscription with no workspace', sub: sub.id })); return null; }
  const [cur] = await db.select('workspaces', `select=id,kind,plan,stripe_subscription_id&id=eq.${enc(ws)}`);
  if (!cur || cur.kind === 'internal') return null;
  // An older subscription's events never override the current one.
  if (cur.stripe_subscription_id && cur.stripe_subscription_id !== sub.id && sub.status !== 'active') return ws;
  const item = sub.items?.data?.[0];
  const plan = item?.price?.metadata?.plan || sub.metadata?.plan;
  const p: any = {
    stripe_customer_id: sub.customer, stripe_subscription_id: sub.id, billing_status: sub.status,
    billing_interval: item?.price?.recurring?.interval === 'month' ? 'monthly' : 'annual',
    current_period_end: (item?.current_period_end ?? sub.current_period_end) ? new Date((item?.current_period_end ?? sub.current_period_end) * 1000).toISOString() : null,
    cancel_at_period_end: !!sub.cancel_at_period_end,
  };
  if (['active', 'trialing', 'past_due'].includes(sub.status) && PAID.includes(plan)) {
    Object.assign(p, { plan, status: 'active', plan_lapsed: false, plan_requested: null });
    if (sub.metadata?.apex === '1') p.apex_client = true;
  } else if (['canceled', 'unpaid', 'incomplete_expired'].includes(sub.status)) {
    // Paid access ends: back to an expired trial, so the app asks the owner to choose a plan.
    const y = new Date(Date.now() - 864e5).toISOString().slice(0, 10);
    Object.assign(p, { plan: 'trial', trial_ends: y, plan_lapsed: true });
  }
  await db.update('workspaces', `id=eq.${enc(ws)}`, p);
  await db.audit(ws, 'billing', `subscription ${sub.status}${plan ? ' on ' + (PLANS[plan]?.name || plan) : ''}${sub.cancel_at_period_end ? ', cancels at period end' : ''}`);
  return ws;
}

/** Stripe webhook: re-reads the event from Stripe, applies it once. */
export async function stripeWebhook(req: Request, env: BillingEnv) {
  if (!env.STRIPE_SECRET_KEY) return new Response('not configured', { status: 503 });
  const posted: any = await req.json().catch(() => null);
  const id = String(posted?.id || '');
  if (!/^evt_[A-Za-z0-9]+$/.test(id)) return new Response('bad event', { status: 400 });
  const db = svc(env);
  if ((await db.select('billing_events', `select=id&id=eq.${enc(id)}`)).length) return new Response('ok');
  const ev = await stripe(env, 'GET', `events/${id}`); // authenticity: only Stripe can return this event
  const o = ev.data?.object || {};
  let ws: string | null = null;
  switch (ev.type) {
    case 'checkout.session.completed':
      if (o.mode === 'subscription' && o.subscription) {
        ws = o.client_reference_id || o.metadata?.ws || null;
        if (ws && o.customer) await db.update('workspaces', `id=eq.${enc(ws)}&kind=neq.internal`, { stripe_customer_id: o.customer });
        ws = await applySubscription(env, await stripe(env, 'GET', `subscriptions/${o.subscription}`), ws || undefined);
      }
      break;
    case 'customer.subscription.created':
    case 'customer.subscription.updated':
    case 'customer.subscription.deleted':
    case 'customer.subscription.paused':
    case 'customer.subscription.resumed':
      ws = await applySubscription(env, await stripe(env, 'GET', `subscriptions/${o.id}`));
      break;
    case 'invoice.paid':
    case 'invoice.payment_failed': {
      const subId = o.subscription || o.parent?.subscription_details?.subscription;
      if (subId) ws = await applySubscription(env, await stripe(env, 'GET', `subscriptions/${subId}`));
      if (ws && ev.type === 'invoice.payment_failed') await db.audit(ws, 'billing', `card payment failed for invoice ${o.number || o.id}; Stripe will retry`);
      break;
    }
  }
  await db.insert('billing_events', { id, type: ev.type, workspace_id: ws }).catch(() => null);
  return new Response('ok');
}
