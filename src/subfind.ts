/**
 * Find subcontractors (CloudGovSI as the prime) and track their availability.
 *
 * Matching follows the rules a capture team checks by hand:
 *  - NAICS: registered in SAM.gov under the bid's code, or federal awards under it.
 *  - Size and certifications: small under the bid's NAICS, and the certification the set-aside asks for
 *    (8(a), HUBZone, WOSB/EDWOSB, SDVOSB). A sub with the same status is "similarly situated", so its work
 *    counts toward the prime's share under the limitations on subcontracting (FAR 52.219-14, 13 CFR 125.6).
 *  - Responsibility: active SAM.gov registration and no active exclusion (debarment or suspension).
 *  - Past performance in the NAICS code, and with the same agency.
 *  - Location: based in the state where the work is done.
 * Candidates come from USAspending.gov (who has done this work) and, with the workspace's SAM.gov key,
 * registered firms in the code and state that may not have won yet. Nothing is sent to anyone.
 */
import { Db, enc } from './db';
import { Env, HttpError } from './types';

const UA = { 'content-type': 'application/json', accept: 'application/json', 'user-agent': 'Mozilla/5.0 (compatible; CloudGovSI/1.0; +https://cloudgovsi.com)' };

export const STATES: Record<string, string> = { AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California', CO: 'Colorado', CT: 'Connecticut', DE: 'Delaware', DC: 'District of Columbia', FL: 'Florida', GA: 'Georgia', HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois', IN: 'Indiana', IA: 'Iowa', KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana', ME: 'Maine', MD: 'Maryland', MA: 'Massachusetts', MI: 'Michigan', MN: 'Minnesota', MS: 'Mississippi', MO: 'Missouri', MT: 'Montana', NE: 'Nebraska', NV: 'Nevada', NH: 'New Hampshire', NJ: 'New Jersey', NM: 'New Mexico', NY: 'New York', NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio', OK: 'Oklahoma', OR: 'Oregon', PA: 'Pennsylvania', PR: 'Puerto Rico', RI: 'Rhode Island', SC: 'South Carolina', SD: 'South Dakota', TN: 'Tennessee', TX: 'Texas', UT: 'Utah', VT: 'Vermont', VA: 'Virginia', WA: 'Washington', WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming' };

/** Socioeconomic statuses, in the words SAM.gov uses for them. */
export const SOCIO: Record<string, { label: string; test: RegExp }> = {
  '8a': { label: '8(a)', test: /8\(a\)/i },
  hubzone: { label: 'HUBZone', test: /hubzone/i },
  wosb: { label: 'WOSB', test: /wom[ae]n[- ]owned small business|\bwosb\b|economically disadvantaged wom/i },
  sdvosb: { label: 'SDVOSB', test: /service[- ]disabled veteran/i },
  vosb: { label: 'Veteran-owned', test: /veteran[- ]owned/i },
  sdb: { label: 'SDB', test: /small disadvantaged business/i },
  minority: { label: 'Minority-owned', test: /minority[- ]owned/i },
};

/** Work type for the limitations on subcontracting: the share of the contract the prime and similarly situated subs must keep. */
export const LOS: Record<string, { label: string; min: number; basis: string }> = {
  services: { label: 'Services', min: 50, basis: 'of the amount paid for services' },
  supplies: { label: 'Supplies', min: 50, basis: 'of the amount paid, not counting the cost of materials' },
  construction: { label: 'General construction', min: 15, basis: 'of the amount paid, not counting materials (no more than 85% to non-similarly situated subs)' },
  trade: { label: 'Specialty trade construction', min: 25, basis: 'of the amount paid, not counting materials (no more than 75% to non-similarly situated subs)' },
};

export interface SubNeed { naics: string; state: string; need: string[]; setAside: string; agency: string; losType: string; work: string[] }

/** What the bid asks of a subcontractor: its code, place, set-aside and the work still uncovered. */
export function needFor(o: any, req: any, profile: any): SubNeed {
  const text = [o.summary, o.set_aside, req?.overview?.placeOfPerformance, req?.overview?.place].filter(Boolean).join(' ');
  const state = Object.entries(STATES).find(([, n]) => new RegExp('\\b' + n + '\\b', 'i').test(text))?.[0]
    || (String(profile?.address || '').match(/\b([A-Z]{2})\s+\d{5}/) || [])[1] || String(profile?.state || '').slice(0, 2).toUpperCase() || '';
  const sa = /no set[- ]?aside|^(none|n\/a)$/i.test(String(o.set_aside || '').trim()) ? '' : String(o.set_aside || '');
  const need: string[] = [];
  if (/8\(a\)|8a/i.test(sa)) need.push('8a');
  if (/hubzone/i.test(sa)) need.push('hubzone');
  if (/women|wosb/i.test(sa)) need.push('wosb');
  if (/service[- ]disabled|sdvosb/i.test(sa)) need.push('sdvosb');
  const work = Object.values(req?.tabs || {}).flat().filter((x: any) => x && x.status === 'gap').map((x: any) => String(x.text)).slice(0, 12);
  const losType = /construct/i.test(o.title + ' ' + (o.naics || '')) || /^23/.test(String(o.naics || '')) ? (/^238/.test(String(o.naics || '')) ? 'trade' : 'construction') : /^(31|32|33|42)/.test(String(o.naics || '')) ? 'supplies' : 'services';
  return { naics: String(o.naics || (profile?.naics || [])[0] || ''), state: STATES[state] ? state : '', need, setAside: sa, agency: String(o.agency || ''), losType: o.team?.losType || losType, work };
}

/** USAspending's top-tier agency name from SAM.gov's path ("HOMELAND SECURITY, DEPARTMENT OF.US COAST GUARD"). */
export function toptier(path: string) {
  const top = String(path || '').split('.')[0].trim();
  if (!top) return '';
  const tc = (s: string) => s.toLowerCase().replace(/\b(\w)/g, c => c.toUpperCase()).replace(/\b(Of|The|And|For)\b/g, w => w.toLowerCase());
  let m = top.match(/^(.*),\s*DEPARTMENT OF( THE)?$/i);
  if (m) return 'Department of ' + (m[2] ? 'the ' : '') + tc(m[1]);
  m = top.match(/^DEPT(?:\.|ARTMENT)? OF (THE )?(.*)$/i);
  if (m) return 'Department of ' + (m[1] ? 'the ' : '') + tc(m[2]);
  return tc(top);
}

async function usaRecipients(naics: string, state: string, agency = '', limit = 40) {
  const now = new Date(), from = new Date(now.getTime() - 5 * 365 * 864e5);
  const filters: any = { naics_codes: { require: [naics] }, time_period: [{ start_date: from.toISOString().slice(0, 10), end_date: now.toISOString().slice(0, 10) }], award_type_codes: ['A', 'B', 'C', 'D'] };
  if (state) filters.recipient_locations = [{ country: 'USA', state }];
  if (agency) filters.agencies = [{ type: 'awarding', tier: 'toptier', name: agency }];
  const r = await fetch('https://api.usaspending.gov/api/v2/search/spending_by_category/recipient/', { method: 'POST', headers: UA, body: JSON.stringify({ filters, category: 'recipient', limit, page: 1 }), signal: AbortSignal.timeout(40000) });
  if (!r.ok) throw new HttpError(502, 'USAspending: HTTP ' + r.status);
  const j: any = await r.json();
  return (j.results || []).map((x: any) => ({ name: String(x.name || '').trim(), uei: String(x.uei || '').trim().toUpperCase(), amount: Number(x.amount) || 0 })).filter((x: any) => x.name);
}

export interface SamFirm { uei: string; cage: string; name: string; state: string; status: string; expires: string; excluded: boolean | null; naics: string[]; smallNaics: string[]; socio: string[]; poc: { name: string; title: string }[]; website: string }

/** Reads SAM.gov public entity records: by UEI (up to 100 at once, 10 per page), or by NAICS and state. */
export function toFirm(e: any): SamFirm {
  const reg = e.entityRegistration || {}, core = e.coreData || {}, gs = e.assertions?.goodsAndServices || {};
  const bt = core.businessTypes || {};
  const descs = [...(bt.businessTypeList || []).map((b: any) => b.businessTypeDesc), ...(bt.sbaBusinessTypeList || []).filter((b: any) => !b.certificationExitDate || b.certificationExitDate >= new Date().toISOString().slice(0, 10)).map((b: any) => b.sbaBusinessTypeDesc)].filter(Boolean).join(' | ');
  const pocs = e.pointsOfContact || {};
  const poc = [pocs.governmentBusinessPOC, pocs.electronicBusinessPOC].filter(Boolean).map((p: any) => ({ name: [p.firstName, p.lastName].filter(Boolean).join(' '), title: String(p.title || '') })).filter((p: any) => p.name);
  return {
    uei: String(reg.ueiSAM || '').toUpperCase(), cage: String(reg.cageCode || ''), name: String(reg.legalBusinessName || ''),
    state: String(core.physicalAddress?.stateOrProvinceCode || ''), status: String(reg.registrationStatus || ''), expires: String(reg.registrationExpirationDate || '').slice(0, 10),
    excluded: reg.exclusionStatusFlag === 'Y' ? true : reg.exclusionStatusFlag === 'N' ? false : null,
    naics: (gs.naicsList || []).map((n: any) => String(n.naicsCode)), smallNaics: (gs.naicsList || []).filter((n: any) => n.sbaSmallBusiness === 'Y').map((n: any) => String(n.naicsCode)),
    socio: Object.entries(SOCIO).filter(([, s]) => s.test.test(descs)).map(([k]) => k),
    poc, website: /^https?:\/\//i.test(core.entityInformation?.entityURL || '') ? core.entityInformation.entityURL : '',
  };
}

async function samCall(env: Env, q: Record<string, string>) {
  if (!env.SAM_API_KEY) return null;
  const p = new URLSearchParams({ api_key: env.SAM_API_KEY, includeSections: 'entityRegistration,coreData,assertions,pointsOfContact', ...q });
  const r = await fetch('https://api.sam.gov/entity-information/v3/entities?' + p, { signal: AbortSignal.timeout(30000) });
  if (r.status === 429) throw new HttpError(429, 'SAM.gov daily request limit reached for this API key. Results show USAspending data only.');
  if (!r.ok) throw new HttpError(502, 'SAM.gov entity search: HTTP ' + r.status);
  const j: any = await r.json();
  return (j.entityData || []).map(toFirm).filter((f: SamFirm) => f.uei);
}

export async function samByUei(env: Env, ueis: string[], pages = 2): Promise<SamFirm[]> {
  const list = [...new Set(ueis.filter(u => /^[A-Z0-9]{12}$/.test(u)))].slice(0, pages * 10);
  if (!list.length || !env.SAM_API_KEY) return [];
  const out: SamFirm[] = [];
  for (let p = 0; p < pages && p * 10 < list.length; p++) {
    const r = await samCall(env, { ueiSAM: '[' + list.slice(p * 10, p * 10 + 10).join('~') + ']' });
    if (r) out.push(...r);
  }
  return out;
}

/** The transparent match score, 0–100, with the reasons a person would give. */
export function scoreSub(n: SubNeed, c: { name: string; amount: number; agencyAmount: number; state?: string }, f?: SamFirm) {
  const why: string[] = [], flags: string[] = [];
  let s = 0;
  if (f?.naics.includes(n.naics)) { s += 25; why.push(`Registered in SAM.gov under NAICS ${n.naics}`); }
  else if (c.amount > 0) { s += 20; why.push(`Federal awards under NAICS ${n.naics}`); }
  const small = f ? f.smallNaics.includes(n.naics) : null;
  if (small) { s += 15; why.push(`Small under ${n.naics}`); }
  const has = f?.socio || [];
  if (n.need.length) {
    const hit = n.need.filter(k => has.includes(k));
    s += Math.round(20 * hit.length / n.need.length);
    if (hit.length) why.push('Holds ' + hit.map(k => SOCIO[k].label).join(', ') + ' (similarly situated)');
    else if (f) flags.push('Lacks ' + n.need.map(k => SOCIO[k].label).join('/') + ': its work counts against your share');
  } else if (has.length) { s += 20; why.push(has.map(k => SOCIO[k].label).join(', ')); }
  else if (small) s += 10;
  const st = f?.state || c.state || '';
  if (n.state && st === n.state) { s += 15; why.push(`Based in ${STATES[n.state] || n.state}`); }
  if (c.amount > 0) { const pp = Math.max(0, Math.min(15, Math.round((Math.log10(c.amount) - 4) * 3))); s += pp; why.push(`$${Math.round(c.amount).toLocaleString('en-US')} in awards under ${n.naics}, 5 years`); }
  if (c.agencyAmount > 0) { s += 10; why.push('Has worked for this agency'); }
  if (f && f.status && !/active/i.test(f.status)) { flags.push('SAM.gov registration ' + f.status.toLowerCase()); s = Math.min(s, 40); }
  if (f?.expires && f.expires < new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10)) flags.push('SAM.gov registration expires ' + f.expires);
  if (f?.excluded) { flags.unshift('Active exclusion in SAM.gov: do not team'); s = 0; }
  if (!f) flags.push(nKey(c.name) ? 'Not checked in SAM.gov yet' : '');
  const similarly = !!f && (small ?? false) && n.need.every(k => has.includes(k));
  return { score: Math.max(0, Math.min(100, s)), why, flags: flags.filter(Boolean), similarly, small };
}
const nKey = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

