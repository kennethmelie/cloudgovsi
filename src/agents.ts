import { evaluatorPrompt } from './winplan';
import { claudeJSON } from './claude';
import { Db, enc } from './db';
import { profileOf } from './pipeline';
import { signatureRule } from './sub';
import { today } from './prompts';
import { priceStats, recompetes, searchAwards } from './sources/usaspending';
import { HttpError, Opportunity, Env } from './types';
import { fit } from './guard';

const P = (o: Opportunity) => ({ title: o.title, number: o.number, agency: o.agency, due: o.due, source: o.source, type: o.type, setAside: o.set_aside, naics: o.naics, summary: o.summary });
const addDays = (d: string, n: number) => { const t = new Date(d + 'T12:00:00Z'); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };

async function oppOf(db: Db, ws: string, id: string): Promise<Opportunity> {
  const [o] = await db.select<Opportunity>('opportunities', `select=*&workspace_id=eq.${ws}&id=eq.${enc(id)}`);
  if (!o) throw new HttpError(404, 'Opportunity not found.');
  return o;
}
async function reqOf(db: Db, ws: string, id: string) {
  const [r] = await db.select('requirements', `select=overview,tabs&workspace_id=eq.${ws}&opportunity_id=eq.${enc(id)}`);
  return r || null;
}
const patch = (db: Db, ws: string, id: string, p: object) => db.update('opportunities', `workspace_id=eq.${ws}&id=eq.${enc(id)}`, p);

/* ---------- market intelligence: incumbents, competitors, price benchmarks (USAspending) ---------- */

export async function marketIntel(env: Env, db: Db, ws: string, id: string) {
  const o = await oppOf(db, ws, id);
  const profile: any = await profileOf(db, ws);
  const kw = await claudeJSON<{ keywords: string[]; agency: string }>(env, env.CLAUDE_MODEL_FAST,
    `From this opportunity, give 2-3 short search keywords that would find similar past federal contracts, and the awarding top-tier federal agency name as USAspending writes it (e.g. "Department of Veterans Affairs"), or "" if it is not a federal agency.
OPPORTUNITY: ${JSON.stringify(P(o))}
Return JSON: {"keywords":["..."],"agency":""}`);
  const naics = o.naics && /^\d{6}$/.test(o.naics) ? [o.naics] : (profile.naics || []).slice(0, 3);
  let awards = await searchAwards({ naics, keywords: (kw.keywords || []).slice(0, 3), agency: kw.agency || undefined, limit: 50 });
  if (!awards.length && kw.agency) awards = await searchAwards({ naics, keywords: (kw.keywords || []).slice(0, 3), limit: 50 });
  const stats = priceStats(awards);
  const byRecipient = new Map<string, { name: string; total: number; count: number }>();
  for (const a of awards) { const k = a.recipient.toUpperCase(); const e = byRecipient.get(k) || { name: a.recipient, total: 0, count: 0 }; e.total += a.amount; e.count++; byRecipient.set(k, e); }
  const competitors = [...byRecipient.values()].sort((a, b) => b.total - a.total).slice(0, 10);
  const read = awards.length ? await claudeJSON<any>(env, env.CLAUDE_MODEL_FAST,
    `You advise a small company bidding as prime with no subcontractors. Using ONLY these past federal awards, say who the likely incumbent is (if any award clearly matches this scope), what the price range suggests, and what that means for bidding. Never invent names or numbers.
OPPORTUNITY: ${JSON.stringify(P(o))}
AWARDS: ${JSON.stringify(awards.slice(0, 30).map(a => ({ recipient: a.recipient, amount: a.amount, start: a.start, end: a.end, agency: a.agency, sub: a.subAgency, desc: a.description })))}
Return JSON: {"incumbent":"name or empty","incumbentReason":"","priceView":"one or two sentences","implications":["up to 3"]}`) : { incumbent: '', priceView: 'No comparable past awards found on USAspending.', implications: [] };
  const market = { keywords: kw.keywords || [], agency: kw.agency || '', stats, competitors, awards: awards.slice(0, 25), ...read, at: new Date().toISOString(), source: 'USAspending.gov' };
  await patch(db, ws, id, { market });
  await db.audit(ws, 'market', `${id}: ${awards.length} comparable awards`);
  return market;
}

