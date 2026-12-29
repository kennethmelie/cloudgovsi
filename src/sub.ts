import { pool } from './agentpool';
import { claudeJSON } from './claude';
import { Db, enc } from './db';
import { profileOf, slug } from './pipeline';
import { relationship } from './apex';
import { vaultState } from './vault';
import { today } from './prompts';
import { Snapshot } from './sources/browser';
import { searchAwards } from './sources/usaspending';
import { Env, HttpError, Opportunity } from './types';
import { fit } from './guard';

/**
 * Subcontractor tab. CloudGovSI scores everything as prime first; this module looks at the
 * other side: bids the company can't win alone, primes' own subcontracting notices on SBA SUBNet,
 * and the primes worth teaming with. Outreach is drafted only; a person sends it.
 */

export const SUBNET = (page: number) =>
  `https://legacy.sba.gov/federal-contracting/contracting-guide/prime-subcontracting/subcontracting-opportunities${page ? '?page=' + page : ''}`;
const isoDate = (s?: string) => {
  if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  return m ? `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}` : null;
};
const clamp = (n: any) => Math.max(0, Math.min(100, Math.round(Number(n) || 0)));
const strs = (a: any, n = 3) => (Array.isArray(a) ? a : []).map(String).filter(Boolean).slice(0, n);
const httpsOrNull = (u: any) => (typeof u === 'string' && /^https:\/\//.test(u) ? u : null);
const emailOrNull = (e: any) => (typeof e === 'string' && /^[^\s@<>]+@[^\s@<>]+\.[a-z]{2,}$/i.test(e) ? e : null);

/* ---------- 1. bids we can't win as prime, re-scored as a subcontractor ---------- */

/** Candidates: scored bids that need subcontractors or fall below the prime bar, still open. */
export async function subCandidates(db: Db, ws: string, bar = 70): Promise<Opportunity[]> {
  const t = today();
  const rows = await db.select<Opportunity>('opportunities',
    `select=id,source,title,number,agency,due,naics,set_aside,type,summary,pwin,requires_subcontracting,gaps,market,stage,sub&workspace_id=eq.${ws}&scored_at=not.is.null&source=neq.Grants.gov&and=(or(requires_subcontracting.eq.true,pwin.lt.${bar}),or(due.is.null,due.gte.${t}))&stage=not.in.(submitted,won,lost)&limit=200`);
  return rows;
}

export function subScorePrompt(profile: unknown, list: Opportunity[]) {
  return `You advise a small software company on teaming. Today is ${today()}.
COMPANY PROFILE (JSON): ${JSON.stringify(profile)}
These bids scored low for the company AS PRIME, usually because they need work it doesn't do itself.
BIDS (JSON): ${JSON.stringify(list.map(o => ({ id: o.id, title: o.title, agency: o.agency, due: o.due, naics: o.naics, setAside: o.set_aside, type: o.type, summary: String(o.summary || '').slice(0, 1200), primeGaps: o.gaps, likelyPrimes: ((o as any).market?.competitors || []).slice(0, 5).map((c: any) => c.name) })))}
For each bid, score subPwin: the probability (0-100) that the company wins a SUBCONTRACT on it by joining a prime's team, doing only the part that fits its capabilities.
- role: the specific scope it would self-perform as a sub (one short phrase), or "" if no part fits.
- share: rough share of the work in percent that role represents.
- primeType: the kind of prime that would lead it (e.g. "construction general contractor", "large IT integrator").
- likelyPrimes: names ONLY from likelyPrimes in the input; never invent a company.
- If no part of the work fits the company, subPwin is at most 10.
- Be conservative; never inflate.
Return a JSON array: [{"id":"...","subPwin":0,"role":"","share":0,"primeType":"","likelyPrimes":[],"reasons":["up to 3"],"gaps":["up to 3"]}]`;
}

export async function scoreSubs(env: Env, db: Db, ws: string, ids?: string[], onlyNew = false) {
  const profile = await profileOf(db, ws);
  let list = await subCandidates(db, ws);
  if (ids?.length) { const want = new Set(ids); list = list.filter(o => want.has(o.id)); }
  if (onlyNew) list = list.filter(o => !(o as any).sub?.at);
  let n = 0;
  const batches: Opportunity[][] = [];
  for (let i = 0; i < list.length; i += 10) batches.push(list.slice(i, i + 10));
  await pool(batches, 6, async batch => {
    const res = await claudeJSON<any[]>(env, env.CLAUDE_MODEL_FAST, subScorePrompt(profile, batch));
    const by = new Map((Array.isArray(res) ? res : []).map(r => [String(r.id), r]));
    for (const o of batch) {
      const r = by.get(o.id);
      if (!r) continue;
      const allowed = new Set(((o as any).market?.competitors || []).map((c: any) => String(c.name).toUpperCase()));
      const sub = {
        pwin: clamp(r.subPwin), role: String(r.role || '').slice(0, 200), share: clamp(r.share),
        primeType: String(r.primeType || '').slice(0, 120),
        likelyPrimes: strs(r.likelyPrimes, 5).filter(p => allowed.has(p.toUpperCase())),
        reasons: strs(r.reasons), gaps: strs(r.gaps), at: new Date().toISOString(),
      };
      await db.update('opportunities', `workspace_id=eq.${ws}&id=eq.${enc(o.id)}`, { sub });
      n++;
    }
  });
  await db.audit(ws, 'sub-score', `${n} bids scored as subcontractor`);
  return { scored: n, candidates: list.length };
}

/* ---------- 2. subcontracting notices from SBA SUBNet (public, no login) ---------- */

const txt = (h: string) => h.replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&nbsp;/g, ' ').replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim();
const cell = (row: string, field: string) => (row.match(new RegExp('<td\\b[^>]*views-field-' + field + '[^>]*>([\\s\\S]*?)<\\/td>', 'i')) || [])[1] || '';