export async function findSubs(env: Env, db: Db, ws: string, oppId: string, body: any) {
  const [o] = await db.select('opportunities', `select=id,title,number,agency,naics,set_aside,summary,due,team&workspace_id=eq.${ws}&id=eq.${enc(oppId)}`);
  if (!o) throw new HttpError(404, 'Pick a bid first.');
  const [req] = await db.select('requirements', `select=overview,tabs&workspace_id=eq.${ws}&opportunity_id=eq.${enc(oppId)}`);
  const [prof] = await db.select('capture_profiles', `select=data&workspace_id=eq.${ws}`);
  const base = needFor(o, req, prof?.data || {});
  const n: SubNeed = {
    ...base,
    naics: /^\d{6}$/.test(String(body.naics || '')) ? String(body.naics) : base.naics,
    state: body.state === '' ? '' : STATES[String(body.state || '').toUpperCase()] ? String(body.state).toUpperCase() : base.state,
    need: Array.isArray(body.need) ? body.need.filter((k: string) => SOCIO[k]) : base.need,
  };
  if (!/^\d{6}$/.test(n.naics)) throw new HttpError(400, 'This bid has no NAICS code. Type one in.');
  const myUei = String(prof?.data?.uei || '').toUpperCase();
  const notes: string[] = [];
  const [local, agencyHits] = await Promise.all([
    usaRecipients(n.naics, n.state).catch(e => { notes.push(String(e.message)); return []; }),
    toptier(n.agency) ? usaRecipients(n.naics, '', toptier(n.agency), 100).catch(() => []) : Promise.resolve([]),
  ]);
  const byAgency = new Map(agencyHits.map((x: any) => [x.uei || nKey(x.name), x.amount]));
  let firms: SamFirm[] = [], registered: SamFirm[] = [];
  if (env.SAM_API_KEY) {
    try {
      firms = await samByUei(env, local.map((x: any) => x.uei), 2);
      // Registered firms in the code and state that may not have won federal work yet.
      const q: Record<string, string> = { naicsCode: n.naics, registrationStatus: 'A', page: '0', size: '10' };
      if (n.state) q.physicalAddressProvinceOrStateCode = n.state;
      registered = (await samCall(env, q)) || [];
    } catch (e: any) { notes.push(e.message); }
  } else notes.push('Add your SAM.gov API key in Alerts & integrations to check registration, size, certifications and exclusions.');
  const fBy = new Map([...firms, ...registered].map(f => [f.uei, f]));
  const rows = new Map<string, any>();
  for (const c of local) {
    const k = c.uei || nKey(c.name); if (c.uei && c.uei === myUei) continue;
    const f = c.uei ? fBy.get(c.uei) : undefined;
    rows.set(k, { id: k, uei: c.uei, name: f?.name || c.name, amount: c.amount, agencyAmount: byAgency.get(k) || 0, firm: f || null, source: 'USAspending' });
  }
  for (const f of registered) if (!rows.has(f.uei) && f.uei !== myUei) rows.set(f.uei, { id: f.uei, uei: f.uei, name: f.name, amount: 0, agencyAmount: byAgency.get(f.uei) || 0, firm: f, source: 'SAM.gov' });
  const results = [...rows.values()].map(r => ({ ...r, ...scoreSub(n, { name: r.name, amount: r.amount, agencyAmount: r.agencyAmount, state: n.state && r.source === 'USAspending' ? n.state : '' }, r.firm || undefined) }))
    .sort((a, b) => b.score - a.score || b.amount - a.amount).slice(0, 50);
  const search = { need: n, results, notes: notes.filter(Boolean), at: new Date().toISOString() };
  await db.update('opportunities', `workspace_id=eq.${ws}&id=eq.${enc(oppId)}`, { team: { ...(o.team || {}), losType: n.losType, search } });
  await db.audit(ws, 'subfind', `${oppId}: ${results.length} subcontractor candidates for NAICS ${n.naics}${n.state ? ' in ' + n.state : ''}`);
  return search;
}

