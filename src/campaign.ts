/**
 * Auto campaign: every day, queue a set number (1–13) of the best first-win bids and prepare each one
 * into a complete submission package — requirements and compliance matrix, full draft, red-team risk
 * review, dated runbook, Word response and Excel matrix — then run it through governance gates.
 * Machines prepare; people decide. A package reaches "ready" only when every automated gate passes,
 * a named approver must approve it, and a person submits on the portal and records the confirmation.
 * Approval is bound to a hash of the package: any later edit voids it.
 */
import { pool } from './agentpool';
import { riskReview, sha256 } from './agents';
import { Db, enc } from './db';
import { buildRunbook, EFFORT, firstWinIndex, laneOf, LANES, Lane, shortlist } from './firstwin';
import { draft, extractRequirements, profileOf } from './pipeline';
import { Env, HttpError, Opportunity } from './types';
import { packageDocs } from './vault';
import { notify, settingsOf as alertSettings } from './notify';
import { planOf } from './tenancy';
import { buildWinPlan } from './winplan';

const ymd = (d: Date) => d.toISOString().slice(0, 10);
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / 864e5);

export type Settings = {
  enabled: boolean; daily_target: number; min_pwin: number; min_days_left: number; max_risk: number;
  lanes: Lane[]; approver_email: string | null; reference_confirmed: boolean;
};
export const DEFAULTS: Settings = { enabled: false, daily_target: 3, min_pwin: 30, min_days_left: 3, max_risk: 60, lanes: Object.keys(LANES) as Lane[], approver_email: null, reference_confirmed: false };

export async function settingsOf(db: Db, ws: string): Promise<Settings> {
  const [r] = await db.select('campaigns', `select=*&workspace_id=eq.${ws}`);
  return { ...DEFAULTS, ...(r || {}) };
}

export async function saveSettings(db: Db, ws: string, b: any, who: string, cap = 13) {
  const cur = await settingsOf(db, ws);
  const p: any = {};
  if (typeof b.enabled === 'boolean') p.enabled = b.enabled;
  if (b.daily_target !== undefined) p.daily_target = Math.min(cap, Math.max(1, Math.round(Number(b.daily_target) || 1)));
  if (b.min_pwin !== undefined) p.min_pwin = Math.min(100, Math.max(0, Math.round(Number(b.min_pwin) || 0)));
  if (b.min_days_left !== undefined) p.min_days_left = Math.min(30, Math.max(1, Math.round(Number(b.min_days_left) || 1)));
  if (b.max_risk !== undefined) p.max_risk = Math.min(100, Math.max(0, Math.round(Number(b.max_risk) || 0)));
  if (Array.isArray(b.lanes)) p.lanes = b.lanes.filter((l: string) => l in LANES);
  if (typeof b.approver_email === 'string') p.approver_email = b.approver_email.trim().toLowerCase().slice(0, 200) || null;
  if (typeof b.reference_confirmed === 'boolean') p.reference_confirmed = b.reference_confirmed;
  const next = { ...cur, ...p };
  await db.upsert('campaigns', { workspace_id: ws, ...next, updated_at: new Date().toISOString(), updated_by: who }, 'workspace_id');
  await db.audit(ws, 'campaign', `settings by ${who}: ${Object.entries(p).map(([k, v]) => `${k}=${Array.isArray(v) ? v.join('/') : v}`).join(', ')}`);
  return next;
}

/* ---------- 1. plan: choose today's bids ---------- */