/**
 * SBA's SUBNet listing (now on legacy.sba.gov) is a server-rendered table, ten rows a page:
 * title link, posting business, description, closing date, start date, place, NAICS, point of contact.
 * Read it directly; no browser and no Claude call.
 */
export function parseSubnet(html: string, base = 'https://legacy.sba.gov'): any[] {
  const out: any[] = [];
  for (const m of html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const row = m[1];
    const t = cell(row, 'title');
    if (!t) continue;
    const titleA = t.match(/class="subnet_title"[^>]*>\s*<a\b[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/i);
    const title = txt(titleA ? titleA[2] : (t.match(/class="subnet_title"[^>]*>([\s\S]*?)<\/span>/i) || [, ''])[1]);
    if (!title) continue;
    let url: string | null = null;
    try { url = titleA && titleA[1] ? new URL(titleA[1].replace(/&amp;/g, '&'), base).href : null; } catch { url = null; }
    const prime = txt((t.match(/class="subnet_business_name"[^>]*>([\s\S]*?)<\/span>/i) || [, ''])[1]);
    const description = txt(t.replace(/<span[^>]*class="subnet_(title|business_name)"[\s\S]*?<\/span>/gi, ''));
    const poc = cell(row, 'nothing');
    const mail = poc.match(/href="mailto:([^"?]+)/i);
    const naicsCell = txt(cell(row, 'field-subnet-naics'));
    out.push({
      title, prime: prime || null, description: description || null,
      naics: (naicsCell.match(/\b\d{6}\b/) || [null])[0], naicsName: naicsCell.replace(/^\d{6}:?\s*/, '') || null,
      place: txt(cell(row, 'field-subnet-place-performance')) || null,
      closes: txt(cell(row, 'field-subnet-closing-timestamp')), starts: txt(cell(row, 'field-subnet-start-date')),
      contact: txt((poc.match(/<a\b[^>]*mailto:[^>]*>([\s\S]*?)<\/a>/i) || [, ''])[1]) || txt(poc).split(' ').slice(0, 3).join(' ') || null,
      contactEmail: mail ? decodeURIComponent(mail[1]) : '',
      url: url && /^https:\/\//.test(url) ? url : null,
    });
  }
  return out;
}

