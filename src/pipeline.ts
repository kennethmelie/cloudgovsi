import { draftGuidance } from './winplan';
import { claudeJSON } from './claude';
import { Db, enc } from './db';
import { markingIn, samAttachments, pdfFromUrl, Attachment } from './sources/attachments';
import { draftPrompt, listingsPrompt, requirementsPrompt, scorePrompt } from './prompts';
import { pageText, snapshot, Snapshot, URLS } from './sources/browser';
import { samDescription, searchSam } from './sources/sam';
import { relevantGrants, searchGrants } from './sources/grants';
import { searchNjstart } from './sources/njstart';
import { GS_KEY, allowed as gsAllowed, searchGovspend, settingsFrom as gsSettings } from './sources/govspend';
import { getSecret } from './tenancy';
import { libraryFor } from './docs';
import { pool, withTimeout } from './agentpool';
import { EMAIL_SOURCES, Env, HttpError, Listing, Opportunity, Source } from './types';
import { record } from './guard';

export const slug = (s: string) => (s || 'x').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'opp';
const isoDate = (s?: string) => (s && /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null);

export async function profileOf(db: Db, ws: string) {
  const rows = await db.select('capture_profiles', `select=data&workspace_id=eq.${ws}`);
  return rows[0]?.data || {};
}

function toOpp(ws: string, source: Source, l: Listing): Opportunity {
  return {
    workspace_id: ws, id: slug(source + '-' + (l.number || l.title)), source,
    title: String(l.title).slice(0, 500), number: l.number || null, agency: l.agency || null,
    due: isoDate(l.due), url: l.url && /^https:\/\//.test(l.url) ? l.url : null,
    summary: l.summary || null, naics: l.naics || null, set_aside: l.setAside || null,
    type: l.type || null, detail: l.detail ? l.detail.slice(0, 200000) : null,
    // Every row in one save carries the same columns, so contacts is always set (an empty list when the notice names none;
    // the column is NOT NULL).
    contacts: l.contacts && l.contacts.length ? l.contacts : [],
  } as Opportunity;
}

/** Contacts from the notice and from the solicitation documents, one entry per person. */
export function mergeContacts(a: any[] = [], b: any[] = []) {
  const by = new Map<string, any>();
  for (const c of [...(a || []), ...(b || [])]) {
    const k = String(c.email || c.name || '').toLowerCase().trim(); if (!k) continue;
    const prev = by.get(k);
    by.set(k, prev ? { ...prev, ...Object.fromEntries(Object.entries(c).filter(([, v]) => v)) } : c);
  }
  return [...by.values()].slice(0, 10);
}

export async function fromPage(env: Env, source: Source, snap: Snapshot): Promise<Listing[]> {
  const items = await claudeJSON<Listing[]>(env, env.CLAUDE_MODEL_FAST, listingsPrompt(snap, source));
  return (Array.isArray(items) ? items : []).filter(i => i && i.title).map(i => {
    let url = i.url && snap.links.some(l => l.h === i.url) ? i.url : '';
    if (!url && source === 'NJSTART' && i.number && /^\d{2}DPP\d{5}$/i.test(i.number.split(/\s/)[0])) url = URLS.njstartBid(i.number.split(/\s/)[0]);
    return { ...i, url };
  });
}

/** Every source is read from its public pages; no sign-in anywhere. */
function samCache(db: Db, ws: string) {
  return {
    async get(key: string) {
      const [c] = await db.select('sam_cache', `select=listings,at&workspace_id=eq.${ws}&key=eq.${enc(key)}`);
      return c && Date.now() - Date.parse(c.at) < 6 * 3600e3 ? c.listings : null;
    },
    async put(key: string, listings: Listing[]) { await db.upsert('sam_cache', [{ workspace_id: ws, key, listings, at: new Date().toISOString() }], 'workspace_id,key'); },
  };
}

