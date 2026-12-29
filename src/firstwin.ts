/**
 * First Win engine: picks the bids most likely to give CloudOneSoftware its first federal award,
 * writes the company-level playbook (which lanes to run, gaps to close, 30/60/90 days) and a
 * dated runbook for each target bid (deterministic back-scheduling from the due date, then
 * Claude tailors each step). Runbooks can be pushed into Calendar & tasks.
 */
import { pool } from './agentpool';
import { claudeJSON } from './claude';
import { Db, enc } from './db';
import { profileOf } from './pipeline';
import { Env, HttpError, Opportunity } from './types';
import { fit } from './guard';

export type Lane = 'setaside' | 'cso' | 'simplified' | 'state' | 'rfi' | 'open';
export const LANES: Record<Lane, string> = {
  setaside: 'Small business set-aside',
  cso: 'Innovation: SBIR / STTR, CSO, BAA',
  simplified: 'Simplified acquisition (up to $350K)',
  state: 'State contract (past performance)',
  rfi: 'RFI / sources sought (shape the follow-on)',
  open: 'Full and open',
};

const ymd = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (d: string, n: number) => { const t = new Date(d + 'T12:00:00Z'); t.setUTCDate(t.getUTCDate() + n); return ymd(t); };
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / 864e5);

/** Parses "$1.2M", "250k", "$376,000" into dollars; null when unknown. */
export function dollars(v: unknown): number | null {
  const m = String(v ?? '').replace(/,/g, '').match(/\$?\s*(\d+(?:\.\d+)?)\s*(k|thousand|m|mm|million|b|billion)?\b/i);
  if (!m) return null;
  const n = parseFloat(m[1]); const u = (m[2] || '').toLowerCase();
  return Math.round(n * (u.startsWith('b') ? 1e9 : u.startsWith('m') ? 1e6 : u.startsWith('k') || u === 'thousand' ? 1e3 : 1));
}

/** Which first-win lane a bid sits in. Order matters: the most useful lane wins. */
export function laneOf(o: Partial<Opportunity>): Lane {
  const t = `${o.title || ''} ${o.type || ''} ${o.summary || ''}`.toLowerCase();
  const sa = String(o.set_aside || '').toLowerCase();
  if (/\b(sources sought|request for information|rfi)\b/.test(`${o.title || ''} ${o.type || ''}`.toLowerCase())) return 'rfi';
  if (/commercial solutions? opening|\bcso\b|broad agency announcement|\bbaa\b|other transaction|\bsbir\b|\bsttr\b|small business innovation research|small business technology transfer/.test(t)) return 'cso';
  if (sa && /small business|total sb|\bsba\b|set[- ]aside/.test(sa) && o.set_aside_ok !== false) return 'setaside';
  if (o.source === 'NJSTART') return 'state';
  const v = dollars(o.value_estimate);
  if (v != null && v <= 350000) return 'simplified';
  return 'open';
}

const BONUS: Record<Lane, number> = { setaside: 12, cso: 8, simplified: 6, state: 4, rfi: 2, open: 0 };

/** First-win index: prime pWin plus a bonus for lanes where a firm without federal past performance can break in. */
export function firstWinIndex(o: Partial<Opportunity>, today: string) {
  const lane = laneOf(o);
  const left = o.due ? daysBetween(today, o.due) : null;
  let idx = (o.pwin || 0) + BONUS[lane];
  // SBIR/STTR are small-business-only and judged on the innovation, not federal past performance: the best first win
  // for a product company. Education (ED/IES) SBIR fits CloudOneSoftware's learning products, so it ranks higher still.
  const text = `${o.title || ''} ${o.type || ''} ${o.summary || ''} ${o.agency || ''}`.toLowerCase();
  if (/\bsbir\b|\bsttr\b|small business innovation research|small business technology transfer/.test(text)) idx += /education|institute of education sciences|\bies\b/.test(text) ? 15 : 8;
  if (left != null && left < 3) idx -= 25;          // too tight to do well
  else if (left != null && left < 6) idx -= 8;
  return { lane, left, index: Math.max(0, Math.min(100, Math.round(idx))) };
}