/** Sectors a software and IT firm could subcontract in; others are scored low without a Claude call. */
const IT_SECTOR = /^(5112|5132|518|519|5415|5416|5417|5419|6114|6115|6116|6117)/;


export function subnetPrompt(snap: Snapshot) {
  return `Below is text read from the public SBA SUBNet page, where prime contractors post subcontracting opportunities, then the links on the page. List every opportunity that actually appears in the text. Never invent one; skip navigation.
For "url", copy an exact link from LINKS that belongs to that listing (its title, or a "learn more" link in its description). Leave it empty if none; never build a link.
For "contactEmail", copy an email address only if it appears in that listing's text.
Return a JSON array: [{"title":"","prime":"business name","description":"one or two sentences","naics":"6-digit code","place":"","closes":"M/D/YYYY or YYYY-MM-DD or empty","starts":"","contact":"point of contact name","contactEmail":"","url":""}]. Empty array if none.
TEXT:
${fit('sub:text', snap.text, 140000)}
LINKS (text → url):
${snap.links.map(l => l.t + ' → ' + l.h).join('\n').slice(0, 20000)}`;
}

export function noticeScorePrompt(profile: unknown, list: any[]) {
  return `You advise a small software company on subcontracting. Today is ${today()}.
COMPANY PROFILE (JSON): ${JSON.stringify(profile)}
Prime contractors posted these subcontracting opportunities (JSON): ${JSON.stringify(list.map(n => ({ id: n.id, title: n.title, prime: n.prime, naics: n.naics, place: n.place, closes: n.closes, description: String(n.description || '').slice(0, 800) })))}
For each, score subPwin (0-100): the chance the company wins this subcontract doing the work itself. Closed ones get 0. Work outside its capabilities (construction, trades, medical, goods) gets at most 10.
Return a JSON array: [{"id":"...","subPwin":0,"role":"the scope it would do, or empty","reasons":["up to 2"],"gaps":["up to 2"]}]`;
}