const PARTNER_KEYS = ['availability', 'capacity_fte', 'available_from', 'labor', 'rates', 'clearance', 'notes', 'contact_email', 'website', 'vetting'];
/** What to check before teaming with a subcontractor. Answers: yes, no or unknown; cmmc and sprs are values. */
export const VETTING = [
  ['accounting', 'Accounting system ready for a government audit (job costing, timekeeping, allowable costs kept apart)'],
  ['cyber', 'Meets the cyber rules for this work (FAR 52.204-21; DFARS 252.204-7012 when defense data is involved)'],
  ['insurance', 'Certificate of insurance received'],
  ['references', 'References checked, or past work together went well'],
  ['communication', 'Answers quickly and plainly; raises problems early'],
  ['ownership', 'Takes ownership and fixes problems without blame'],
  ['processes', 'Written processes for quality, invoicing and reporting'],
  ['nda', 'NDA signed'],
] as const;
function cleanVetting(v: any) {
  const o: any = {}; if (!v || typeof v !== 'object') return o;
  for (const [k] of VETTING) if (['yes', 'no', 'unknown'].includes(v[k])) o[k] = v[k];
  if (['', 'None', 'Level 1', 'Level 2 (self)', 'Level 2 (C3PAO)', 'Level 3'].includes(v.cmmc)) o.cmmc = v.cmmc || null;
  if (v.sprs !== undefined && v.sprs !== '' && v.sprs !== null) { const n = Math.round(Number(v.sprs)); if (Number.isFinite(n) && n >= -203 && n <= 110) o.sprs = n; }
  if (typeof v.note === 'string') o.note = v.note.slice(0, 500) || null;
  o.at = new Date().toISOString();
  return o;
}