export async function planDay(db: Db, ws: string, force = false, cap = 13) {
  const s = await settingsOf(db, ws);
  // The plan caps submissions a day (Scout 1, Starter 3, Pro and Agency 13).
  s.daily_target = Math.min(s.daily_target, cap);
  if (!s.enabled && !force) return { queued: 0, target: s.daily_target, note: 'Campaign is paused.' };
  const today = ymd(new Date());
  const [opps, items] = await Promise.all([
    db.select<Opportunity>('opportunities', `select=*&workspace_id=eq.${ws}&scored_at=not.is.null&or=(due.is.null,due.gte.${today})&limit=1000`),
    db.select('campaign_items', `select=opportunity_id,day,status&workspace_id=eq.${ws}`),
  ]);
  const have = new Set(items.map((i: any) => i.opportunity_id));
  // Retired packages (ineligible, rejected, expired) free their slot for another bid.
  const todayCount = items.filter((i: any) => i.day === today && !['rejected', 'expired'].includes(i.status)).length;
  const room = Math.max(0, s.daily_target - todayCount);
  const reasons: Record<string, number> = {};
  const why = (k: string) => { reasons[k] = (reasons[k] || 0) + 1; return false; };
  const pick = shortlist(opps, today, 200).filter(x => {
    if (have.has(x.o.id)) return why('already in the campaign');
    if ((x.o.pwin || 0) < s.min_pwin) return why(`pWin under ${s.min_pwin}%`);
    if (!s.lanes.includes(x.lane)) return why('lane switched off');
    if (x.left != null && x.left < s.min_days_left) return why(`fewer than ${s.min_days_left} days left`);
    return true;
  }).slice(0, room);
  if (pick.length) await db.insert('campaign_items', pick.map(x => ({
    workspace_id: ws, opportunity_id: x.o.id, day: today, status: 'queued',
    metrics: { pwin: x.o.pwin, index: x.index, lane: x.lane, effortDays: EFFORT[x.lane], daysLeftAtQueue: x.left },
  })));
  const shortfall = room - pick.length;
  await db.audit(ws, 'campaign', `planned ${pick.length} of ${room} for ${today}${shortfall ? ` (short ${shortfall}: not enough bids pass the filters)` : ''}`);
  return { queued: pick.length, target: s.daily_target, alreadyToday: todayCount, shortfall, filteredOut: reasons };
}

/* ---------- 2. prepare: build every artifact for a queued bid ---------- */

async function packageHash(db: Db, ws: string, id: string) {
  const [[rq], [d]] = await Promise.all([
    db.select('requirements', `select=tabs&workspace_id=eq.${ws}&opportunity_id=eq.${enc(id)}`),
    db.select('drafts', `select=fields&workspace_id=eq.${ws}&opportunity_id=eq.${enc(id)}`),
  ]);
  return sha256(JSON.stringify({ r: rq?.tabs || {}, f: (d?.fields || []).map((x: any) => [x.id, x.value]) }));
}