export async function scanSubnet(env: Env, db: Db, ws: string, pages = 12) {
  const found: any[] = [];
  // Page agents: every SUBNet page is fetched and parsed at the same time.
  const pagesRead = await pool(Array.from({ length: pages }, (_, p) => p), pages, async p => {
    const r = await fetch(SUBNET(p), { headers: { 'user-agent': 'Mozilla/5.0 (compatible; CloudGovSI/1.0; +https://cloudgovsi.com)', accept: 'text/html' }, signal: AbortSignal.timeout(30000) });
    if (!r.ok) throw new HttpError(502, `SBA SUBNet page ${p + 1} answered ${r.status}`);
    return parseSubnet(await r.text());
  });
  const okPages = pagesRead.filter(r => r.status === 'fulfilled') as PromiseFulfilledResult<any[]>[];
  if (!okPages.length) throw (pagesRead[0] as PromiseRejectedResult).reason;
  for (const { value: list } of okPages) {
    for (const i of list) {
      found.push({
        workspace_id: ws, id: slug('subnet-' + (i.prime || '') + '-' + i.title),
        title: String(i.title).slice(0, 300), prime: i.prime ? String(i.prime).slice(0, 200) : null,
        description: i.description ? String(i.description).slice(0, 1500) : null, naics: i.naics,
        place: i.place ? String(i.place).slice(0, 120) : null, closes: isoDate(i.closes), starts: isoDate(i.starts),
        contact: i.contact ? String(i.contact).slice(0, 160) : null, contact_email: emailOrNull(i.contactEmail), url: i.url, source: 'SBA SUBNet',
        sub_pwin: null, role: null, reasons: [], gaps: [], scored_at: null,
      });
    }
  }
  const uniq = [...new Map(found.map(n => [n.id, n])).values()];
  const ids = uniq.map(n => enc(`"${n.id}"`)).join(',');
  const known = ids ? await db.select('sub_notices', `select=id,scored_at&workspace_id=eq.${ws}&id=in.(${ids})`) : [];
  const scored = new Set(known.filter((k: any) => k.scored_at).map((k: any) => k.id));
  const fresh = uniq.filter(n => !scored.has(n.id));
  const profile = await profileOf(db, ws);
  const t = today();
  for (const n of fresh) {
    if (n.closes && n.closes < t) Object.assign(n, { sub_pwin: 0, reasons: ['Closed'], scored_at: new Date().toISOString() });
    else if (n.naics && !IT_SECTOR.test(n.naics)) Object.assign(n, { sub_pwin: 3, reasons: [`NAICS ${n.naics} is outside software and IT work`], scored_at: new Date().toISOString() });
  }
  const toScore = fresh.filter(n => !n.scored_at);
  const nb: any[][] = [];
  for (let i = 0; i < toScore.length; i += 15) nb.push(toScore.slice(i, i + 15));
  await pool(nb, 6, async batch => {
    const res = await claudeJSON<any[]>(env, env.CLAUDE_MODEL_FAST, noticeScorePrompt(profile, batch));
    const by = new Map((Array.isArray(res) ? res : []).map(r => [String(r.id), r]));
    for (const n of batch) {
      const r = by.get(n.id);
      if (r) Object.assign(n, { sub_pwin: clamp(r.subPwin), role: String(r.role || '').slice(0, 200) || null, reasons: strs(r.reasons, 2), gaps: strs(r.gaps, 2), scored_at: new Date().toISOString() });
    }
  });
  if (fresh.length) await db.upsert('sub_notices', fresh, 'workspace_id,id');
  await db.audit(ws, 'subnet', `SBA SUBNet: ${uniq.length} notices read, ${fresh.length} new`);
  return { read: uniq.length, fresh: fresh.length };
}

/* ---------- 3. primes to team with (USAspending, public) ---------- */

/** Groups award recipients in the company's NAICS codes, plus likely primes on its sub candidates. */
export function groupPrimes(awards: { recipient: string; amount: number; agency: string; awardId: string; description: string; url: string; end: string }[], naics: string[]) {
  const m = new Map<string, any>();
  for (const a of awards) {
    if (!a.recipient) continue;
    const k = a.recipient.toUpperCase().replace(/[.,]/g, '').replace(/\s+(INC|LLC|CORP|CORPORATION|CO|LTD|LP|LLP)$/, '').trim();
    const e = m.get(k) || { name: a.recipient, total: 0, awards: 0, agencies: new Set<string>(), examples: [] as any[] };
    e.total += a.amount || 0; e.awards++;
    if (a.agency) e.agencies.add(a.agency);
    if (e.examples.length < 3) e.examples.push({ awardId: a.awardId, amount: a.amount, end: a.end, description: a.description.slice(0, 200), url: a.url });
    m.set(k, e);
  }
  return [...m.values()].sort((a, b) => b.total - a.total).map(e => ({ ...e, agencies: [...e.agencies].slice(0, 5), naics }));
}