export function shortlist(opps: Opportunity[], today: string, n = 12) {
  return opps
    .filter(o => o.scored_at && !o.requires_subcontracting && o.source !== 'Grants.gov' && !['submitted', 'won', 'lost', 'nobid'].includes(o.stage || '') && (!o.due || o.due >= today) && (o.pwin || 0) >= 20)
    .map(o => ({ o, ...firstWinIndex(o, today) }))
    .sort((a, b) => b.index - a.index || (a.left ?? 999) - (b.left ?? 999))
    .slice(0, n);
}

/* ---------- deterministic schedule ---------- */

type Tpl = { id: string; title: string; at: number; owner?: string };
/** `at` is the share of the window between today (0) and the due date (1). Submit is always one day early. */
const TPL: Record<'proposal' | 'cso' | 'rfi', Tpl[]> = {
  proposal: [
    { id: 'gonogo', title: 'Go/no-go decision', at: 0 },
    { id: 'read', title: 'Read the full solicitation and build the compliance matrix', at: 0.04 },
    { id: 'sam', title: 'Confirm SAM registration, reps and certs, and size under the NAICS', at: 0.06 },
    { id: 'questions', title: 'Send questions to the contracting officer', at: 0.18 },
    { id: 'outline', title: 'Outline the response and set win themes', at: 0.25 },
    { id: 'pastperf', title: 'Write past performance and confirm the reference agrees', at: 0.38 },
    { id: 'technical', title: 'Draft the technical volume', at: 0.55 },
    { id: 'price', title: 'Build the price volume', at: 0.66 },
    { id: 'review', title: 'Red-team review against the evaluation criteria', at: 0.8 },
    { id: 'final', title: 'Final compliance check and package', at: 0.9 },
    { id: 'submit', title: 'Submit (one day before the deadline)', at: 1 },
  ],
  cso: [
    { id: 'gonogo', title: 'Go/no-go: does a current area of interest fit?', at: 0 },
    { id: 'read', title: 'Read the CSO and its open areas of interest', at: 0.05 },
    { id: 'sam', title: 'Confirm SAM registration and size status', at: 0.08 },
    { id: 'questions', title: 'Ask the CSO team which areas are funded now', at: 0.2 },
    { id: 'brief', title: 'Write the solution brief (problem, solution, proof, price range)', at: 0.5 },
    { id: 'deck', title: 'Prepare the pitch deck and demo in case you are invited', at: 0.75 },
    { id: 'review', title: 'Review against the stated evaluation factors', at: 0.88 },
    { id: 'submit', title: 'Submit the brief (one day before the deadline)', at: 1 },
  ],
  rfi: [
    { id: 'read', title: 'Read the RFI and note what the agency is unsure about', at: 0 },
    { id: 'sam', title: 'Confirm SAM registration and size status', at: 0.1 },
    { id: 'answer', title: 'Answer every question, plus capabilities statement', at: 0.5 },
    { id: 'setaside', title: 'Ask for a small business set-aside on the follow-on', at: 0.6 },
    { id: 'review', title: 'Review: short, specific, no marketing', at: 0.85 },
    { id: 'submit', title: 'Submit the response (one day before the deadline)', at: 1 },
  ],
};

export function schedule(lane: Lane, due: string | null | undefined, today: string) {
  const tpl = TPL[lane === 'cso' ? 'cso' : lane === 'rfi' ? 'rfi' : 'proposal'];
  const end = due ? addDays(due, -1) : addDays(today, 21);
  const win = Math.max(0, daysBetween(today, end));
  return tpl.map(s => {
    let d = addDays(today, Math.round(s.at * win));
    if (s.id === 'submit') d = end < today ? due || today : end;
    return { id: s.id, title: s.title, due: d, how: [] as string[], done: false };
  });
}

/* ---------- Claude ---------- */

const brief = (o: Opportunity) => ({ id: o.id, title: o.title, number: o.number, agency: o.agency, due: o.due, source: o.source, type: o.type, setAside: o.set_aside, naics: o.naics, value: o.value_estimate, pwin: o.pwin, reasons: o.reasons, gaps: o.gaps, summary: String(o.summary || '').slice(0, 900) });