/** Contracts in the company's NAICS codes ending in 3–18 months, offered as early recompete warnings. */
export async function recompeteList(db: Db, ws: string) {
  const profile: any = await profileOf(db, ws);
  const naics: string[] = (profile.naics || []).filter((n: string) => /^\d{6}$/.test(n));
  if (!naics.length) throw new HttpError(400, 'Add NAICS codes to the capture profile first.');
  // USAspending takes several seconds for four pages; award end dates change slowly, so keep the list for 12 hours per NAICS set.
  const key = 'recompetes:' + [...naics].sort().join(',');
  const [c] = await db.select('sam_cache', `select=listings,at&workspace_id=eq.${ws}&key=eq.${encodeURIComponent(key)}`).catch(() => []);
  if (c && Date.now() - Date.parse(c.at) < 12 * 3600e3 && Array.isArray(c.listings)) return c.listings;
  const list = (await recompetes(naics)).sort((a, b) => a.end.localeCompare(b.end)).slice(0, 150);
  await db.upsert('sam_cache', [{ workspace_id: ws, key, listings: list, at: new Date().toISOString() }], 'workspace_id,key').catch(() => {});
  return list;
}

/** Tracks a recompete as a pursuit on the board (source "Recompete"). */
export async function trackRecompete(env: Env, db: Db, ws: string, a: any) {
  const id = ('recompete-' + String(a.awardId || a.recipient).toLowerCase().replace(/[^a-z0-9]+/g, '-')).slice(0, 60);
  await db.upsert('opportunities', {
    workspace_id: ws, id, source: 'Recompete', title: `Recompete: ${String(a.description || a.awardId).slice(0, 200)}`,
    number: String(a.awardId || ''), agency: [a.agency, a.subAgency].filter(Boolean).join(' / '), due: /^\d{4}-\d{2}-\d{2}/.test(a.end) ? a.end.slice(0, 10) : null,
    url: /^https:\/\/www\.usaspending\.gov\//.test(a.url) ? a.url : null,
    summary: `Incumbent ${a.recipient}, ${a.amount ? '$' + Math.round(a.amount).toLocaleString('en-US') : 'value unknown'}, period ends ${a.end}. Watch for the follow-on solicitation.`,
    type: 'Recompete forecast', stage: 'new',
    // The incumbent and its current contract, so Market intel, pricing and go / no-go start from them.
    market: {
      incumbent: String(a.recipient || '').slice(0, 200), incumbentValue: Number(a.amount) || 0, periodEnds: String(a.end || '').slice(0, 10),
      priceView: a.amount ? `The incumbent's current contract is $${Math.round(a.amount).toLocaleString('en-US')}, ending ${String(a.end).slice(0, 10)}. Run Market intel for comparable awards.` : '',
      stats: null, competitors: [], awards: [], at: new Date().toISOString(), source: 'USAspending.gov',
    },
  }, 'workspace_id,id');
  await db.audit(ws, 'recompete', `tracked ${id}`);
  return id;
}

/* ---------- go / no-go ---------- */

/** What we wrote down after earlier losses, same agency first, for the next go / no-go. */
async function lessonsOf(db: Db, ws: string, agency: string) {
  const rows = await db.select('opportunities', `select=title,agency,outcome_reason,award_amount,awardee,debrief&workspace_id=eq.${ws}&stage=eq.lost&debrief=not.is.null&order=updated_at.desc&limit=25`);
  const top = String(agency || '').split('.')[0].trim().toLowerCase();
  return rows.filter((r: any) => r.debrief?.lessons && Object.values(r.debrief.lessons).some(Boolean))
    .sort((a: any, b: any) => Number(String(b.agency || '').toLowerCase().startsWith(top)) - Number(String(a.agency || '').toLowerCase().startsWith(top)))
    .slice(0, 8).map((r: any) => ({ bid: r.title, agency: r.agency, why: r.outcome_reason, winner: r.awardee, winningPrice: r.award_amount, ...r.debrief.lessons }));
}

