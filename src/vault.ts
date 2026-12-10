/**
 * Submission vault: the standing documents federal and New Jersey submissions ask for, one slot
 * each, with issue and expiry dates. Packages are matched to the slots their requirements name,
 * the campaign gates on anything missing or expired, and a bundle downloads everything at once.
 * Vault files are stored, never read by Claude (a W-9 or bank form holds identifiers).
 */
import { strToU8, zipSync } from 'fflate';
import { Db, enc } from './db';
import { docx, xlsx } from './export';
import { Env, HttpError, Opportunity } from './types';

export type Slot = { id: string; name: string; scope: 'federal' | 'nj' | 'all' | 'gsa'; always?: boolean; months?: number; how: string; link?: string; match: RegExp };

export const SLOTS: Slot[] = [
  { id: 'sam_entity', name: 'SAM.gov entity registration (printout)', scope: 'federal', always: true, months: 12, how: 'SAM.gov → Workspace → your entity → View → print or save as PDF.', link: 'https://sam.gov/workspace', match: /\bsam(\.gov)?\b.*(registration|registered|active)|\bunique entity id|\buei\b/i },
  { id: 'sam_reps', name: 'SAM.gov representations and certifications (FAR 52.204-8 / 52.212-3)', scope: 'federal', months: 12, how: 'SAM.gov → your entity → Reps and Certs → Download PDF.', link: 'https://sam.gov/workspace', match: /52\.204-8|52\.212-3|reps(entations)? (and|&) cert|annual representations/i },
  { id: 'sec889', name: 'Section 889 representation (FAR 52.204-24 / 52.204-26)', scope: 'federal', months: 12, how: 'Signed 52.204-24 form; the same answer is in your SAM.gov reps and certs.', link: 'https://www.acquisition.gov/far/52.204-24', match: /52\.204-2[46]|section 889|covered telecommunications|certain telecommunications and video surveillance/i },
  { id: 'w9', name: 'IRS Form W-9 (signed)', scope: 'all', months: 36, how: 'Fill in and sign the current IRS form.', link: 'https://www.irs.gov/pub/irs-pdf/fw9.pdf', match: /\bw-?9\b|taxpayer identification/i },
  { id: 'irs_ein', name: 'IRS EIN assignment letter (CP 575 or 147C)', scope: 'all', how: 'The IRS letter that assigned the EIN; a 147C replacement letter if the original is lost.', link: 'https://www.irs.gov/businesses/small-businesses-self-employed/lost-or-misplaced-your-ein', match: /\bein\b|employer identification|cp ?575|147c/i },
  { id: 'address_proof', name: 'Proof of business address (deed, lease or utility bill)', scope: 'all', months: 12, how: 'Deed or property record, a current lease, or a recent utility bill at the business address.', match: /proof of (address|location|principal office)|principal (office|place of business)|hubzone/i },
  { id: 'capability', name: 'Capability statement', scope: 'all', months: 12, how: 'One or two pages: core competencies, differentiators, past performance, UEI, CAGE, NAICS, contact.', match: /capabilit(y|ies) statement/i },
  { id: 'insurance', name: 'Certificate of insurance (general liability, workers comp, professional/cyber)', scope: 'all', months: 12, how: 'Ask your insurance broker for a current ACORD 25 certificate.', match: /certificate of insurance|insurance (certificate|requirements|coverage)|acord/i },
  { id: 'sba_cert', name: 'SBA certification letters (8(a), WOSB, HUBZone, SDVOSB), if any', scope: 'federal', months: 36, how: 'Download from MySBA Certifications.', link: 'https://certify.sba.gov', match: /8\(a\)|wosb|hubzone|sdvosb|sba certif/i },
  { id: 'eft', name: 'Payment / EFT enrollment form', scope: 'all', months: 36, how: 'Federal: payment details live in SAM.gov. State or agency forms as requested.', match: /\beft\b|electronic funds transfer|ach (form|enrollment)|direct deposit/i },
  { id: 'nj_brc', name: 'NJ Business Registration Certificate', scope: 'nj', always: true, how: 'NJ Division of Revenue → Business Registration Certificate lookup or reprint.', link: 'https://www.njportal.com/DOR/BusinessRegistration/', match: /business registration certificate|\bbrc\b/i },
  { id: 'nj_formation', name: 'NJ certificate of formation (certified copy)', scope: 'nj', how: 'NJ Division of Revenue and Enterprise Services, filing certification.', link: 'https://www.njportal.com/DOR/BusinessRecords/', match: /certificate of (formation|incorporation)|formation documents|good standing|standing certificate/i },
  { id: 'nj_sales_tax', name: 'NJ Sales and Use Tax Certificate of Authority (CA-1)', scope: 'nj', how: 'Issued by the NJ Division of Taxation when you register for sales tax.', link: 'https://www.nj.gov/treasury/taxation/', match: /sales (and|&) use tax|certificate of authority|\bca-1\b/i },
  { id: 'nj_ownership', name: 'NJ Ownership Disclosure Form', scope: 'nj', always: true, months: 12, how: 'NJSTART forms page; lists every owner with 10% or more.', link: 'https://www.nj.gov/treasury/purchase/forms.shtml', match: /ownership disclosure/i },
  { id: 'nj_iran', name: 'NJ Disclosure of Investment Activities in Iran', scope: 'nj', always: true, months: 12, how: 'NJSTART forms page.', link: 'https://www.nj.gov/treasury/purchase/forms.shtml', match: /iran/i },
  { id: 'nj_russia', name: 'NJ Certification of Non-Involvement in Prohibited Activities in Russia or Belarus', scope: 'nj', always: true, months: 12, how: 'NJSTART forms page.', link: 'https://www.nj.gov/treasury/purchase/forms.shtml', match: /russia|belarus/i },
  { id: 'nj_ch51', name: 'NJ Chapter 51 / EO 333 Vendor Certification and Political Contributions Disclosure', scope: 'nj', always: true, months: 24, how: 'NJSTART forms page; the certification is good for two years.', link: 'https://www.nj.gov/treasury/purchase/forms.shtml', match: /chapter 51|executive order 333|eo 333|political contribution/i },
  { id: 'nj_aa', name: 'NJ Affirmative Action evidence (AA-302 or certificate of employee information report)', scope: 'nj', months: 36, how: 'NJ Division of Purchase and Property, Contract Compliance and Audit Unit.', link: 'https://www.nj.gov/treasury/contract_compliance/', match: /affirmative action|aa-?302|employee information report/i },
  { id: 'nj_source', name: 'NJ Source Disclosure Form', scope: 'nj', months: 12, how: 'NJSTART forms page; says where the services are performed.', link: 'https://www.nj.gov/treasury/purchase/forms.shtml', match: /source disclosure/i },
  { id: 'nj_mbe', name: 'NJ Minority Business Enterprise (MBE) affidavit or certificate', scope: 'nj', how: 'Signed MBE affidavit; the certificate if MBE status is approved in SAVI.', link: 'https://www.njportal.com/DOR/SAVI/', match: /\bmbe\b|minority business/i },
  { id: 'nj_sed', name: 'NJ socially and economically disadvantaged owner affidavit (P.L.2023, c.300)', scope: 'nj', how: 'Signed owner affidavit used for NJ disadvantaged business programs.', match: /socially and economically disadvantaged|disadvantaged (owner|business)|\bdbe\b|p\.l\. ?2023,? c\.? ?300/i },
  { id: 'nj_sbe', name: 'NJ Small Business Enterprise (SBE) certificate', scope: 'nj', months: 36, how: 'NJ Selective Assistance Vendor Information (SAVI) portal.', link: 'https://www.njportal.com/DOR/SAVI/', match: /\bsbe\b|\bwbe\b|small business enterprise/i },
  { id: 'gsa_pathways', name: 'GSA Pathways to Success training (completed within the past year)', scope: 'gsa', months: 12, how: 'Mandatory 3-4 hour GSA training; you acknowledge it in eOffer.', link: 'https://www.gsa.gov/buy-through-us/purchasing-programs/multiple-award-schedule/help-with-mas-contracts-to-sell-to-government/roadmap-to-get-a-mas-contract', match: /pathways to success/i },
  { id: 'gsa_readiness', name: 'GSA MAS readiness assessment (within the past year)', scope: 'gsa', months: 12, how: 'Completed by a company employee who is an Authorized Negotiator.', link: 'https://www.gsa.gov/sell-to-government/step-1-learn-about-government-contracting/how-to-access-contract-opportunities/help-with-mas-contracts-to-sell-to-government/roadmap-to-get-a-mas-contract/readiness-assessment-for-mas-offerors', match: /readiness assessment/i },
  { id: 'gsa_financials', name: 'Financial statements, two most recent years', scope: 'gsa', months: 12, how: 'Balance sheet and income statement; firms with under two years may give other proof of financial responsibility.', match: /financial statement|balance sheet|income statement|financial responsibility/i },
  { id: 'gsa_pricing', name: 'Commercial pricing for the MAS price proposal', scope: 'gsa', months: 12, how: 'Your commercial rates and discounts on the GSA price template; benchmark them with Labor rates.', match: /price proposal|commercial sales practices|pricing template|price narrative/i },
  { id: 'gsa_pastperf', name: 'Past performance evidence for the MAS offer', scope: 'gsa', months: 36, how: 'As the MAS solicitation and SIN table require (for example a past performance report or project descriptions).', match: /past performance (report|evaluation|survey)|cpars/i },
];