export async function buildPrimes(env: Env, db: Db, ws: string) {
  const profile: any = await profileOf(db, ws);
  const naics: string[] = (profile.naics || []).filter((n: string) => /^\d{6}$/.test(n)).slice(0, 5);
  if (!naics.length) throw new HttpError(400, 'Add NAICS codes to the capture profile first.');
  const awards: any[] = [];
  for (let page = 1; page <= 2; page++) {
    const batch = await searchAwards({ naics, years: 3, limit: 100, page });
    awards.push(...batch);
    if (batch.length < 100) break;
  }
  const grouped = groupPrimes(awards, naics).slice(0, 30);
  // Link primes to the bids where market intel named them.
  const cands = await subCandidates(db, ws);
  for (const g of grouped) {
    const up = g.name.toUpperCase();
    g.linked_bids = cands.filter(o => ((o as any).market?.competitors || []).some((c: any) => String(c.name).toUpperCase() === up)).map(o => ({ id: o.id, title: o.title })).slice(0, 5);
  }
  const fit = grouped.length ? await claudeJSON<any[]>(env, env.CLAUDE_MODEL_FAST,
    `You advise a small software company looking for primes to join as a subcontractor.
COMPANY PROFILE (JSON): ${JSON.stringify({ capabilities: profile.capabilities, naics: profile.naics, sizeStatus: profile.sizeStatus, certifications: profile.certifications, pastPerformance: String(profile.pastPerformance || '').slice(0, 1500) })}
PRIMES, from federal awards in the company's NAICS codes over 3 years (JSON): ${JSON.stringify(grouped.map(g => ({ name: g.name, total: Math.round(g.total), awards: g.awards, agencies: g.agencies, examples: g.examples.map((x: any) => x.description) })))}
For each prime, score fit (0-100): how good a teaming partner it is for this company as a sub (large primes with small-business subcontracting goals in its NAICS score higher; direct small competitors score lower). Say why in one sentence. Use only the data given.
Return a JSON array: [{"name":"exactly as given","fit":0,"why":""}]`) : [];
  const fitBy = new Map((Array.isArray(fit) ? fit : []).map(f => [String(f.name).toUpperCase(), f]));
  const rows = grouped.map(g => {
    const f: any = fitBy.get(g.name.toUpperCase()) || {};
    return { workspace_id: ws, id: slug(g.name), name: g.name.slice(0, 200), total: Math.round(g.total), awards: g.awards, agencies: g.agencies, naics: g.naics, examples: g.examples, linked_bids: g.linked_bids, fit: f.fit == null ? null : clamp(f.fit), why: String(f.why || '').slice(0, 300) || null, updated_at: new Date().toISOString() };
  });
  // Keep status, contacts and drafts the team already set on known primes.
  if (rows.length) await db.upsert('teaming_primes', rows, 'workspace_id,id');
  await db.audit(ws, 'primes', `${rows.length} primes from ${awards.length} USAspending awards`);
  return { primes: rows.length, awards: awards.length };
}

/* ---------- 4. teaming outreach (draft only) ---------- */

/** What a prime wants to see before taking on a subcontractor, from the profile, the APEX record and the vault. */
export async function readyToSub(db: Db, ws: string) {
  const [profile, rel, vault] = await Promise.all([profileOf(db, ws), relationship(db, ws).catch(() => ({})), vaultState(db, ws).catch(() => ({ slots: [] }))]) as [any, any, any];
  const slot = (id: string) => (vault.slots || []).find((s: any) => s.id === id);
  const onFile = (id: string) => ['on_file', 'expiring'].includes(slot(id)?.status);
  const r = profile.subReady || {};
  const facts = {
    uei: profile.uei || null, cage: profile.cage || null, naics: profile.naics || [], sizeStatus: profile.sizeStatus || null, certifications: profile.certifications || [],
    sprsScore: rel.sprsScore ?? null, sprsDate: rel.sprsDate || null, cmmcTarget: rel.cmmcTarget || null, far52204_21: !!rel.far52204_21,
    capabilityStatement: onFile('capability'), insurance: onFile('insurance'), samPrintout: onFile('sam_entity'),
    accounting: r.accounting || null, auditReady: r.auditReady || null, timekeeping: r.timekeeping || null, invoicing: r.invoicing || null,
    cyber7012: r.cyber7012 || null, insuranceLimits: r.insuranceLimits || null, quality: r.quality || null, differentiator: r.differentiator || null,
  };
  const checks = [
    ['SAM.gov identifiers (UEI, CAGE, NAICS) in your profile', !!(facts.uei && facts.cage && facts.naics.length), 'profile'],
    ['Capability statement on file', facts.capabilityStatement, 'docs'],
    ['Accounting system ready for a government audit', facts.auditReady === 'yes', null],
    ['Timekeeping that tracks hours by contract', !!facts.timekeeping, null],
    ['Basic cyber safeguards (FAR 52.204-21)', facts.far52204_21, 'apex'],
    ['SPRS score posted (needed for most defense work)', facts.sprsScore !== null && facts.sprsScore !== '', 'apex'],
    ['Certificate of insurance on file', facts.insurance, 'docs'],
    ['Written quality and invoicing process', !!facts.quality, null],
  ].map(([name, ok, go]) => ({ name, ok: !!ok, go }));
  return { facts, checks, score: Math.round(100 * checks.filter(c => c.ok).length / checks.length), saved: r };
}