/** Adds a candidate to the bench, and to a bid's team when one is given. */
export async function addToBench(db: Db, ws: string, b: any) {
  const name = String(b.name || '').trim().slice(0, 200);
  if (!name) throw new HttpError(400, 'Give the company a name.');
  const uei = /^[A-Z0-9]{12}$/.test(String(b.uei || '').toUpperCase()) ? String(b.uei).toUpperCase() : null;
  const id = uei || nKey(name).slice(0, 60);
  const f = b.firm || {};
  const row: any = { workspace_id: ws, id, uei, name, updated_at: new Date().toISOString() };
  if (b.firm) Object.assign(row, { cage: f.cage || null, state: f.state || null, naics: f.naics || [], small_naics: f.smallNaics || [], socio: f.socio || [], sam_status: f.status || null, sam_expires: /^\d{4}-\d{2}-\d{2}$/.test(f.expires || '') ? f.expires : null, excluded: f.excluded ?? null, sam_checked_at: new Date().toISOString(), poc: f.poc || [], website: f.website || null });
  if (b.amount) row.past_awards = Number(b.amount) || null;
  await db.upsert('sub_partners', row, 'workspace_id,id');
  if (b.opportunity_id) await assign(db, ws, { partner_id: id, opportunity_id: String(b.opportunity_id), match_score: b.score });
  await db.audit(ws, 'bench', `added ${name}${b.opportunity_id ? ' to ' + b.opportunity_id : ''}`);
  return { id };
}

