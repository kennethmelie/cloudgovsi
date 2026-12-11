/**
 * Reconciles the capture profile with the company's live SAM.gov entity registration (public data,
 * Entity Management API v3): registration status and expiry, CAGE, legal name, address, NAICS and PSC codes and the
 * small-business flag SAM records for each code. SAM.gov is the source of truth for these fields.
 */
import { Db } from '../db';
import { Env, HttpError } from '../types';

export type SamEntity = {
  uei: string; cage: string; legalName: string; dba: string; status: string; expires: string; activated: string;
  purpose: string; naics: { code: string; small: boolean; primary: boolean; desc: string }[]; psc: string[]; address: string; checkedAt: string;
};

export async function samEntity(env: Env, uei: string): Promise<SamEntity> {
  if (!env.SAM_API_KEY) throw new HttpError(400, 'Add your SAM.gov API key in Alerts & integrations first.');
  const q = new URLSearchParams({ api_key: env.SAM_API_KEY, ueiSAM: uei, includeSections: 'entityRegistration,coreData,assertions' });
  const r = await fetch('https://api.sam.gov/entity-information/v3/entities?' + q, { signal: AbortSignal.timeout(30000) });
  const j: any = await r.json().catch(() => ({}));
  if (!r.ok) throw new HttpError(502, 'SAM.gov entity lookup: ' + String(j?.error?.message || j?.message || 'HTTP ' + r.status).slice(0, 200));
  const e = (j.entityData || [])[0];
  if (!e) throw new HttpError(404, `SAM.gov has no public registration for UEI ${uei}.`);
  const reg = e.entityRegistration || {}; const core = e.coreData || {}; const gs = e.assertions?.goodsAndServices || {};
  const a = core.physicalAddress || {};
  return {
    uei: reg.ueiSAM || uei, cage: reg.cageCode || '', legalName: reg.legalBusinessName || '', dba: reg.dbaName || '',
    status: reg.registrationStatus || '', expires: (reg.registrationExpirationDate || '').slice(0, 10), activated: (reg.activationDate || '').slice(0, 10),
    purpose: reg.purposeOfRegistrationDesc || '',
    naics: (gs.naicsList || []).map((n: any) => ({ code: String(n.naicsCode), small: n.sbaSmallBusiness === 'Y', primary: String(n.naicsCode) === String(gs.primaryNaics), desc: n.naicsDescription || '' })),
    psc: (gs.pscList || []).map((x: any) => String(x.pscCode || '')).filter(Boolean),
    address: [a.addressLine1, a.city, a.stateOrProvinceCode, String(a.zipCode || '').slice(0, 5)].filter(Boolean).join(', '),
    checkedAt: new Date().toISOString(),
  };
}

/** Compares and, where SAM.gov is authoritative, updates the profile. Returns what changed and what differs. */
export async function reconcileProfile(env: Env, db: Db, ws: string, apply = true) {
  const [row] = await db.select('capture_profiles', `select=data&workspace_id=eq.${ws}`);
  const p: any = row?.data || {};
  if (!p.uei) throw new HttpError(400, 'Add the UEI to the capture profile first.');
  const s = await samEntity(env, String(p.uei).trim());
  const today = new Date().toISOString().slice(0, 10);
  const issues: { field: string; profile: string; sam: string; action: string }[] = [];
  const small = s.naics.filter(n => n.small).map(n => n.code);
  const all = s.naics.map(n => n.code);
  const mine: string[] = Array.isArray(p.naics) ? p.naics.map(String) : [];
  const notOnSam = mine.filter(c => !all.includes(c));
  const notInProfile = all.filter(c => !mine.includes(c));
  if (s.status && !/active/i.test(s.status)) issues.push({ field: 'Registration', profile: '', sam: s.status, action: 'Renew in SAM.gov: an inactive registration makes every federal bid ineligible.' });
  if (s.expires && s.expires < new Date(Date.now() + 60 * 864e5).toISOString().slice(0, 10)) issues.push({ field: 'Registration expiry', profile: '', sam: s.expires, action: s.expires < today ? 'Expired. Renew in SAM.gov now.' : 'Renew in SAM.gov before it lapses (renewal can take weeks).' });
  if (p.cage && s.cage && p.cage !== s.cage) issues.push({ field: 'CAGE', profile: p.cage, sam: s.cage, action: 'Profile updated to the SAM.gov CAGE.' });
  if (s.legalName && p.legalName && p.legalName.replace(/\W/g, '').toLowerCase() !== s.legalName.replace(/\W/g, '').toLowerCase()) issues.push({ field: 'Legal name', profile: p.legalName, sam: s.legalName, action: 'Use the SAM.gov legal name exactly on every form.' });
  if (notOnSam.length) issues.push({ field: 'NAICS', profile: notOnSam.join(', '), sam: 'not on registration', action: 'Add these codes to the SAM.gov registration, or bids under them will flag. Small-business status cannot be claimed for codes not registered.' });
  if (!s.psc.length) issues.push({ field: 'PSC', profile: '', sam: 'none on registration', action: 'Add FSC/PSC codes to the SAM.gov registration: buyers search by them, and DoD\'s DIB/GIB-ready criteria (APEX Goals and Metrics 2.1) require them.' });
  if (notInProfile.length) issues.push({ field: 'NAICS', profile: 'missing', sam: notInProfile.join(', '), action: 'Added to the profile so scans and scoring use them.' });
  const sizeStatus = small.length ? `Small business under NAICS ${small.join(', ')} (per SAM.gov registration, checked ${today})` : `SAM.gov shows no NAICS code with small business status (checked ${today})`;
  if (p.sizeStatus !== sizeStatus) issues.push({ field: 'Size status', profile: p.sizeStatus || '', sam: sizeStatus, action: 'Profile updated from SAM.gov.' });
  if (apply) {
    const next = { ...p, cage: s.cage || p.cage, sizeStatus, naics: [...new Set([...mine, ...notInProfile])], samRegistration: { status: s.status, expires: s.expires, activated: s.activated, legalName: s.legalName, smallUnder: small, allNaics: all, psc: s.psc, address: s.address, checkedAt: s.checkedAt }, updatedAt: new Date().toISOString() };
    await db.upsert('capture_profiles', { workspace_id: ws, data: next, updated_at: new Date().toISOString() }, 'workspace_id');
    await db.audit(ws, 'reconcile', `profile vs SAM.gov: ${issues.length} difference${issues.length === 1 ? '' : 's'}; registration ${s.status} to ${s.expires}; small under ${small.join('/') || 'none'}`);
  }
  return { entity: s, issues };
}
