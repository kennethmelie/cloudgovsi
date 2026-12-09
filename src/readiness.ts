/**
 * What an APEX center teaches new contractors, done from the company's own data:
 *  - SBA certifications through MySBA Certifications (8(a), WOSB/EDWOSB, HUBZone, VetCert SDVOSB/VOSB, Mentor-Protégé),
 *    with how many bids on your board each one would open;
 *  - New Jersey state contracting readiness (NJSTART, registrations, SAVI certifications, required forms);
 *  - a one-page capability statement written from the profile and documents, tailored to an agency;
 *  - the center's upcoming training events, read from its public event calendar.
 */
import { claudeJSON } from './claude';
import { Db } from './db';
import { libraryFor } from './docs';
import { profileOf } from './pipeline';
import { vaultState } from './vault';
import { Env } from './types';

export const CERTS = [
  { id: '8a', name: '8(a) Business Development', match: /8\s*\(a\)/i, who: 'At least 51% owned and controlled by US citizens who are socially and economically disadvantaged; usually two years in business; personal net worth, income and asset limits apply.', gives: '8(a) set-asides and sole-source awards; a nine-year program with mentoring.', link: 'https://certify.sba.gov' },
  { id: 'wosb', name: 'Women-Owned Small Business (WOSB / EDWOSB)', match: /\bwosb\b|women[- ]owned|edwosb/i, who: 'At least 51% owned and controlled by one or more women who manage day-to-day operations; EDWOSB adds economic limits.', gives: 'WOSB and EDWOSB set-asides in industries where women-owned firms are underrepresented.', link: 'https://certify.sba.gov' },
  { id: 'hubzone', name: 'HUBZone', match: /hubzone/i, who: 'Principal office in a HUBZone and at least 35% of employees living in a HUBZone; parts of Jersey City and Hudson County are mapped zones.', gives: 'HUBZone set-asides and sole source, plus a 10% price preference in full and open competition.', link: 'https://maps.certify.sba.gov/hubzone/map' },
  { id: 'vetcert', name: 'VetCert (SDVOSB / VOSB)', match: /sdvosb|vosb|veteran/i, who: 'At least 51% owned and controlled by one or more veterans (service-disabled for SDVOSB).', gives: 'Service-disabled veteran set-asides government-wide and VA veteran set-asides (VA Vets First).', link: 'https://veterans.certify.sba.gov' },
  { id: 'mpp', name: 'SBA Mentor-Protégé Program', match: /mentor[- ]prot/i, who: 'Any small business (the protégé) with a written agreement with a larger mentor firm; SBA approves the agreement.', gives: 'Joint ventures with the mentor that can bid set-asides as small, plus help with capacity and past performance.', link: 'https://www.sba.gov/federal-contracting/contracting-assistance-programs/sba-mentor-protege-program' },
];

const ymd = (d = new Date()) => d.toISOString().slice(0, 10);

/** Which certifications the company holds or could pursue, and how many bids on the board each one opens. Pure. */
export function certState(opps: any[], vault: any[], profile: any) {
  const live = opps.filter(o => !['nobid', 'lost'].includes(o.stage) && (!o.due || o.due >= ymd()));
  const held = String(JSON.stringify(profile?.certifications || '')) + ' ' + vault.filter(v => v.id === 'sba_cert' && v.doc).map(v => v.doc.name).join(' ');
  const small = live.filter(o => /small business|\bsb\b|total small/i.test(o.set_aside || '') && !CERTS.some(c => c.match.test(o.set_aside || ''))).length;
  return {
    smallBusinessSetAsides: small,
    certs: CERTS.map(c => ({ ...c, match: undefined, bids: live.filter(o => c.match.test(o.set_aside || '')).length, held: c.match.test(held) })),
  };
}