export function playbookPrompt(profile: unknown, list: ReturnType<typeof shortlist>, today: string) {
  return `You are a federal capture coach for one small software company that has never won a federal prime contract. Today is ${today}.
The company bids as PRIME and performs all the work itself.
COMPANY PROFILE (JSON): ${JSON.stringify(profile)}
SHORTLIST — open bids ranked by a first-win index, each with its lane (JSON): ${JSON.stringify(list.map(x => ({ ...brief(x.o), lane: x.lane, laneName: LANES[x.lane], daysLeft: x.left, index: x.index })))}
Write the company's first-win playbook.
- Rank the lanes worth running now (use only these lane keys: ${Object.keys(LANES).join(', ')}). For each: why it suits this company, 3-5 concrete moves, and the shortlist ids that belong to it.
- Name the gaps that cost points (for example no federal past performance) and a specific fix for each, using only what the profile shows. Never claim a certification, contract, person or number the profile does not show; where a fix needs one, say what to obtain.
- Give a 30/60/90-day plan with dated focus, starting with the nearest deadlines.
- List up to 4 things not to do (traps for first-time primes).
- You may mention the Subcontractor tab once, only as a parallel way to earn federal past performance.
Plain, direct voice, short sentences.
Return JSON: {"headline":"one sentence","focus":["up to 3 shortlist ids to pursue first"],"lanes":[{"lane":"","why":"","moves":[""],"targets":[""]}],"gaps":[{"gap":"","fix":"","effort":"low|medium|high"}],"plan":[{"window":"Next 30 days","dates":"","actions":[""]}],"avoid":[""]}`;
}

export function runbookPrompt(profile: unknown, o: Opportunity, lane: Lane, steps: ReturnType<typeof schedule>, req: any, today: string) {
  return `You are the proposal manager for a small software company bidding as PRIME, self-performing all work, aiming for its first federal award. Today is ${today}.
COMPANY PROFILE (JSON): ${JSON.stringify(profile)}
BID (JSON): ${JSON.stringify({ ...brief(o), lane: LANES[lane] })}
EXTRACTED REQUIREMENTS (may be empty): ${fit('firstwin', req || {}, 40000)}
DATED STEPS ALREADY SCHEDULED (JSON): ${JSON.stringify(steps.map(s => ({ id: s.id, title: s.title, due: s.due })))}
Tailor the runbook to this bid.
- For every step id give 2-3 specific "how" bullets for THIS bid (what to write, check or ask). Use only facts in the bid, requirements and profile; if a fact is missing, say what to find out.
- Up to 3 extra steps this bid needs that the list lacks, each with a date between today and the due date.
- 3 win themes tied to the profile, each with the proof from the profile.
- Questions for the contracting officer (up to 5), only ones the text leaves open.
- Up to 4 risks with a mitigation each.
- The evaluation factors to write to, from the requirements if present, else "confirm in solicitation".
Plain, direct voice, short sentences.
Return JSON: {"how":{"stepId":["..."]},"extra":[{"title":"","due":"YYYY-MM-DD","how":[""]}],"winThemes":[{"theme":"","proof":""}],"questions":[""],"risks":[{"risk":"","mitigation":""}],"evaluation":[""],"summary":"one sentence on how to win this one"}`;
}

/* ---------- storage ---------- */

/** Playbook is one row per workspace; each runbook is its own row, so runbooks built in parallel never overwrite each other. */
async function stateOf(db: Db, ws: string) {
  const [[r], rows] = await Promise.all([
    db.select('first_win', `select=*&workspace_id=eq.${ws}`),
    db.select('first_win_runbooks', `select=opportunity_id,data&workspace_id=eq.${ws}`),
  ]);
  const runbooks: Record<string, any> = {};
  for (const x of rows) runbooks[x.opportunity_id] = x.data;
  return { playbook: r?.playbook || {}, playbook_at: r?.playbook_at || null, runbooks };
}
const save = (db: Db, ws: string, p: object) => db.upsert('first_win', { workspace_id: ws, ...p, updated_at: new Date().toISOString() }, 'workspace_id');
const saveRunbook = (db: Db, ws: string, id: string, data: object) => db.upsert('first_win_runbooks', { workspace_id: ws, opportunity_id: id, data, updated_at: new Date().toISOString() }, 'workspace_id,opportunity_id');

async function openOpps(db: Db, ws: string, today: string) {
  return db.select<Opportunity>('opportunities', `select=*&workspace_id=eq.${ws}&scored_at=not.is.null&or=(due.is.null,due.gte.${today})&limit=1000`);
}