/** Evaluates the governance gates from what is stored now. */
export async function evaluate(db: Db, ws: string, id: string, s?: Settings) {
  s = s || await settingsOf(db, ws);
  const today = ymd(new Date());
  const [[o], [rq], [d], [it], profile] = await Promise.all([
    db.select<Opportunity>('opportunities', `select=*&workspace_id=eq.${ws}&id=eq.${enc(id)}`),
    db.select('requirements', `select=tabs,overview&workspace_id=eq.${ws}&opportunity_id=eq.${enc(id)}`),
    db.select('drafts', `select=fields,review&workspace_id=eq.${ws}&opportunity_id=eq.${enc(id)}`),
    db.select('campaign_items', `select=*&workspace_id=eq.${ws}&opportunity_id=eq.${enc(id)}`),
    profileOf(db, ws),
  ]);
  if (!o || !it) throw new HttpError(404, 'Not in the campaign.');
  const rqOv: any = rq?.overview || {};
  const reqs = Object.values<any[]>(rq?.tabs || {}).flat();
  const mand = reqs.filter(r => r.mandatory);
  const met = mand.filter(r => r.status === 'met').length, gaps = mand.filter(r => r.status === 'gap').length, open = mand.filter(r => r.status === 'open').length;
  const fields: any[] = d?.fields || [];
  const needs = fields.filter(f => f.needsInput || /\[NEEDED/i.test(f.value || ''));
  const review = d?.review || {};
  const high = (review.findings || []).filter((f: any) => f.severity === 'high').length;
  const left = o.due ? daysBetween(today, o.due) : null;
  const hash = fields.length ? await packageHash(db, ws, id) : null;
  const refPending = /confirm (she|he|they) agrees|agrees to be listed/i.test(String((profile as any).pastPerformance || '')) && !s.reference_confirmed;
  const approvalValid = !!it.approved_at && it.approved_hash === hash;
  const docs = await packageDocs(db, ws, o).catch(() => []);
  const docGap = docs.filter((x: any) => x.mandatory && x.status !== 'on_file' && x.status !== 'expiring');
  const lane = laneOf(o);
  const sam: any = (profile as any).samRegistration || null;
  const smallSA = /small business/i.test(String(o.set_aside || ''));
  const G = [
    { id: 'prime', label: 'Prime only, self-performed', pass: !o.requires_subcontracting, detail: o.requires_subcontracting ? 'Needs subcontractors' : 'No subcontracting needed' },
    { id: 'eligible', label: 'Eligible for any set-aside', pass: o.set_aside_ok !== false && !(smallSA && sam && o.naics && !(sam.smallUnder || []).includes(String(o.naics))), detail: smallSA && sam && o.naics && !(sam.smallUnder || []).includes(String(o.naics)) ? `Small business set-aside under NAICS ${o.naics}, but SAM.gov shows small status only under ${(sam.smallUnder || []).join(', ') || 'no code'}` : o.set_aside || 'No set-aside' },
    { id: 'sam', label: 'SAM.gov registration active', pass: o.source !== 'SAM.gov' ? true : !sam ? null : /active/i.test(sam.status || '') && (!sam.expires || sam.expires >= today), detail: !sam ? 'Not checked yet: run the SAM.gov check in Capture profile' : `${sam.status || 'unknown'} until ${sam.expires || '?'} (checked ${String(sam.checkedAt || '').slice(0, 10)})` },
    { id: 'deadline', label: 'Deadline still workable', pass: left == null || left >= 1, detail: left == null ? 'Open-ended' : `${left} day${left === 1 ? '' : 's'} left` },
    { id: 'compliance', label: 'No mandatory requirement is a known gap', pass: rq ? gaps === 0 : null, detail: rq ? `${met} met, ${gaps} gap, ${open} to confirm of ${mand.length} mandatory` : 'Requirements not extracted' },
    { id: 'complete', label: 'No field waiting on information', pass: fields.length ? needs.length === 0 : null, detail: fields.length ? (needs.length ? `${needs.length} need you: ${needs.slice(0, 3).map(f => f.label).join('; ')}` : `${fields.length} fields filled`) : 'Not drafted' },
    { id: 'risk', label: `Red-team risk at or under ${s.max_risk}, no high findings`, pass: review.riskScore == null ? null : review.riskScore <= s.max_risk && high === 0, detail: review.riskScore == null ? 'Not reviewed' : `Risk ${review.riskScore}, ${high} high finding${high === 1 ? '' : 's'}` },
    { id: 'controlled', label: 'No controlled or export-marked files skipped', pass: rq ? !((rqOv?.controlled || []).length) : null, detail: (rqOv?.controlled || []).length ? `Handle outside CloudGovSI: ${(rqOv.controlled as string[]).slice(0, 2).join('; ')}` : 'None found' },
    { id: 'documents', label: 'Required documents on file in the vault', pass: docGap.length === 0, detail: docGap.length ? `${docGap.length} missing or expired: ${docGap.slice(0, 4).map((x: any) => x.name).join('; ')}${docGap.length > 4 ? '…' : ''}` : `${docs.length} on file` },
    { id: 'reference', label: 'Past performance reference has agreed', pass: refPending ? null : true, detail: refPending ? 'Confirm Jessie Huang agrees before approval' : 'Confirmed' },
    { id: 'integrity', label: 'Package fingerprint recorded', pass: hash ? true : null, detail: hash ? hash.slice(0, 16) + '…' : 'No package yet' },
    { id: 'approval', label: 'Approved by a named person', pass: approvalValid ? true : it.approved_at ? false : null, detail: approvalValid ? `${it.approved_by} at ${new Date(it.approved_at).toLocaleString('en-US', { timeZone: 'America/New_York' })}` : it.approved_at ? 'Package changed after approval: approval void' : 'Waiting' },
    { id: 'submitted', label: 'Submitted on the portal by a person', pass: it.submitted_at ? true : null, detail: it.submitted_at ? `Confirmation ${it.confirmation || '—'}` : 'Waiting' },
  ];
  const auto = G.slice(0, 11);
  const metrics = {
    ...(it.metrics || {}), lane, laneName: LANES[lane], pwin: o.pwin, index: firstWinIndex(o, today).index,
    requirements: reqs.length, mandatory: mand.length, met, gaps, open, compliancePct: mand.length ? Math.round(met / mand.length * 100) : null,
    fields: fields.length, needsInput: needs.length, riskScore: review.riskScore ?? null, highFindings: high, daysLeft: left,
    questions: needs.map(f => ({ id: f.id, label: f.label, question: f.question })).slice(0, 12),
    verdict: review.verdict || '', documents: docs.map((x: any) => ({ slot: x.slot, name: x.name, status: x.status, mandatory: x.mandatory })),
  };
  let status = it.status;
  if (!['preparing', 'queued', 'failed', 'rejected', 'expired'].includes(status)) {
    if (it.submitted_at) status = 'submitted';
    else if (approvalValid) status = 'approved';
    else if (auto.some(g => g.pass === false)) status = needs.length && auto.filter(g => g.pass === false).every(g => g.id === 'complete') ? 'needs_input' : 'blocked';
    else if (auto.some(g => g.pass === null)) status = auto.find(g => g.pass === null)!.id === 'reference' ? 'ready' : 'blocked';
    else status = 'ready';
  }
  if (left != null && left < 0 && !it.submitted_at && status !== 'rejected') status = 'expired';
  // Hard gates no answer can fix: retire the package and say why.
  const hard = G.filter(g => ['prime', 'eligible'].includes(g.id) && g.pass === false);
  let retire: any = {};
  if (hard.length && !it.submitted_at && !['rejected', 'expired'].includes(status)) { status = 'rejected'; retire = { rejected_reason: 'Retired automatically: ' + hard.map(g => g.detail).join('; ') }; }
  await db.update('campaign_items', `workspace_id=eq.${ws}&opportunity_id=eq.${enc(id)}`, { gates: G, metrics, status, package_hash: hash, updated_at: new Date().toISOString(), ...retire, ...(it.approved_at && !approvalValid ? { approved_at: null, approved_by: null, approved_hash: null } : {}) });
  return { status, gates: G, metrics };
}

async function prepare(env: Env, db: Db, ws: string, id: string, s: Settings) {
  const t0 = Date.now();
  await db.update('campaign_items', `workspace_id=eq.${ws}&opportunity_id=eq.${enc(id)}`, { status: 'preparing', started_at: new Date().toISOString(), error: null });
  const steps: string[] = [];
  try {
    const [rq] = await db.select('requirements', `select=opportunity_id&workspace_id=eq.${ws}&opportunity_id=eq.${enc(id)}`);
    if (!rq) { await extractRequirements(env, db, ws, id); steps.push('requirements'); }
    const [d] = await db.select('drafts', `select=fields,win_plan&workspace_id=eq.${ws}&opportunity_id=eq.${enc(id)}`);
    // Win plan before the draft, so the draft is written to score (Section L/M outline, themes, feature-benefit-proof).
    if (!d?.win_plan) { try { await buildWinPlan(env, db, ws, id); steps.push('win plan'); } catch (e) { console.error('win plan', id, e); } }
    if (!d?.fields?.length) { await draft(env, db, ws, id, {}); steps.push('draft'); }
    // Review and runbook run side by side.
    const [rv, rb] = await Promise.allSettled([riskReview(env, db, ws, id), (async () => {
      const [x] = await db.select('first_win_runbooks', `select=opportunity_id&workspace_id=eq.${ws}&opportunity_id=eq.${enc(id)}`);
      if (!x) await buildRunbook(env, db, ws, id);
    })()]);
    if (rv.status === 'fulfilled') steps.push('risk review'); else throw rv.reason;
    if (rb.status === 'fulfilled') steps.push('runbook');
    const secs = Math.round((Date.now() - t0) / 1000);
    const [it] = await db.select('campaign_items', `select=metrics,attempts&workspace_id=eq.${ws}&opportunity_id=eq.${enc(id)}`);
    await db.update('campaign_items', `workspace_id=eq.${ws}&opportunity_id=eq.${enc(id)}`, {
      status: 'packaged', packaged_at: new Date().toISOString(), metrics: { ...(it?.metrics || {}), prepSeconds: secs },
      artifacts: { built: steps, docx: `export/${id}?format=docx`, xlsx: `export/${id}?format=xlsx`, runbook: rb.status === 'fulfilled' },
    });
    const r = await evaluate(db, ws, id, s);
    await db.audit(ws, 'campaign', `${id} packaged in ${secs}s → ${r.status}`);
    if (r.status === 'ready') await readyAlert(env, db, ws, id);
    return r.status;
  } catch (e: any) {
    const [it] = await db.select('campaign_items', `select=attempts&workspace_id=eq.${ws}&opportunity_id=eq.${enc(id)}`);
    await db.update('campaign_items', `workspace_id=eq.${ws}&opportunity_id=eq.${enc(id)}`, { status: 'failed', error: String(e?.message || e).slice(0, 400), attempts: (it?.attempts || 0) + 1 });
    await db.audit(ws, 'campaign', `${id} failed: ${String(e?.message || e).slice(0, 200)}`);
    return 'failed';
  }
}

/** Works the queue: a few packages per call, several agents at once. Failed ones get two more tries. */
export async function workQueue(env: Env, db: Db, ws: string, max = 3) {
  const s = await settingsOf(db, ws);
  const stuck = new Date(Date.now() - 20 * 60e3).toISOString();
  const q = await db.select('campaign_items', `select=opportunity_id,status,attempts,started_at&workspace_id=eq.${ws}&or=(status.eq.queued,and(status.eq.failed,attempts.lt.3),and(status.eq.preparing,started_at.lt.${stuck}))&order=day.asc,queued_at.asc&limit=${max}`);
  const res = await pool(q.map((x: any) => x.opportunity_id as string), 3, id => prepare(env, db, ws, id, s));
  return { worked: q.length, results: res.map((r, i) => ({ id: q[i].opportunity_id, status: r.status === 'fulfilled' ? r.value : 'failed' })) };
}

/** A package that passed every automated gate: tell the team's channels, naming any adviser seat (for example an APEX counselor) to review it. */
async function readyAlert(env: Env, db: Db, ws: string, id: string) {
  try {
    const [[o], advisers] = await Promise.all([
      db.select<Opportunity>('opportunities', `select=title,due,agency&workspace_id=eq.${ws}&id=eq.${enc(id)}`),
      db.select('workspace_invites', `select=email,label,role&workspace_id=eq.${ws}&role=eq.viewer`),
    ]);
    const lines = [`${o?.title || id} (${o?.agency || ''}, due ${o?.due || 'n/a'}) passed every automated gate and is ready for approval.`, 'Open CloudGovSI → Campaign to review, approve, and then submit it on the portal yourself.'];
    if (advisers.length) lines.push('', 'Advisers who can review it (read-only): ' + advisers.map((a: any) => `${a.email}${a.label ? ' (' + a.label + ')' : ''}`).join(', '));
    await notify(env, await alertSettings(db, ws), 'package_ready', `CloudGovSI: package ready for approval — ${o?.title || id}`, lines, { id });
  } catch (e) { console.error('ready alert', e); }
}

/* ---------- 3. governance: approve, reject, record submission ---------- */

export async function approve(db: Db, ws: string, id: string, who: string, b: any) {
  const s = await settingsOf(db, ws);
  if (s.approver_email && who.toLowerCase() !== s.approver_email) throw new HttpError(403, `Only the named approver (${s.approver_email}) can approve.`);
  const att = b?.attest || {};
  for (const k of ['reviewed', 'certs', 'reference']) if (att[k] !== true) throw new HttpError(400, 'Tick all three statements before approving.');
  const r = await evaluate(db, ws, id, s);
  const blocking = r.gates.slice(0, 11).filter(g => g.pass === false || (g.pass === null && g.id !== 'reference'));
  if (blocking.length) throw new HttpError(409, 'Not ready: ' + blocking.map(g => g.label).join('; '));
  const hash = await packageHash(db, ws, id);
  await db.update('campaign_items', `workspace_id=eq.${ws}&opportunity_id=eq.${enc(id)}`, { status: 'approved', approved_by: who, approved_at: new Date().toISOString(), approved_hash: hash, attestations: { ...att, at: new Date().toISOString(), by: who } });
  await db.audit(ws, 'campaign-approve', `${id} approved by ${who}; package ${hash.slice(0, 16)}; attested reviewed, reps and certs accurate, reference agreed`);
  return evaluate(db, ws, id, s);
}

export async function reject(db: Db, ws: string, id: string, who: string, reason: string) {
  await db.update('campaign_items', `workspace_id=eq.${ws}&opportunity_id=eq.${enc(id)}`, { status: 'rejected', rejected_reason: reason.slice(0, 500) || 'No reason given', approved_at: null, approved_by: null, approved_hash: null });
  await db.audit(ws, 'campaign-reject', `${id} rejected by ${who}: ${reason.slice(0, 200)}`);
  return { ok: true };
}

export async function recordSubmitted(db: Db, ws: string, id: string, who: string, conf: string, selfSubmitted: boolean) {
  if (!selfSubmitted) throw new HttpError(400, 'Tick the box once you have pressed submit on the portal yourself.');
  const r = await evaluate(db, ws, id);
  if (r.status !== 'approved') throw new HttpError(409, 'Approve the current package first. An edit after approval voids it.');
  const now = new Date().toISOString();
  await db.update('campaign_items', `workspace_id=eq.${ws}&opportunity_id=eq.${enc(id)}`, { status: 'submitted', submitted_at: now, submitted_by: who, confirmation: conf.slice(0, 120) });
  await db.update('opportunities', `workspace_id=eq.${ws}&id=eq.${enc(id)}`, { stage: 'submitted', submitted_at: now, confirmation: conf.slice(0, 120) });
  await db.audit(ws, 'submitted', `${id} conf ${conf.slice(0, 60)} (campaign, by ${who})`);
  return evaluate(db, ws, id);
}

/** Throws away a package's requirements and draft and queues it again (e.g. after attachment reading improved). */
export async function rebuild(db: Db, ws: string, id: string, who: string) {
  await db.call(`/requirements?workspace_id=eq.${ws}&opportunity_id=eq.${enc(id)}`, { method: 'DELETE' });
  await db.call(`/drafts?workspace_id=eq.${ws}&opportunity_id=eq.${enc(id)}`, { method: 'DELETE' });
  await db.update('campaign_items', `workspace_id=eq.${ws}&opportunity_id=eq.${enc(id)}`, { status: 'queued', attempts: 0, error: null, approved_at: null, approved_by: null, approved_hash: null, gates: [], package_hash: null });
  await db.audit(ws, 'campaign', `${id} rebuild requested by ${who}`);
  return { ok: true };
}

export async function answerAndRedraft(env: Env, db: Db, ws: string, id: string, answers: Record<string, string>) {
  const clean: Record<string, string> = {};
  for (const [k, v] of Object.entries(answers || {})) if (String(v).trim()) clean[k] = String(v).trim().slice(0, 4000);
  await draft(env, db, ws, id, clean);
  await riskReview(env, db, ws, id);
  await db.update('campaign_items', `workspace_id=eq.${ws}&opportunity_id=eq.${enc(id)}`, { status: 'packaged' });
  const r = await evaluate(db, ws, id);
  if (r.status === 'ready') await readyAlert(env, db, ws, id);
  return r;
}

/* ---------- 4. metrics ---------- */

export async function campaignState(db: Db, ws: string) {
  const today = ymd(new Date());
  const [s, items, opps] = await Promise.all([
    settingsOf(db, ws),
    db.select('campaign_items', `select=*&workspace_id=eq.${ws}&order=day.desc,queued_at.desc&limit=500`),
    db.select('opportunities', `select=id,title,agency,due,source,url,stage,award_amount&workspace_id=eq.${ws}&limit=2000`),
  ]);
  const O = new Map(opps.map((o: any) => [o.id, o]));
  const rows = items.map((i: any) => ({ ...i, opp: O.get(i.opportunity_id) || null }));
  const count = (f: (i: any) => boolean) => rows.filter(f).length;
  const done = (i: any) => ['ready', 'approved', 'submitted', 'needs_input', 'blocked'].includes(i.status);
  const tdy = rows.filter(i => i.day === today);
  const days: any[] = [];
  for (let k = 13; k >= 0; k--) {
    const d = ymd(new Date(Date.now() - k * 864e5)); const r = rows.filter(i => i.day === d);
    days.push({ day: d, queued: r.length, prepared: r.filter(done).length, ready: r.filter(i => ['ready', 'approved', 'submitted'].includes(i.status)).length, submitted: rows.filter(i => (i.submitted_at || '').slice(0, 10) === d).length });
  }
  const prepped = rows.filter(i => i.metrics?.prepSeconds);
  const avg = (xs: number[]) => xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : null;
  const sub = rows.filter(i => i.submitted_at);
  const won = sub.filter(i => i.opp?.stage === 'won').length, lost = sub.filter(i => i.opp?.stage === 'lost').length;
  const metrics = {
    today: { target: s.daily_target, queued: tdy.length, prepared: tdy.filter(done).length, ready: tdy.filter(i => ['ready', 'approved', 'submitted'].includes(i.status)).length, approved: tdy.filter(i => i.status === 'approved').length, submitted: count(i => (i.submitted_at || '').slice(0, 10) === today), shortfall: Math.max(0, s.daily_target - tdy.length) },
    funnel: { queued: rows.length, prepared: count(done), needsInput: count(i => i.status === 'needs_input'), blocked: count(i => i.status === 'blocked'), ready: count(i => i.status === 'ready'), approved: count(i => i.status === 'approved'), submitted: sub.length, rejected: count(i => i.status === 'rejected'), failed: count(i => i.status === 'failed'), expired: count(i => i.status === 'expired') },
    quality: { avgCompliance: avg(rows.map(i => i.metrics?.compliancePct).filter((x: any) => x != null)), avgRisk: avg(rows.map(i => i.metrics?.riskScore).filter((x: any) => x != null)), avgPrepSeconds: avg(prepped.map(i => i.metrics.prepSeconds)), gatePassRate: rows.filter(done).length ? Math.round(rows.filter(i => ['ready', 'approved', 'submitted'].includes(i.status)).length / rows.filter(done).length * 100) : null },
    outcomes: { submitted: sub.length, onTime: sub.filter(i => !i.opp?.due || i.submitted_at.slice(0, 10) <= i.opp.due).length, expectedAwards: Math.round(sub.reduce((a, i) => a + (i.metrics?.lane === 'rfi' ? 0 : (i.metrics?.pwin || 0) / 100), 0) * 100) / 100, won, lost, winRate: won + lost ? Math.round(won / (won + lost) * 100) : null, awardValue: sub.reduce((a, i) => a + (i.opp?.stage === 'won' ? Number(i.opp.award_amount) || 0 : 0), 0) },
    days,
  };
  return { settings: s, items: rows, metrics, lanes: LANES, today };
}

/** Daily: plan today's set, then start the queue (the 10-minute cron finishes it). */
export async function campaignDaily(env: Env, db: Db, ws: string) {
  const s = await settingsOf(db, ws);
  if (!s.enabled) return 'Campaign paused';
  // Expire anything whose deadline passed without a submission.
  const today = ymd(new Date());
  const live = await db.select('campaign_items', `select=opportunity_id&workspace_id=eq.${ws}&status=in.(queued,packaged,needs_input,blocked,ready,approved,failed)`);
  for (const x of live) await evaluate(db, ws, x.opportunity_id, s).catch(() => {});
  const p = await planDay(db, ws, false, planOf((env as any).__plan || 'internal').campaignMax);
  const st = await campaignState(db, ws);
  return `Campaign: ${p.queued} queued for ${today} (target ${s.daily_target}${p.shortfall ? `, short ${p.shortfall}` : ''}); ${st.metrics.funnel.ready} ready for approval, ${st.metrics.funnel.approved} approved awaiting your submit, ${st.metrics.funnel.needsInput} need your input`;
}