/** New Jersey state contracting readiness from the vault and the board. Pure. */
export function njReadiness(vault: any[], opps: any[], profile: any) {
  const v = (id: string) => vault.find(s => s.id === id);
  const ok = (id: string) => ['on_file', 'expiring'].includes(v(id)?.status);
  const nj = opps.filter(o => o.source === 'NJSTART' && !['nobid', 'lost'].includes(o.stage));
  const steps = [
    { name: 'NJSTART vendor account (register, keep commodity codes current)', done: nj.length > 0 || /njstart/i.test(JSON.stringify(profile?.registrations || '')), link: 'https://www.njstart.gov' },
    { name: 'NJ Business Registration Certificate', done: ok('nj_brc'), link: 'https://www.njportal.com/DOR/BusinessRegistration/' },
    { name: 'Certificate of formation or good standing', done: ok('nj_formation'), link: 'https://www.njportal.com/DOR/BusinessRecords/' },
    { name: 'Sales and Use Tax Certificate of Authority', done: ok('nj_sales_tax'), link: 'https://www.nj.gov/treasury/taxation/' },
    { name: 'SBE, MBE or WBE certification in SAVI (state set-asides)', done: ok('nj_sbe') || ok('nj_mbe'), link: 'https://www.njportal.com/DOR/SAVI/' },
    { name: 'Ownership Disclosure, Iran, Russia/Belarus forms', done: ok('nj_ownership') && ok('nj_iran') && ok('nj_russia'), link: 'https://www.nj.gov/treasury/purchase/forms.shtml' },
    { name: 'Chapter 51 / EO 333 certification and contribution disclosure', done: ok('nj_ch51'), link: 'https://www.nj.gov/treasury/purchase/forms.shtml' },
    { name: 'Affirmative Action evidence (AA-302 or certificate)', done: ok('nj_aa'), link: 'https://www.nj.gov/treasury/contract_compliance/' },
    { name: 'Source Disclosure form', done: ok('nj_source'), link: 'https://www.nj.gov/treasury/purchase/forms.shtml' },
  ];
  return { steps, done: steps.filter(s => s.done).length, njBids: nj.length };
}

export async function readinessState(db: Db, ws: string) {
  const [profile, vault, opps] = await Promise.all([
    profileOf(db, ws), vaultState(db, ws),
    db.select('opportunities', `select=id,stage,due,set_aside,source&workspace_id=eq.${ws}&limit=3000`),
  ]);
  return { certifications: certState(opps, vault.slots, profile), nj: njReadiness(vault.slots, opps, profile) };
}

/* ---------- capability statement ---------- */

const esc = (s: any) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