export async function firstWinState(db: Db, ws: string, capacity = 1) {
  const today = ymd(new Date());
  const [opps, st] = await Promise.all([openOpps(db, ws, today), stateOf(db, ws)]);
  const list = shortlist(opps, today).map(x => ({ id: x.o.id, title: x.o.title, agency: x.o.agency, source: x.o.source, due: x.o.due, pwin: x.o.pwin, setAside: x.o.set_aside, type: x.o.type, url: x.o.url, stage: x.o.stage, lane: x.lane, laneName: LANES[x.lane], left: x.left, index: x.index, hasRunbook: !!(st.runbooks || {})[x.o.id] }));
  return { shortlist: list, playbook: st.playbook || {}, playbookAt: st.playbook_at, runbooks: st.runbooks || {}, lanes: LANES, today, scenarios: scenarios(shortlist(opps, today), today, capacity) };
}

export async function buildPlaybook(env: Env, db: Db, ws: string) {
  const today = ymd(new Date());
  const [opps, profile] = await Promise.all([openOpps(db, ws, today), profileOf(db, ws)]);
  const list = shortlist(opps, today);
  if (!list.length) throw new HttpError(400, 'No open bids you can win as prime yet. Run a scan from Discover first.');
  const pb: any = await claudeJSON(env, env.CLAUDE_MODEL_DEEP, playbookPrompt(profile, list, today), 8000);
  const ids = new Set(list.map(x => x.o.id));
  const clean = {
    headline: String(pb.headline || ''),
    focus: (pb.focus || []).map(String).filter((i: string) => ids.has(i)).slice(0, 3),
    lanes: (pb.lanes || []).filter((l: any) => l && (LANES as any)[l.lane]).map((l: any) => ({ lane: l.lane, why: String(l.why || ''), moves: (l.moves || []).map(String).slice(0, 6), targets: (l.targets || []).map(String).filter((i: string) => ids.has(i)) })),
    gaps: (pb.gaps || []).map((g: any) => ({ gap: String(g.gap || ''), fix: String(g.fix || ''), effort: ['low', 'medium', 'high'].includes(g.effort) ? g.effort : 'medium' })).slice(0, 6),
    plan: (pb.plan || []).map((p: any) => ({ window: String(p.window || ''), dates: String(p.dates || ''), actions: (p.actions || []).map(String).slice(0, 6) })).slice(0, 3),
    avoid: (pb.avoid || []).map(String).slice(0, 4),
  };
  if (!clean.focus.length) clean.focus = list.slice(0, 3).map(x => x.o.id);
  await save(db, ws, { playbook: clean, playbook_at: new Date().toISOString() });
  await db.audit(ws, 'first-win', `playbook built from ${list.length} shortlisted bids`);
  return clean;
}

export async function buildRunbook(env: Env, db: Db, ws: string, id: string) {
  const today = ymd(new Date());
  const [[o], profile, [req]] = await Promise.all([
    db.select<Opportunity>('opportunities', `select=*&workspace_id=eq.${ws}&id=eq.${enc(id)}`),
    profileOf(db, ws),
    db.select('requirements', `select=overview,tabs&workspace_id=eq.${ws}&opportunity_id=eq.${enc(id)}`),
  ]);
  if (!o) throw new HttpError(404, 'Bid not found.');
  const lane = laneOf(o);
  const steps = schedule(lane, o.due, today);
  // A known questions deadline beats the template's guess.
  const qd = String(req?.overview?.questionsDue || '').match(/\d{4}-\d{2}-\d{2}/)?.[0];
  if (qd && qd >= today) { const q = steps.find(s => s.id === 'questions'); if (q) q.due = qd; }
  const r: any = await claudeJSON(env, env.CLAUDE_MODEL_DEEP, runbookPrompt(profile, o, lane, steps, req, today), 8000);
  for (const s of steps) s.how = ((r.how || {})[s.id] || []).map(String).slice(0, 3);
  const end = o.due || addDays(today, 21);
  for (const [i, x] of (r.extra || []).slice(0, 3).entries()) {
    const d = /^\d{4}-\d{2}-\d{2}$/.test(x.due) && x.due >= today && x.due <= end ? x.due : addDays(today, 1);
    steps.push({ id: 'extra' + i, title: String(x.title || '').slice(0, 200), due: d, how: (x.how || []).map(String).slice(0, 3), done: false });
  }
  steps.sort((a, b) => a.due.localeCompare(b.due));
  const st = await stateOf(db, ws);
  const old = (st.runbooks || {})[id];
  if (old) for (const s of steps) { const p = old.steps?.find((x: any) => x.id === s.id); if (p?.done) s.done = true; }
  const rb = {
    id, title: o.title, due: o.due, lane, laneName: LANES[lane], steps,
    summary: String(r.summary || ''),
    winThemes: (r.winThemes || []).map((w: any) => ({ theme: String(w.theme || ''), proof: String(w.proof || '') })).slice(0, 3),
    questions: (r.questions || []).map(String).slice(0, 5),
    risks: (r.risks || []).map((x: any) => ({ risk: String(x.risk || ''), mitigation: String(x.mitigation || '') })).slice(0, 4),
    evaluation: (r.evaluation || []).map(String).slice(0, 8),
    hasRequirements: !!req, at: new Date().toISOString(),
  };
  await saveRunbook(db, ws, id, rb);
  await db.audit(ws, 'first-win', `runbook for ${id}: ${steps.length} steps`);
  return rb;
}