const ymd = (d: Date) => d.toISOString().slice(0, 10);

export function statusOf(doc: any, today: string) {
  if (!doc) return 'missing';
  if (doc.expires && doc.expires < today) return 'expired';
  if (doc.expires && doc.expires <= ymd(new Date(Date.parse(today) + 30 * 864e5))) return 'expiring';
  return 'on_file';
}

async function vaultDocs(db: Db, ws: string) {
  const rows = await db.select('documents', `select=id,name,slot,issued,expires,size_bytes,created_at,uploaded_by,notes&workspace_id=eq.${ws}&kind=eq.compliance&order=created_at.desc`);
  const cur: Record<string, any> = {}; const history: Record<string, any[]> = {};
  for (const r of rows) { if (!r.slot) continue; if (!cur[r.slot]) cur[r.slot] = r; else (history[r.slot] ||= []).push(r); }
  return { cur, history };
}

export async function vaultState(db: Db, ws: string) {
  const today = ymd(new Date());
  const { cur, history } = await vaultDocs(db, ws);
  const slots = SLOTS.map(s => ({ id: s.id, name: s.name, scope: s.scope, always: !!s.always, months: s.months || null, how: s.how, link: s.link || '', doc: cur[s.id] || null, older: (history[s.id] || []).length, status: statusOf(cur[s.id], today) }));
  const count = (st: string) => slots.filter(s => s.status === st).length;
  return { slots, summary: { onFile: count('on_file'), expiring: count('expiring'), expired: count('expired'), missing: count('missing') }, today };
}