export async function goNoGo(env: Env, db: Db, ws: string, id: string) {
  const o = await oppOf(db, ws, id);
  const req = await reqOf(db, ws, id);
  const r = await claudeJSON<any>(env, env.CLAUDE_MODEL_DEEP,
    `Run a bid/no-bid review for this company as PRIME with NO subcontractors. Today is ${today()}.
Score each criterion 1-5 (5 best) with a one-line reason, grounded only in the data below. Unknown counts against.
Criteria and weights: capability fit 20, past performance relevance 15, customer knowledge 10, competition and incumbent 15, price competitiveness 10, capacity to self-perform 15, time to respond 5, strategic value 5, risk 5.
OPPORTUNITY: ${JSON.stringify(P(o))}
pWin: ${o.pwin ?? 'not scored'}; needs subcontractors: ${o.requires_subcontracting ?? 'unknown'}
REQUIREMENTS: ${fit('agents', req?.tabs || {}, 60000)}
MARKET: ${fit('agents', (o as any).market || {}, 16000)}
PROFILE: ${JSON.stringify(await profileOf(db, ws))}
LESSONS FROM OUR PAST LOSSES (weigh the ones with this agency most): ${fit('agents', await lessonsOf(db, ws, (o as any).agency), 12000)}
Return JSON: {"criteria":[{"name":"","weight":0,"score":1,"reason":""}],"recommendation":"go|conditional|nogo","conditions":["what must be true to bid, for conditional"],"summary":"two sentences"}`, 6000);
  const crit = Array.isArray(r.criteria) ? r.criteria : [];
  const wsum = crit.reduce((s: number, c: any) => s + (Number(c.weight) || 0), 0) || 1;
  const score = Math.round(crit.reduce((s: number, c: any) => s + (Number(c.weight) || 0) * ((Number(c.score) || 1) - 1) / 4, 0) / wsum * 100);
  const decision = ['go', 'conditional', 'nogo'].includes(r.recommendation) ? r.recommendation : score >= 70 ? 'go' : score >= 50 ? 'conditional' : 'nogo';
  await patch(db, ws, id, { go_decision: decision, go_score: score, go_detail: { criteria: crit, conditions: r.conditions || [], summary: r.summary || '', at: new Date().toISOString() } });
  await db.audit(ws, 'go-no-go', `${id}: ${decision} ${score}`);
  return { decision, score };
}

/* ---------- capture plan + backward deadline planner ---------- */

export async function capturePlan(env: Env, db: Db, ws: string, id: string, owner: string) {
  const o = await oppOf(db, ws, id);
  const req = await reqOf(db, ws, id);
  const due = o.due || req?.overview?.due || '';
  const r = await claudeJSON<any>(env, env.CLAUDE_MODEL_DEEP,
    `Write a capture plan for this company bidding as PRIME with NO subcontractors. Today is ${today()}. Ground every point in the data; do not invent customer facts.
OPPORTUNITY: ${JSON.stringify(P(o))}
OVERVIEW: ${JSON.stringify(req?.overview || {})}
REQUIREMENTS: ${fit('agents', req?.tabs || {}, 50000)}
MARKET: ${fit('agents', (o as any).market || {}, 12000)}
PROFILE: ${JSON.stringify(await profileOf(db, ws))}
Return JSON: {"winThemes":["3-5"],"discriminators":["3-5"],"customerHotButtons":["inferred from the solicitation"],"ghosting":["how to contrast with likely competitors"],"risks":[{"risk":"","mitigation":""}],"actions":["next actions"]}`, 6000);
  // Backward planner: milestones counted back from the due date, skipping any already past.
  const steps: [string, number][] = [['Bid/no-bid decision', -21], ['Questions to the contracting officer', -18], ['Outline and compliance matrix final', -16], ['Pink team review (first draft)', -12], ['Pricing complete', -9], ['Red team review', -7], ['Gold team / final sign-off', -3], ['Submit on the portal (you press submit)', -1]];
  const tasks = due && /^\d{4}-\d{2}-\d{2}$/.test(due)
    ? steps.map(([t, d]) => ({ title: t, due: addDays(due, d) })).filter(t => t.due >= today())
    : [];
  const actions = (r.actions || []).slice(0, 6).map((a: string) => ({ title: String(a).slice(0, 200), due: null }));
  const rows = [...tasks.map(t => ({ ...t, kind: 'milestone' })), ...actions.map((t: any) => ({ ...t, kind: 'task' }))]
    .map(t => ({ workspace_id: ws, opportunity_id: id, owner_email: owner, ...t }));
  await db.update('tasks', `workspace_id=eq.${ws}&opportunity_id=eq.${enc(id)}&kind=eq.milestone&done=eq.false`, { done: true });
  if (rows.length) await db.insert('tasks', rows);
  await patch(db, ws, id, { capture_plan: { ...r, at: new Date().toISOString() } });
  await db.audit(ws, 'capture-plan', `${id}: ${tasks.length} milestones, ${actions.length} actions`);
  return { milestones: tasks.length };
}

/* ---------- executive briefing ---------- */

export async function briefing(env: Env, db: Db, ws: string, id: string) {
  const o = await oppOf(db, ws, id);
  const req = await reqOf(db, ws, id);
  const r = await claudeJSON<{ brief: string }>(env, env.CLAUDE_MODEL_FAST,
    `Write a one-page executive briefing on this opportunity for the company's CEO, in plain short sentences. Sections: What it is; Why we can win as prime; What could stop us; Key dates; Decision needed. Use only the data. Markdown, under 350 words.
DATA: ${JSON.stringify({ ...P(o), pwin: o.pwin, reasons: o.reasons, gaps: o.gaps, go: (o as any).go_decision, goScore: (o as any).go_score, overview: req?.overview, market: (o as any).market ? { incumbent: (o as any).market.incumbent, priceView: (o as any).market.priceView } : null })}
Return JSON: {"brief":"markdown"}`);
  await patch(db, ws, id, { brief: String(r.brief || '').slice(0, 8000) });
  await db.audit(ws, 'briefing', id);
}