/** Coordinator: playbook first, then runbooks for the focus bids, several agents at once. */
export async function buildAll(env: Env, db: Db, ws: string, onlyMissing = false) {
  const pb = await buildPlaybook(env, db, ws);
  const st = await stateOf(db, ws);
  const ids: string[] = pb.focus.filter((i: string) => !onlyMissing || !(st.runbooks || {})[i]);
  const res = await pool<string, unknown>(ids as string[], 3, id => buildRunbook(env, db, ws, id));
  return { playbook: true, runbooks: res.filter(r => r.status === 'fulfilled').length, failed: res.filter(r => r.status === 'rejected').map((r: any) => String(r.reason?.message || r.reason).slice(0, 160)) };
}

export async function setStep(db: Db, ws: string, id: string, step: string, done: boolean) {
  const st = await stateOf(db, ws);
  const rb = (st.runbooks || {})[id];
  if (!rb) throw new HttpError(404, 'No runbook for that bid yet.');
  rb.steps = rb.steps.map((s: any) => s.id === step ? { ...s, done } : s);
  await saveRunbook(db, ws, id, rb);
  await db.update('tasks', `workspace_id=eq.${ws}&opportunity_id=eq.${enc(id)}&title=eq.${enc('Runbook: ' + (rb.steps.find((s: any) => s.id === step)?.title || ''))}`, { done }).catch(() => {});
  return { ok: true };
}

/** Puts a runbook's open steps into Calendar & tasks, replacing earlier runbook tasks for the bid that aren't done. */
export async function runbookToTasks(db: Db, ws: string, id: string, email: string) {
  const st = await stateOf(db, ws);
  const rb = (st.runbooks || {})[id];
  if (!rb) throw new HttpError(404, 'Build the runbook first.');
  await db.call(`/tasks?workspace_id=eq.${ws}&opportunity_id=eq.${enc(id)}&done=is.false&title=like.${enc('Runbook: *')}`, { method: 'DELETE' });
  const rows = rb.steps.filter((s: any) => !s.done).map((s: any) => ({ workspace_id: ws, opportunity_id: id, title: ('Runbook: ' + s.title).slice(0, 300), due: s.due, owner_email: email, kind: s.id === 'submit' ? 'milestone' : 'task' }));
  if (rows.length) await db.insert('tasks', rows);
  await db.audit(ws, 'first-win', `${rows.length} runbook steps added to tasks for ${id}`);
  return { added: rows.length };
}

/* ---------- scenarios: every combination of shortlisted bids ---------- */

/** Rough effort in working days to produce a compliant response, by lane. */
export const EFFORT: Record<Lane, number> = { setaside: 5, open: 6, simplified: 3, state: 5, cso: 3, rfi: 1 };

type Cand = { id: string; title: string; due: string | null; lane: Lane; p: number; effort: number; left: number };

/**
 * Checks every subset of the shortlist (2^n, n ≤ 14). A subset is feasible when, working the bids in
 * deadline order, the effort due by each deadline fits the working days available before it
 * (capacity = effort-days per calendar day). Chance of at least one award = 1 − Π(1 − pWin);
 * RFIs and sources-sought notices produce no award, so they count as positioning, not as a win.
 */