export async function saveSubReady(db: Db, ws: string, who: string, b: any) {
  const s = (v: any, n = 300) => typeof v === 'string' ? v.trim().slice(0, n) || null : null;
  const r = { accounting: s(b.accounting), auditReady: ['yes', 'no', 'working'].includes(b.auditReady) ? b.auditReady : null, timekeeping: s(b.timekeeping), invoicing: s(b.invoicing),
    cyber7012: ['yes', 'no', 'na', 'working'].includes(b.cyber7012) ? b.cyber7012 : null, insuranceLimits: s(b.insuranceLimits), quality: s(b.quality, 600), differentiator: s(b.differentiator, 600), at: new Date().toISOString() };
  const [cur] = await db.select('capture_profiles', `select=data&workspace_id=eq.${ws}`);
  await db.upsert('capture_profiles', { workspace_id: ws, data: { ...(cur?.data || {}), subReady: r }, updated_at: new Date().toISOString() }, 'workspace_id');
  await db.audit(ws, 'profile', 'subcontractor readiness updated by ' + who);
  return { ok: true };
}

/** How a drafted email must end: the workspace's own signature word for word when it has one. */
export function signatureRule(profile: any) {
  const sig = String(profile?.emailSignature || '').trim();
  return sig ? `End the email with exactly this signature, line for line, and nothing after it:\n${sig}` : 'End with a short signature from the profile contact: name, title, company and email.';
}

export function outreachPrompt(profile: any, kind: 'bid' | 'notice' | 'prime', target: any, ready?: any) {
  return `Draft a short teaming email from the company to a prime contractor. Today is ${today()}.
Voice: plain, direct, short sentences, like a busy founder writing it himself. No buzzwords, no flattery, no exclamation marks. Never use the phrase "I came across".
Content: who we are in one line, the specific scope we would self-perform as a subcontractor, one or two relevant past performance points from the profile, our registrations (UEI, CAGE, NAICS, size status) if given, and a simple ask (a short call, or their small business liaison's contact). Under 170 words.
Never invent facts, contract numbers, people or certifications not in the profile.
${signatureRule(profile)}
${kind === 'bid' ? 'This is about a specific solicitation the prime may bid on.' : kind === 'notice' ? 'This answers a subcontracting opportunity the prime posted on SBA SUBNet.' : 'This is a general introduction to a prime that wins work in our NAICS codes.'}
TARGET (JSON): ${JSON.stringify(target)}
PROFILE (JSON): ${JSON.stringify({ legalName: profile.legalName, dba: profile.dba, uei: profile.uei, cage: profile.cage, naics: profile.naics, sizeStatus: profile.sizeStatus, certifications: profile.certifications, capabilities: String(profile.capabilities || '').slice(0, 1500), pastPerformance: String(profile.pastPerformance || '').slice(0, 1500), contact: profile.contact })}
${ready ? `READINESS (JSON; facts primes look for in a subcontractor. Mention at most two that are true and relevant, in one plain sentence, e.g. audit-ready accounting, cyber safeguards or SPRS score, insurance. Skip anything null or false): ${JSON.stringify(ready)}\n` : ''}Return JSON: {"to":"email if known from TARGET, else empty","subject":"","body":""}`;
}