export async function updatePartner(db: Db, ws: string, id: string, b: any) {
  const p: any = { updated_at: new Date().toISOString() };
  for (const k of PARTNER_KEYS) if (b[k] !== undefined) p[k] = b[k];
  if (p.availability && !['available', 'limited', 'unavailable', 'unknown'].includes(p.availability)) throw new HttpError(400, 'Unknown availability.');
  if (p.capacity_fte !== undefined) p.capacity_fte = p.capacity_fte === '' || p.capacity_fte === null ? null : Math.max(0, Number(p.capacity_fte) || 0);
  if (p.available_from !== undefined) p.available_from = /^\d{4}-\d{2}-\d{2}$/.test(p.available_from || '') ? p.available_from : null;
  if (p.labor !== undefined) p.labor = (Array.isArray(p.labor) ? p.labor : String(p.labor).split(',')).map((s: any) => String(s).trim()).filter(Boolean).slice(0, 20);
  for (const k of ['rates', 'clearance', 'notes', 'website', 'contact_email']) if (typeof p[k] === 'string') p[k] = p[k].slice(0, 2000) || null;
  if (p.contact_email && !/^[^\s@<>]+@[^\s@<>]+\.[a-z]{2,}$/i.test(p.contact_email)) throw new HttpError(400, 'That email address does not look right.');
  if (p.website && !/^https:\/\//.test(p.website)) throw new HttpError(400, 'Links must start with https://');
  if (p.vetting !== undefined) p.vetting = cleanVetting(p.vetting);
  if (b.confirm) p.confirmed_at = new Date().toISOString();
  await db.update('sub_partners', `workspace_id=eq.${ws}&id=eq.${enc(id)}`, p);
  return { ok: true };
}

export async function assign(db: Db, ws: string, b: any) {
  const row: any = { workspace_id: ws, partner_id: String(b.partner_id || ''), opportunity_id: String(b.opportunity_id || ''), updated_at: new Date().toISOString() };
  if (!row.partner_id || !row.opportunity_id) throw new HttpError(400, 'Pick a subcontractor and a bid.');
  if (b.scope !== undefined) row.scope = String(b.scope || '').slice(0, 1000) || null;
  if (b.share_pct !== undefined) row.share_pct = b.share_pct === '' || b.share_pct === null ? null : Math.max(0, Math.min(100, Number(b.share_pct) || 0));
  if (b.fte !== undefined) row.fte = b.fte === '' || b.fte === null ? null : Math.max(0, Number(b.fte) || 0);
  if (b.status !== undefined) { if (!['identified', 'contacted', 'interested', 'nda', 'teaming_agreement', 'committed', 'declined'].includes(b.status)) throw new HttpError(400, 'Unknown status.'); row.status = b.status; }
  if (b.exclusive !== undefined) row.exclusive = !!b.exclusive;
  if (b.match_score !== undefined && b.match_score !== null) row.match_score = Math.max(0, Math.min(100, Math.round(Number(b.match_score) || 0)));
  await db.upsert('sub_assignments', row, 'workspace_id,partner_id,opportunity_id');
  return { ok: true };
}

export async function unassign(db: Db, ws: string, partner: string, opp: string) {
  await db.call(`/sub_assignments?workspace_id=eq.${ws}&partner_id=eq.${enc(partner)}&opportunity_id=eq.${enc(opp)}`, { method: 'DELETE' });
  return { ok: true };
}

export async function benchState(db: Db, ws: string) {
  const [partners, assignments] = await Promise.all([
    db.select('sub_partners', `select=*&workspace_id=eq.${ws}&order=name.asc&limit=500`),
    db.select('sub_assignments', `select=*&workspace_id=eq.${ws}&limit=2000`),
  ]);
  return { partners, assignments, vetting: VETTING };
}

/** Re-reads every bench partner with a UEI from SAM.gov: registration, expiry, size, certifications, exclusions. */
export async function recheckBench(env: Env, db: Db, ws: string, ids?: string[]) {
  if (!env.SAM_API_KEY) throw new HttpError(400, 'Add your SAM.gov API key in Alerts & integrations first.');
  const rows = await db.select('sub_partners', `select=id,uei&workspace_id=eq.${ws}&uei=not.is.null`);
  const want = rows.filter((r: any) => !ids || ids.includes(r.id));
  const firms = await samByUei(env, want.map((r: any) => r.uei), 5);
  const by = new Map(firms.map(f => [f.uei, f]));
  const now = new Date().toISOString();
  const updates = want.map((r: any) => {
    const f = by.get(r.uei);
    if (!f) return db.update('sub_partners', `workspace_id=eq.${ws}&id=eq.${enc(r.id)}`, { sam_status: 'Not found in SAM.gov', sam_checked_at: now });
    return db.update('sub_partners', `workspace_id=eq.${ws}&id=eq.${enc(r.id)}`, { cage: f.cage || null, state: f.state || null, naics: f.naics, small_naics: f.smallNaics, socio: f.socio, sam_status: f.status || null, sam_expires: /^\d{4}-\d{2}-\d{2}$/.test(f.expires) ? f.expires : null, excluded: f.excluded, poc: f.poc, sam_checked_at: now });
  });
  await Promise.all(updates);
  await db.audit(ws, 'bench', `re-checked ${want.length} subcontractors in SAM.gov; ${firms.filter(f => f.excluded).length} with an active exclusion`);
  return { checked: want.length, found: firms.length, excluded: firms.filter(f => f.excluded).map(f => f.name) };
}

export async function setLosType(db: Db, ws: string, oppId: string, t: string) {
  if (!LOS[t]) throw new HttpError(400, 'Unknown work type.');
  const [o] = await db.select('opportunities', `select=team&workspace_id=eq.${ws}&id=eq.${enc(oppId)}`);
  if (!o) throw new HttpError(404, 'Not found.');
  await db.update('opportunities', `workspace_id=eq.${ws}&id=eq.${enc(oppId)}`, { team: { ...(o.team || {}), losType: t } });
  return { ok: true };
}

/** Removes a subcontractor from the bench, and from every team it was on. */
export async function removePartner(db: Db, ws: string, id: string) {
  const [p] = await db.select('sub_partners', `select=name&workspace_id=eq.${ws}&id=eq.${enc(id)}`);
  if (!p) throw new HttpError(404, 'Not on the bench.');
  await db.call(`/sub_partners?workspace_id=eq.${ws}&id=eq.${enc(id)}`, { method: 'DELETE' });
  await db.audit(ws, 'bench', `removed ${p.name}`);
  return { ok: true };
}