export function scenarios(list: ReturnType<typeof shortlist>, today: string, capacity = 1, max = 14) {
  const C: Cand[] = list.slice(0, max).map(x => ({
    id: x.o.id, title: x.o.title, due: x.o.due || null, lane: x.lane,
    p: x.lane === 'rfi' ? 0 : (x.o.pwin || 0) / 100,
    effort: EFFORT[x.lane],
    left: x.o.due ? Math.max(0, daysBetween(today, x.o.due) - 1) : 60,
  })).sort((a, b) => a.left - b.left);
  const n = C.length; const all: any[] = [];
  for (let m = 1; m < 1 << n; m++) {
    let used = 0, ok = true, miss = 1, effort = 0, slack = Infinity; const ids: number[] = [];
    for (let i = 0; i < n; i++) if (m & (1 << i)) {
      ids.push(i); used += C[i].effort; effort += C[i].effort; miss *= 1 - C[i].p;
      const room = C[i].left * capacity - used; slack = Math.min(slack, room);
      if (room < 0) { ok = false; break; }
    }
    if (!ok) continue;
    const pAny = 1 - miss;
    all.push({ m, ids, pAny, effort, slack, positioning: ids.filter(i => C[i].lane === 'rfi').length });
  }
  const rank = (a: any, b: any) => b.pAny - a.pAny || a.effort - b.effort || b.slack - a.slack;
  all.sort(rank);
  const view = (s: any) => ({
    pAny: Math.round(s.pAny * 1000) / 10, expected: Math.round(s.ids.reduce((t: number, i: number) => t + C[i].p, 0) * 100) / 100,
    effort: s.effort, slack: Math.round(s.slack * 10) / 10, positioning: s.positioning,
    order: s.ids.map((i: number) => ({ id: C[i].id, title: C[i].title, due: C[i].due, lane: C[i].lane, pwin: Math.round(C[i].p * 100), effort: C[i].effort })),
  });
  // Best portfolio for each size (1 bid, 2 bids, …): the frontier between effort and odds.
  const bySize: any[] = [];
  for (let k = 1; k <= n; k++) { const b = all.find(s => s.ids.length === k); if (b) bySize.push({ size: k, ...view(b) }); }
  // Efficient set: no other feasible plan has higher odds for the same or less effort.
  const eff: any[] = []; let bestP = 0;
  for (const s of [...all].sort((a, b) => a.effort - b.effort || b.pAny - a.pAny)) if (s.pAny > bestP + 1e-9) { eff.push(view(s)); bestP = s.pAny; }
  // Bids that can't fit at all even alone.
  const solo = C.filter((c, i) => !all.some(s => s.ids.length === 1 && s.ids[0] === i)).map(c => ({ id: c.id, title: c.title, due: c.due, effort: c.effort, left: c.left }));
  // Sweet spot: keep adding bids along the efficient set while each extra working day buys at least 1.5 points of odds.
  let rec = eff[0] || null;
  for (let i = 1; i < eff.length; i++) { const gain = (eff[i].pAny - eff[i - 1].pAny) / Math.max(1, eff[i].effort - eff[i - 1].effort); if (gain >= 1.5) rec = eff[i]; else break; }
  return {
    recommended: rec, capacity, candidates: C.length, checked: (1 << n) - 1, feasible: all.length,
    best: all[0] ? view(all[0]) : null, top: all.slice(0, 10).map(view), bySize, efficient: eff, cannotFit: solo,
    note: 'Odds assume each bid is decided independently and use the model pWin; treat them as a ranking aid, not a forecast.',
  };
}

/** Builds runbooks for every shortlisted bid (or only those missing one), four at a time. */
export async function buildAllRunbooks(env: Env, db: Db, ws: string, onlyMissing = true) {
  const today = ymd(new Date());
  const [opps, st] = await Promise.all([openOpps(db, ws, today), stateOf(db, ws)]);
  const ids = shortlist(opps, today).map(x => x.o.id).filter(i => !onlyMissing || !st.runbooks[i]);
  const res = await pool<string, unknown>(ids, 4, id => buildRunbook(env, db, ws, id));
  return { built: res.filter(r => r.status === 'fulfilled').length, of: ids.length, failed: res.filter(r => r.status === 'rejected').map((r: any) => String(r.reason?.message || r.reason).slice(0, 160)) };
}