export async function teamingDraft(env: Env, db: Db, ws: string, kind: string, id: string) {
  const profile: any = await profileOf(db, ws);
  const f = `workspace_id=eq.${ws}&id=eq.${enc(id)}`;
  let target: any, table: string;
  if (kind === 'bid') {
    const [o] = await db.select<Opportunity>('opportunities', `select=id,title,number,agency,due,summary,sub&${f}`);
    if (!o) throw new HttpError(404, 'Bid not found.');
    target = { solicitation: o.title, number: o.number, agency: o.agency, due: o.due, ourRole: (o as any).sub?.role, likelyPrimes: (o as any).sub?.likelyPrimes };
    table = 'opportunities';
  } else if (kind === 'notice') {
    const [n] = await db.select('sub_notices', `select=*&${f}`);
    if (!n) throw new HttpError(404, 'Notice not found.');
    target = { title: n.title, prime: n.prime, contact: n.contact, email: n.contact_email, naics: n.naics, closes: n.closes, description: n.description, ourRole: n.role };
    table = 'sub_notices';
  } else if (kind === 'prime') {
    const [p] = await db.select('teaming_primes', `select=*&${f}`);
    if (!p) throw new HttpError(404, 'Prime not found.');
    target = { prime: p.name, contact: p.contact, email: p.contact_email, agencies: p.agencies, recentWork: (p.examples || []).map((x: any) => x.description), bids: p.linked_bids };
    table = 'teaming_primes';
  } else throw new HttpError(400, 'kind must be bid, notice or prime.');
  const ready = await readyToSub(db, ws).then(r => r.facts).catch(() => undefined);
  const d = await claudeJSON<any>(env, env.CLAUDE_MODEL_FAST, outreachPrompt(profile, kind as any, target, ready));
  const draft = { to: emailOrNull(d.to) || emailOrNull(target.email) || '', subject: String(d.subject || '').slice(0, 200), body: String(d.body || '').replace(/I came across/gi, 'I saw').slice(0, 4000), at: new Date().toISOString() };
  if (table === 'opportunities') {
    const [o] = await db.select('opportunities', `select=sub&${f}`);
    await db.update(table, f, { sub: { ...(o?.sub || {}), outreach: draft } });
  } else await db.update(table, f, { outreach: draft });
  await db.audit(ws, 'teaming-draft', `${kind} ${id}`);
  return draft;
}

export async function setTeaming(db: Db, ws: string, kind: string, id: string, body: any) {
  const table = kind === 'notice' ? 'sub_notices' : kind === 'prime' ? 'teaming_primes' : '';
  if (!table) throw new HttpError(400, 'kind must be notice or prime.');
  const p: any = {};
  if (body.status) { if (!['new', 'contacted', 'teaming', 'pass'].includes(body.status)) throw new HttpError(400, 'Bad status.'); p.status = body.status; }
  if ('contact' in body) p.contact = String(body.contact || '').slice(0, 160) || null;
  if ('contact_email' in body) { const e = String(body.contact_email || '').trim(); if (e && !emailOrNull(e)) throw new HttpError(400, 'That email address does not look right.'); p.contact_email = e || null; }
  if (!Object.keys(p).length) throw new HttpError(400, 'Nothing to change.');
  await db.update(table, `workspace_id=eq.${ws}&id=eq.${enc(id)}`, p);
  await db.audit(ws, 'teaming', `${kind} ${id} ${JSON.stringify(p).slice(0, 120)}`);
  return { ok: true };
}