export async function capabilityStatement(env: Env, db: Db, ws: string, agency = '') {
  const [profile, library, opps] = await Promise.all([
    profileOf(db, ws), libraryFor(db, ws, 30000),
    db.select('opportunities', `select=agency,title&workspace_id=eq.${ws}&stage=in.(qualify,write,ready,submitted,won)&limit=40`),
  ]);
  const p: any = profile;
  const c: any = await claudeJSON(env, env.CLAUDE_MODEL_DEEP, `Write a one-page government capability statement for this company${agency ? `, tailored to ${agency}` : ''}. Government buyers skim it in under a minute: lead with what the company does for the buyer's mission, then proof.
Use only facts in the profile and documents. Never invent customers, contracts, numbers, certifications or people. Where something standard is missing (past performance, a differentiator with proof), put it in "gaps" instead of the page.
Plain, direct, short sentences.
PROFILE: ${JSON.stringify(profile).slice(0, 15000)}
DOCUMENTS: ${JSON.stringify(library).slice(0, 25000)}
AGENCIES THE COMPANY IS PURSUING: ${JSON.stringify([...new Set(opps.map((o: any) => o.agency).filter(Boolean))].slice(0, 15))}
Return JSON: {"headline":"one line: what you do for whom","summary":"two or three sentences","competencies":["5-7 core competencies, each a short phrase"],"differentiators":["3-4, each with its proof"],"pastPerformance":[{"client":"","work":"","result":""}],"gaps":["what to add to make it stronger"]}`, 5000);
  const certs = [p.sizeStatus, ...(Array.isArray(p.certifications) ? p.certifications : [p.certifications])].filter(Boolean).map((x: any) => typeof x === 'string' ? x : x.name || JSON.stringify(x));
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Capability statement — ${esc(p.legalName || '')}</title>
<style>@page{size:letter;margin:.5in}body{font:11px/1.4 system-ui,Arial,sans-serif;color:#111;max-width:7.5in;margin:16px auto;padding:0 12px}h1{font-size:22px;margin:0}h2{font-size:12px;text-transform:uppercase;letter-spacing:.04em;color:#0b3d91;border-bottom:2px solid #0b3d91;margin:12px 0 4px;padding-bottom:2px}.top{display:flex;justify-content:space-between;gap:16px;border-bottom:4px solid #0b3d91;padding-bottom:8px}.k{color:#444}.grid{display:grid;grid-template-columns:1.4fr 1fr;gap:18px}ul{margin:4px 0;padding-left:16px}table{border-collapse:collapse;width:100%}td{padding:2px 4px;vertical-align:top}.gaps{margin-top:16px;padding:8px;border:1px dashed #b06000;color:#b06000}@media print{.gaps{display:none}}</style></head><body>
<div class="top"><div><h1>${esc(p.legalName || p.dba || '')}</h1><div class="k">${esc(c.headline || '')}</div></div><div class="k" style="text-align:right">${esc(typeof p.address === 'string' ? p.address : JSON.stringify(p.address || ''))}<br>${esc(typeof p.contact === 'string' ? p.contact : (p.contact?.email || ''))}</div></div>
<div class="grid"><div><h2>Summary</h2><p>${esc(c.summary || '')}</p><h2>Core competencies</h2><ul>${(c.competencies || []).map((x: string) => `<li>${esc(x)}</li>`).join('')}</ul><h2>Differentiators</h2><ul>${(c.differentiators || []).map((x: string) => `<li>${esc(x)}</li>`).join('')}</ul>${(c.pastPerformance || []).length ? `<h2>Past performance</h2><ul>${c.pastPerformance.map((x: any) => `<li><b>${esc(x.client)}</b>: ${esc(x.work)}${x.result ? ' — ' + esc(x.result) : ''}</li>`).join('')}</ul>` : ''}</div>
<div><h2>Company data</h2><table><tr><td>UEI</td><td>${esc(p.uei || '')}</td></tr><tr><td>CAGE</td><td>${esc(p.cage || '')}</td></tr><tr><td>NAICS</td><td>${esc((p.naics || []).join(', '))}</td></tr>${p.founded ? `<tr><td>Founded</td><td>${esc(p.founded)}</td></tr>` : ''}<tr><td>Certifications</td><td>${esc(certs.join('; ') || '—')}</td></tr></table></div></div>
${(c.gaps || []).length ? `<div class="gaps"><b>To make it stronger (not printed):</b><ul>${c.gaps.map((x: string) => `<li>${esc(x)}</li>`).join('')}</ul></div>` : ''}
</body></html>`;
  await db.audit(ws, 'capability', `capability statement drafted${agency ? ' for ' + agency.slice(0, 80) : ''}`);
  return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8', 'content-disposition': `inline; filename="capability-statement-${ymd()}.html"` } });
}

/* ---------- the center's public event calendar (eCenterDirect) ---------- */

export function parseEvent(id: string, html: string) {
  const text = html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ');
  const g = (re: RegExp) => (text.match(re) || ['', ''])[1].trim();
  const title = (html.match(/<title>([^<]+)<\/title>/i) || ['', ''])[1].replace(/&amp;/g, '&').trim();
  const md = g(/Date:\s*(\d{1,2}\/\d{1,2}\/\d{4})/);
  const [m, d, y] = md.split('/');
  return {
    id, title, date: md ? `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}` : '', time: g(/Time:\s*(.+?\))/),
    deadline: g(/Registration Deadline:\s*(.+?\))/), fee: g(/Fee:\s*(.+?)\s+Point of Contact/), format: g(/Program Format:\s*(.+?)\s+Training Topics/),
    topics: g(/Training Topics:\s*(.+?)\s+Description/), description: g(/Description:\s*(.+?)\s+(Instructions|Registration Policies)/).slice(0, 600),
  };
}

export async function centerEvents(base: string) {
  const root = new URL(base).origin;
  const r = await fetch(root + '/events', { headers: { 'user-agent': 'Mozilla/5.0 (compatible; CloudGovSI/1.0; +https://cloudgovsi.com)' }, signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error('events page answered ' + r.status);
  const ids = [...new Set([...(await r.text()).matchAll(/href="\/events\/(\d+)"/g)].map(m => m[1]))].slice(0, 12);
  const out = [];
  for (const id of ids) {
    try { const h = await (await fetch(root + '/events/' + id, { signal: AbortSignal.timeout(15000) })).text(); const e = parseEvent(id, h); if (e.title) out.push({ ...e, url: root + '/events/' + id }); } catch { /* skip one */ }
  }
  return out.filter(e => !e.date || e.date >= ymd()).sort((a, b) => a.date.localeCompare(b.date));
}

/** Refresh the center's events at most once a day; stored on the relationship row. */
export async function refreshEvents(db: Db, ws: string, rel: any, force = false) {
  const url = rel.signupUrl || rel.centerUrl || '';
  if (!/ecenterdirect\.com/.test(url)) return rel.events || [];
  if (!force && rel.eventsAt && rel.eventsAt.slice(0, 10) === ymd()) return rel.events || [];
  const events = await centerEvents(url);
  await db.update('apex_relationship', `workspace_id=eq.${ws}`, { data: { ...rel, events, eventsAt: new Date().toISOString() } });
  return events;
}