async function readListings(env: Env, source: Source, naics: string[], keywords: string, grantKw: string[] = [], db?: Db, ws?: string): Promise<Listing[]> {
  if (source === 'SAM.gov') {
    // SAM.gov's terms forbid scraping its pages: the public API with the workspace's own key is the only way in.
    return searchSam(env, naics, keywords, db && ws ? samCache(db, ws) : undefined);
  }
  if (source === 'NJSTART') {
    // Table read straight from the public page; the hosted browser is only a fallback.
    try { return await searchNjstart(); }
    catch (e) { console.error('njstart direct', String((e as any)?.message || e)); return fromPage(env, source, await snapshot(env, URLS.njstartOpenBids)); }
  }
  if (source === 'Grants.gov') {
    const kws = keywords ? [keywords] : grantKw.length ? grantKw : ['software', 'cybersecurity', 'artificial intelligence', 'cloud computing', 'education technology'];
    return relevantGrants(await searchGrants(kws.slice(0, 6)));
  }
  if (source === 'GovSpend') {
    // Parked until the platform switch is on; then only with the workspace's own GovSpend key.
    if (!ws || !db || !gsAllowed(env, (env as any).__kind || '')) throw new HttpError(400, 'GovSpend is parked until it is approved.');
    const key = await getSecret(env, ws, GS_KEY);
    if (!key) throw new HttpError(400, 'Add your GovSpend API key on the Discover tab.');
    return searchGovspend(key, gsSettings(await profileOf(db, ws)));
  }
  // Public Purchase and IonWave hide bids behind sign-ins, so their bids arrive by email instead (see ingestEmail).
  return [];
}

/** Saves listings for one source: new ones are scored, known ones left alone. */
export async function saveListings(env: Env, db: Db, ws: string, source: Source, listings: Listing[]) {
  const opps = [...new Map(listings.map(l => toOpp(ws, source, l)).map(o => [o.id, o])).values()];
  const ids = opps.map(o => enc(`"${o.id}"`)).join(',');
  const known = ids ? await db.select('opportunities', `select=id,scored_at&workspace_id=eq.${ws}&id=in.(${ids})`) : [];
  const scored = new Set(known.filter((k: any) => k.scored_at).map((k: any) => k.id));
  const fresh = opps.filter(o => !scored.has(o.id));
  if (fresh.length) await scoreAndSave(env, db, ws, fresh);
  return { found: opps.length, fresh: fresh.length };
}

/** One bid-notice email (Public Purchase or IonWave): read every bid in it, score the new ones, log the run. */
export async function ingestEmail(env: Env, db: Db, ws: string, source: Source, subject: string, snap: Snapshot) {
  const [run] = await db.insert('scan_runs', { workspace_id: ws, source, note: ('Email: ' + subject).slice(0, 300) });
  try {
    const r = await saveListings(env, db, ws, source, await fromPage(env, source, snap));
    await db.update('scan_runs', `id=eq.${run.id}`, { finished_at: new Date().toISOString(), found: r.found, new_count: r.fresh, status: 'done' });
    await db.audit(ws, 'email', `${source} email "${subject.slice(0, 120)}": ${r.found} bids, ${r.fresh} new`);
    return r;
  } catch (e: any) {
    await db.update('scan_runs', `id=eq.${run.id}`, { finished_at: new Date().toISOString(), status: 'failed', note: String(e?.message || e).slice(0, 300) });
    throw e;
  }
}

/**
 * SAM.gov is the authority on size: a small business set-aside under a NAICS code where the
 * registration does not show the company as small is ineligible, whatever the model said.
 */
export function sizeRule<T extends Partial<Opportunity>>(row: T, profile: any): T {
  const small: string[] | undefined = profile?.samRegistration?.smallUnder;
  if (!small || !row.naics || !/small business/i.test(String(row.set_aside || '')) || small.includes(String(row.naics))) return row;
  const gap = `Small business set-aside under NAICS ${row.naics}, but SAM.gov does not show the company as small under that code (small under ${small.join(', ') || 'none'}).`;
  return { ...row, set_aside_ok: false, pwin: Math.min(Number(row.pwin) || 0, 5), gaps: [gap, ...((row.gaps as string[]) || []).filter(g => !/SAM\.gov does not show/.test(g))].slice(0, 3) };
}