const scopeOf = (o: Partial<Opportunity>) => (o.source === 'NJSTART' ? 'nj' : 'federal');

/** The vault documents a bid needs: those its requirements mention, plus the ones its kind of buyer always asks for. */
export async function packageDocs(db: Db, ws: string, o: Opportunity) {
  const today = ymd(new Date());
  const [[rq], { cur }] = await Promise.all([
    db.select('requirements', `select=tabs&workspace_id=eq.${ws}&opportunity_id=eq.${enc(o.id)}`),
    vaultDocs(db, ws),
  ]);
  const reqs = Object.values<any[]>(rq?.tabs || {}).flat();
  const sc = scopeOf(o);
  const need = SLOTS.filter(s => (s.scope === sc || s.scope === 'all') && (s.always || reqs.some(r => s.match.test(r.text || '') || s.match.test(r.ref || ''))));
  return need.map(s => {
    const hit = reqs.find(r => s.match.test(r.text || ''));
    return { slot: s.id, name: s.name, why: hit ? `Named in the requirements: "${String(hit.text).slice(0, 120)}"` : `Standard for ${sc === 'nj' ? 'New Jersey' : 'federal'} awards`, mandatory: hit ? hit.mandatory !== false : true, status: statusOf(cur[s.id], today), doc: cur[s.id] ? { id: cur[s.id].id, name: cur[s.id].name, expires: cur[s.id].expires } : null, how: s.how, link: s.link || '' };
  });
}

/** Records issue and expiry dates on an uploaded vault file. */
export async function setDates(db: Db, ws: string, id: string, b: any) {
  const p: any = {};
  for (const k of ['issued', 'expires']) if (b[k] !== undefined) p[k] = /^\d{4}-\d{2}-\d{2}$/.test(b[k] || '') ? b[k] : null;
  if (typeof b.notes === 'string') p.notes = b.notes.slice(0, 500);
  await db.update('documents', `workspace_id=eq.${ws}&id=eq.${enc(id)}&kind=eq.compliance`, p);
  return { ok: true };
}