/* ---------- proposal risk review (red team) ---------- */

export async function riskReview(env: Env, db: Db, ws: string, id: string) {
  const o = await oppOf(db, ws, id);
  const req = await reqOf(db, ws, id);
  const [d] = await db.select('drafts', `select=fields&workspace_id=eq.${ws}&opportunity_id=eq.${enc(id)}`);
  if (!d?.fields?.length) throw new HttpError(409, 'Have Claude fill the application first.');
  const [w] = await db.select('drafts', `select=win_plan&workspace_id=eq.${ws}&opportunity_id=eq.${enc(id)}`);
  const r = await claudeJSON<any>(env, env.CLAUDE_MODEL_DEEP,
    evaluatorPrompt(P(o), req?.tabs || {}, w?.win_plan || null, d.fields.map((f: any) => ({ id: f.id, section: f.section, label: f.label, value: String(f.value).slice(0, 30000), needsInput: f.needsInput }))), 10000);
  const review = { ...r, at: new Date().toISOString() };
  await db.update('drafts', `workspace_id=eq.${ws}&opportunity_id=eq.${enc(id)}`, { review });
  await db.audit(ws, 'risk-review', `${id}: risk ${r.riskScore}`);
  return review;
}

/* ---------- contracting officer outreach (draft only; a person sends it) ---------- */

export async function outreachDraft(env: Env, db: Db, ws: string, id: string, purpose: string) {
  const o = await oppOf(db, ws, id);
  const req = await reqOf(db, ws, id);
  const contacts = (o as any).contacts || [];
  return claudeJSON<any>(env, env.CLAUDE_MODEL_FAST,
    `Draft a short email from the company to the designated government contact for this solicitation. Purpose: ${purpose || 'clarifying questions'}.
Rules: write in plain, direct, short sentences. Respect procurement rules: write only to the contact named for questions, only about the solicitation, before any questions deadline, no requests for inside information, no gifts or meetings with evaluators. If the questions deadline has passed (today is ${today()}), say so in "warning".
OPPORTUNITY: ${JSON.stringify(P(o))}
OVERVIEW: ${JSON.stringify(req?.overview || {})}
CONTACTS: ${JSON.stringify(contacts)}
PROFILE CONTACT: ${JSON.stringify((await profileOf(db, ws) as any).contact || '')}
${signatureRule(await profileOf(db, ws))}
Return JSON: {"to":"email or empty","subject":"","body":"","warning":""}`);
}

/* ---------- amendment watch ---------- */

export async function sha256(t: string) {
  const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t));
  return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
}

/** Compares a pursuit's current page with what was stored; when it changed, Claude summarises the amendment. */
export async function checkAmendment(env: Env, db: Db, ws: string, o: Opportunity, current: string) {
  const norm = current.replace(/\s+/g, ' ').trim();
  if (norm.length < 200) return null;
  const hash = await sha256(norm);
  const prev = (o as any).detail_hash as string | null;
  if (!prev) { await patch(db, ws, o.id, { detail_hash: hash, detail: norm.slice(0, 200000) }); return null; }
  if (prev === hash) return null;
  const r = await claudeJSON<any>(env, env.CLAUDE_MODEL_FAST,
    `A tracked solicitation page changed. Compare BEFORE and AFTER and summarise what changed that matters to a bidder (due date, scope, requirements, forms, Q&A, attachments). If nothing material changed (only page chrome or counters), set "material": false.
BEFORE: ${fit('agents:text', String(o.detail || ''), 60000)}
AFTER: ${fit('agents:text', norm, 60000)}
Return JSON: {"material":true,"summary":"two or three sentences","impact":"what the bidder must do now","newDue":"YYYY-MM-DD or empty"}`);
  const p: any = { detail_hash: hash, detail: norm.slice(0, 200000) };
  if (r.material) {
    p.amended_at = new Date().toISOString();
    if (/^\d{4}-\d{2}-\d{2}$/.test(r.newDue || '')) p.due = r.newDue;
    await db.insert('amendments', { workspace_id: ws, opportunity_id: o.id, summary: String(r.summary || '').slice(0, 2000), impact: String(r.impact || '').slice(0, 1000) });
    await db.audit(ws, 'amendment', `${o.id}: ${String(r.summary || '').slice(0, 200)}`);
  }
  await patch(db, ws, o.id, p);
  return r.material ? r : null;
}