/** Scores a batch with Claude and writes the results. */
export async function scoreAndSave(env: Env, db: Db, ws: string, opps: Opportunity[]) {
  // The same notice can come back under several NAICS codes; save each one once.
  opps = [...new Map(opps.map(o => [o.id, o])).values()];
  const profile = await profileOf(db, ws);
  // Scoring agents: batches of 8, eight running at once (smaller batches answer faster).
  const batches: Opportunity[][] = [];
  for (let i = 0; i < opps.length; i += 8) batches.push(opps.slice(i, i + 8));
  const done = await pool(batches, 8, async batch => {
    const res = await claudeJSON<any[]>(env, env.CLAUDE_MODEL_FAST, scorePrompt(profile, batch));
    const by = new Map((Array.isArray(res) ? res : []).map(r => [String(r.id), r]));
    const rows = batch.map(o => {
      const r = by.get(o.id);
      // Every row in one save must carry the same columns; unscored rows get empty scores.
      if (!r) return { ...o, pwin: null, requires_subcontracting: null, set_aside_ok: null, reasons: [], gaps: [], scored_at: null };
      const row = {
        ...o,
        pwin: Math.max(0, Math.min(100, Math.round(Number(r.pwin) || 0))),
        requires_subcontracting: !!r.requiresSubcontracting,
        set_aside_ok: r.setAsideOk !== false,
        reasons: (r.reasons || []).map(String).slice(0, 3),
        gaps: (r.gaps || []).map(String).slice(0, 3),
        scored_at: new Date().toISOString(),
      };
      return sizeRule(row, profile);
    });
    await db.upsert('opportunities', rows, 'workspace_id,id');
  });
  const bad = done.filter(d => d.status === 'rejected') as PromiseRejectedResult[];
  if (bad.length === done.length && bad.length) throw bad[0].reason;
  await db.audit(ws, 'score', `${opps.length} opportunities scored`);
}

/** Each source agent gets its own time limit; the slowest one decides the scan time, not the sum. */
const SOURCE_TIMEOUT: Partial<Record<Source, number>> = { 'SAM.gov': 120000, NJSTART: 90000, 'Grants.gov': 90000, GovSpend: 60000 };

/** Coordinator: every source agent starts at once, reads its listings, and hands them to the scoring agents. */
export async function scan(env: Env, db: Db, ws: string, sources: Source[], naics: string[], keywords: string) {
  const t0 = Date.now();
  const report: Record<string, string> = {};
  const prof: any = sources.includes('Grants.gov') ? await profileOf(db, ws) : {};
  const grantKw: string[] = Array.isArray(prof.grantKeywords) ? prof.grantKeywords.map(String).filter(Boolean) : [];
  const agents = sources.filter(source => {
    if (EMAIL_SOURCES.includes(source)) { report[source] = 'Arrives by email; nothing to scan'; return false; }
    if (source === 'Recompete' || source === 'Other') { report[source] = 'Added by link'; return false; }
    if (source === 'GovSpend' && !gsAllowed(env, (env as any).__kind || '')) { report[source] = 'Parked until approved'; return false; }
    return true;
  });
  await Promise.all(agents.map(async source => {
    const s0 = Date.now();
    const [run] = await db.insert('scan_runs', { workspace_id: ws, source });
    try {
      const listings = await withTimeout(source, SOURCE_TIMEOUT[source] || 90000, readListings(env, source, naics, keywords, grantKw, db, ws));
      const r = await saveListings(env, db, ws, source, listings);
      const partial = (listings as any).partial ? ` (${(listings as any).partial})` : '';
      await db.update('scan_runs', `id=eq.${run.id}`, { finished_at: new Date().toISOString(), found: r.found, new_count: r.fresh, status: 'done', note: partial.slice(2, 300) || null });
      await db.audit(ws, 'scan', `${source}: ${r.found} read, ${r.fresh} new`);
      report[source] = `${r.found} read, ${r.fresh} new in ${Math.round((Date.now() - s0) / 1000)}s${partial}`;
    } catch (e: any) {
      const msg = String(e?.message || e).slice(0, 300);
      await db.update('scan_runs', `id=eq.${run.id}`, { finished_at: new Date().toISOString(), status: 'failed', note: msg }).catch(() => {});
      report[source] = 'Failed: ' + msg;
    }
  }));
  report['Total'] = `${agents.length} source agents in parallel, ${Math.round((Date.now() - t0) / 1000)}s`;
  return report;
}