/** One zip with everything for a submission: response, compliance matrix, every vault document the bid needs, and a manifest. */
export async function bundle(env: Env, db: Db, ws: string, id: string) {
  const [[o], [rq], [d], profileRow] = await Promise.all([
    db.select<Opportunity>('opportunities', `select=*&workspace_id=eq.${ws}&id=eq.${enc(id)}`),
    db.select('requirements', `select=overview,tabs&workspace_id=eq.${ws}&opportunity_id=eq.${enc(id)}`),
    db.select('drafts', `select=fields&workspace_id=eq.${ws}&opportunity_id=eq.${enc(id)}`),
    db.select('capture_profiles', `select=data&workspace_id=eq.${ws}`),
  ]);
  if (!o) throw new HttpError(404, 'Bid not found.');
  const files: Record<string, Uint8Array> = {};
  const fields: any[] = d?.fields || [];
  if (fields.length) {
    const blocks: { h?: 1 | 2 | 3; text: string }[] = [{ text: `${o.number || ''} · ${o.agency || ''} · Due ${o.due || ''}` }, { text: `Submitted by ${profileRow[0]?.data?.legalName || 'CloudOneSoftware LLC'} as prime contractor.` }];
    for (const s of [...new Set(fields.map(x => x.section))]) { blocks.push({ h: 2, text: s }); for (const x of fields.filter(y => y.section === s)) blocks.push({ h: 3, text: x.label }, { text: x.value }); }
    files['01 Response.docx'] = docx(o.title, blocks);
  }
  if (rq) {
    const rows: (string | number)[][] = [['Area', 'Requirement', 'Mandatory', 'Reference', 'Status']];
    for (const [k, v] of Object.entries<any[]>(rq.tabs || {})) for (const x of v) rows.push([k, x.text, x.mandatory ? 'Yes' : 'No', x.ref, ({ met: 'Met', gap: 'Gap', open: 'Confirm' } as any)[x.status] || x.status]);
    files['02 Compliance matrix.xlsx'] = xlsx('Compliance matrix', rows);
  }
  const need = await packageDocs(db, ws, o);
  const manifest: string[] = [`Submission bundle: ${o.title}`, `${o.number || ''} · ${o.agency || ''} · due ${o.due || 'n/a'}`, `Built ${new Date().toISOString()}`, '', 'Required documents:'];
  let n = 3;
  for (const x of need) {
    if (x.doc && x.status !== 'expired') {
      const [row] = await db.select('documents', `select=r2_key,name&workspace_id=eq.${ws}&id=eq.${enc(x.doc.id)}`);
      const obj = row && String(row.r2_key).startsWith(ws + '/') && await env.DOCS.get(row.r2_key);
      if (obj) { const name = `${String(n++).padStart(2, '0')} ${x.name.replace(/[^\w .()-]/g, ' ').replace(/\s+/g, ' ').slice(0, 80)} - ${row.name}`; files[name] = new Uint8Array(await obj.arrayBuffer()); manifest.push(`  [in bundle] ${x.name}${x.doc.expires ? ` (expires ${x.doc.expires})` : ''}`); continue; }
    }
    manifest.push(`  [${x.status === 'expired' ? 'EXPIRED, not included' : 'MISSING'}] ${x.name} — ${x.how}${x.link ? ' ' + x.link : ''}`);
  }
  const ov: any = rq?.overview || {};
  if (ov.method || ov.portalUrl) manifest.push('', `How to submit: ${ov.method || ''} ${ov.portalUrl || ''}`.trim());
  manifest.push('', 'CloudGovSI prepared this bundle. A person reviews it, signs where required, and submits it on the portal.');
  files['00 README.txt'] = strToU8(manifest.join('\r\n'));
  await db.audit(ws, 'export', `${id} submission bundle (${Object.keys(files).length} files)`);
  const name = String(o.number || o.title).replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'bundle';
  return new Response(zipSync(files), { headers: { 'content-type': 'application/zip', 'content-disposition': `attachment; filename="${name}-submission-bundle.zip"`, 'cache-control': 'no-store' } });
}