/** Adds one solicitation from a link or pasted text, then scores it. */
export async function addOne(env: Env, db: Db, ws: string, source: Source, url: string, text: string) {
  let snap: Snapshot = { text, links: [] };
  if (!text && url) {
    if (!/^https:\/\//.test(url)) throw new HttpError(400, 'Use an https link.');
    snap = await snapshot(env, url);
  }
  const body = snap.text;
  if (!body) throw new HttpError(400, 'Give a link or paste the text.');
  const items = await claudeJSON<Listing[]>(env, env.CLAUDE_MODEL_FAST, listingsPrompt(snap, source));
  if (!Array.isArray(items) || !items.length) throw new HttpError(422, 'No opportunity found in that text.');
  const opps = items.map(l => toOpp(ws, source, { ...l, url: l.url || url, detail: items.length === 1 ? body : l.detail }));
  await scoreAndSave(env, db, ws, opps);
  return opps.map(o => o.id);
}

async function oppOf(db: Db, ws: string, id: string): Promise<Opportunity> {
  const rows = await db.select<Opportunity>('opportunities', `select=*&workspace_id=eq.${ws}&id=eq.${enc(id)}`);
  if (!rows.length) throw new HttpError(404, 'Opportunity not found.');
  return rows[0];
}

const TAB_KEYS = ['eligibility', 'technical', 'forms', 'pricing', 'pastPerformance', 'personnel', 'submission'];

/** Splits text into parts no longer than `max`, at attachment or paragraph boundaries where possible. */
export function splitText(t: string, max: number): string[] {
  const out: string[] = []; let rest = t;
  while (rest.length > max) {
    let cut = rest.lastIndexOf('\n\n=== ATTACHMENT:', max);
    if (cut < max * 0.5) cut = rest.lastIndexOf('\n\n', max);
    if (cut < max * 0.5) cut = rest.lastIndexOf('\n', max);
    if (cut < max * 0.5) cut = max;
    out.push(rest.slice(0, cut)); rest = rest.slice(cut);
  }
  out.push(rest);
  return out;
}

/** Adds the requirements found in a later part to the first part's, without duplicates. */
export function mergeRequirements(a: any, b: any) {
  const norm = (x: any) => String(x?.text || '').toLowerCase().replace(/\W+/g, ' ').trim();
  for (const k of TAB_KEYS) {
    const seen = new Set((a[k] || []).map(norm));
    a[k] = [...(a[k] || []), ...(b[k] || []).filter((x: any) => { const n = norm(x); if (!n || seen.has(n)) return false; seen.add(n); return true; })];
  }
  const ov = a.overview || {}, bo = b.overview || {};
  for (const [k, v] of Object.entries(bo)) if (v && (ov[k] === undefined || ov[k] === '' || ov[k] === null || (Array.isArray(ov[k]) && !ov[k].length))) ov[k] = v;
  a.overview = ov;
  a.contacts = [...(a.contacts || []), ...(b.contacts || [])];
  return a;
}

export async function extractRequirements(env: Env, db: Db, ws: string, id: string) {
  const o = await oppOf(db, ws, id);
  let detail = o.detail || '';
  if (o.source === 'SAM.gov' && /^https:\/\/api\.sam\.gov\//.test(detail)) detail = await samDescription(env, detail);
  if ((!detail || detail.length < 400) && o.url && o.source !== 'SAM.gov' && !/\.pdf(\?|$)/i.test(o.url)) { try { detail = await pageText(env, o.url); } catch { /* keep summary */ } }
  // The statement of work and instructions are usually in the notice's attachments.
  const none = { files: [] as Attachment[], skipped: [] as string[], controlled: [] as string[] };
  const att = o.source === 'SAM.gov' ? await samAttachments(env, o.url).catch(() => none) : o.url && /\.pdf(\?|$)/i.test(o.url) ? await pdfFromUrl(o.url) : none;
  // A controlled marking in the notice text itself also stops it going to the AI service.
  const textMark = markingIn(detail);
  if (textMark) { att.controlled.push(`solicitation text (${textMark})`); detail = ''; }
  const texts = att.files.filter(f => f.kind === 'text').map(f => `\n\n=== ATTACHMENT: ${f.name} ===\n${f.text}`).join('');
  const pdfs = att.files.filter(f => f.kind === 'pdf').map(f => ({ name: f.name, data: f.data! }));
  const names = att.files.map(f => f.name);
  // Long solicitations are read in parts of up to 140,000 characters and the requirements merged, so nothing past the first part is lost.
  const parts = splitText(detail + texts, 140000);
  if (parts.length > 1) record('requirements:parts', (detail + texts).length, parts.length);
  const profile = await profileOf(db, ws);
  const ask = (text: string, i: number, withPdfs: boolean) => claudeJSON<any>(env, env.CLAUDE_MODEL_DEEP,
    requirementsPrompt(o, parts.length > 1 ? `[PART ${i + 1} OF ${parts.length} of the solicitation text. Extract every requirement in this part; other parts are read separately.]\n${text}` : text, profile, withPdfs ? names : att.files.filter(f => f.kind === 'text').map(f => f.name)), 16000, withPdfs ? pdfs : []);
  let r: any;
  try { r = await ask(parts[0] || '', 0, true); }
  catch (e: any) {
    // A PDF Claude can't take (scanned, protected, too many pages) shouldn't sink the whole package.
    if (!pdfs.length) throw e;
    r = await ask(parts[0] || '', 0, false);
    att.skipped.push(...pdfs.map(p => p.name + ' (Claude could not read this PDF)'));
  }
  for (let i = 1; i < parts.length; i++) r = mergeRequirements(r, await ask(parts[i], i, false));
  r.overview = { ...(r.overview || {}), attachmentsRead: names.filter(n => !att.skipped.some(s => s.startsWith(n))), attachmentsSkipped: att.skipped, controlled: att.controlled };
  if (att.controlled.length) await db.audit(ws, 'controlled', `${id}: ${att.controlled.length} file(s) with controlled markings were not stored or sent to AI: ${att.controlled.join('; ').slice(0, 300)}`);
  const tabs: Record<string, any[]> = {};
  for (const k of TAB_KEYS) {
    tabs[k] = (r[k] || []).map((x: any, i: number) => ({ id: k + i, text: String(x.text || ''), mandatory: x.mandatory !== false, ref: String(x.ref || ''), status: x.met === 'yes' ? 'met' : x.met === 'no' ? 'gap' : 'open' }));
  }
  await db.upsert('requirements', { workspace_id: ws, opportunity_id: id, overview: r.overview || {}, tabs, extracted_at: new Date().toISOString() }, 'workspace_id,opportunity_id');
  const contacts = (Array.isArray(r.contacts) ? r.contacts : []).filter((c: any) => c && (c.name || c.email)).slice(0, 8)
    .map((c: any) => ({ name: String(c.name || ''), title: String(c.title || ''), email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(c.email || '') ? c.email : '', phone: String(c.phone || ''), role: String(c.role || '') }));
  const due = /^\d{4}-\d{2}-\d{2}$/.test(r.overview?.due || '') && !o.due ? { due: r.overview.due } : {};
  await db.update('opportunities', `workspace_id=eq.${ws}&id=eq.${enc(id)}`, { contacts: mergeContacts((o as any).contacts, contacts), ...due });
  if (o.stage === 'new') await db.update('opportunities', `workspace_id=eq.${ws}&id=eq.${enc(id)}`, { stage: 'qualify' });
  await db.audit(ws, 'requirements', id);
}

export async function draft(env: Env, db: Db, ws: string, id: string, answers: Record<string, string>) {
  const o = await oppOf(db, ws, id);
  const [req] = await db.select('requirements', `select=*&workspace_id=eq.${ws}&opportunity_id=eq.${enc(id)}`);
  if (!req) throw new HttpError(409, 'Extract the requirements first.');
  const [prev] = await db.select('drafts', `select=*&workspace_id=eq.${ws}&opportunity_id=eq.${enc(id)}`);
  const guide = draftGuidance(prev?.win_plan);
  const merged = { ...(prev?.answers || {}), ...answers };
  const reqs = Object.entries(req.tabs || {}).flatMap(([k, v]: [string, any]) => v.map((x: any) => ({ tab: k, text: x.text, mandatory: x.mandatory })));
  const existing = (prev?.fields || []).map((f: any) => ({ id: f.id, label: f.label, value: f.value }));
  const r: any = await claudeJSON(env, env.CLAUDE_MODEL_DEEP, draftPrompt(o, req.overview, reqs, await profileOf(db, ws), merged, existing, await libraryFor(db, ws)) + (guide ? '\n' + guide : ''), 16000);
  const fields = (r.fields || []).map((f: any) => ({ id: slug(f.id || f.label), section: String(f.section || 'Other'), label: String(f.label || ''), value: String(f.value || ''), needsInput: !!f.needsInput, question: String(f.question || '') }));
  // Keep the draft being replaced, so a re-draft never loses edits.
  const keep = (prev?.fields || []).length ? { previous_fields: prev.fields, previous_at: new Date().toISOString() } : {};
  await db.upsert('drafts', { workspace_id: ws, opportunity_id: id, fields, answers: merged, drafted_at: new Date().toISOString(), ...keep }, 'workspace_id,opportunity_id');
  if (['new', 'qualify'].includes(o.stage || 'new')) await db.update('opportunities', `workspace_id=eq.${ws}&id=eq.${enc(id)}`, { stage: 'write' });
  await db.audit(ws, 'draft', `${id}: ${fields.length} fields`);
}
