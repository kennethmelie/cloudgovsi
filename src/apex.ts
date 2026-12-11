/**
 * APEX Accelerators: the DoD Office of Small Business Programs' free counseling network (92 centers,
 * $55M a year, 26,232 new clients and 549,519 contracts worth $64.9B in Apr 2024 – Mar 2025).
 *
 * This module keeps each workspace's working relationship with its center and checks the company
 * against the program's own goals: registrations, small business certifications, foreign ownership
 * (FOCI) awareness, cybersecurity, critical technology areas, market research, bid matching,
 * proposal review and award reporting. It produces the counselor brief and the award report the
 * center asks clients for. Nothing here submits anything to APEX; people sign up and talk to counselors.
 */
import { esc } from './html';
import { Db } from './db';
import { profileOf } from './pipeline';
import { vaultState } from './vault';
import { HttpError } from './types';
import { readinessState, refreshEvents } from './readiness';

export const PROGRAM = {
  source: 'https://business.defense.gov/Engage/News/Article/4354154/apex-accelerators-release-program-impact-data-highlighting-strategic-progress/',
  period: 'April 1, 2024 – March 31, 2025',
  centers: 92, funding: '$55M', newClients: 26232, trainingEvents: 6284, contracts: 549519, contractValue: '$64.9B', avgAward: 118231, criticalTechShare: 35,
  locator: 'https://www.apexaccelerators.us/#/',
  // DoD OSBP, "APEX Accelerators Goals and Metrics" version 2.1 (FY2025, January 2025): the measures centers report quarterly.
  version: 'Goals and Metrics 2.1',
  goals: [
    'Goal 1: Cultivate and sustain the DIB and GIB',
    'Goal 2: Increase small business certifications and participation',
    'Goal 3: Increase awareness of and compliance with foreign ownership, control, or influence (FOCI)',
    'Goal 4: Improve cybersecurity of the DIB and GIB',
    'Goal 5: Facilitate innovation for the DIB and GIB',
    'Goal 6: Strengthen the supply chain',
    'Goal 7: Capture market data in key industries',
  ],
  services: ['Suitability assessment', 'Registration help (SAM.gov, state portals, certifications)', 'Market research', 'Daily bid matching', 'Networking with buyers and primes', 'Proposal review', 'Contract performance and audit help'],
  clientDuties: ['Meet with your counselor', 'Attend events', 'Keep your company profile current', 'Answer surveys', 'Report federal, state, local and subcontract awards'],
};

/** The 21 key technology areas of critical and emerging technologies (Goals and Metrics 2.1, Appendix III); 35% of new APEX clients reported one. */
export const CRITICAL_TECH = ['Advanced and Networked Sensors, Sensing, and Signature', 'Advanced Manufacturing', 'Advanced Materials', 'Artificial Intelligence (AI)', 'Biotechnologies', 'Communication and Networking Technologies', 'Computing and Software (Advanced)', 'Cyber and Integrated Sensing', 'Directed Energy', 'Financial Technologies', 'Future Generation Wireless Technology (FutureG)', 'Gas Turbine Engine Technologies (Advanced)', 'Human-Machine Interfaces', 'Hypersonics', 'Integrated Network Systems-of-Systems', 'Microelectronics and Semiconductors', 'Nuclear Energy Technologies (Advanced)', 'Quantum Science including Quantum Information Technologies', 'Renewable Energy Generation and Storage', 'Robotics and Autonomous Systems', 'Space Technologies and Systems'];
/** Technology Readiness Levels in the exact wording of Goals and Metrics 2.1, Appendix II (from NASA). */
export const TRL = ['', 'TRL 1: Basic principles observed and reported', 'TRL 2: Technology concept/application formulated', 'TRL 3: Characteristic proof-of-concept', 'TRL 4: Component validation in laboratory environment', 'TRL 5: Component validation in relevant environment', 'TRL 6: System demonstration in relevant environment', 'TRL 7: System prototype demonstration in a real environment', 'TRL 8: Actual system "completed" and "qualified" through test and demonstration in a real environment', 'TRL 9: Actual system "proven" through successful mission operations'];

/**
 * What a session covered, in the categories centers count for Goals and Metrics 2.1. A counseling session on a topic
 * feeds the "clients counseled" measure; a training or event on it feeds the "events" measure.
 */
export const TOPICS: Record<string, { label: string; metric: string }> = {
  sam: { label: 'SAM.gov profile: NAICS, FSC/PSC, size and socioeconomic status', metric: '1.1 / 1.2a' },
  state_local: { label: 'State or local vendor registration', metric: '1.2b' },
  capability_statement: { label: 'Importance of capability statements', metric: '1.1 / 1.2a' },
  cyber: { label: 'Criticality of cybersecurity compliance', metric: '1.1 / 4.1b' },
  far52204_21: { label: 'FAR 52.204-21 and its implications', metric: '4.1a' },
  project_spectrum: { label: 'Project Spectrum', metric: '4.1c' },
  certifications: { label: '8(a), HUBZone, SDVOSB or WOSB certification', metric: '2.1-2.4' },
  mpp: { label: 'SBA or DoD Mentor-Protégé Program', metric: '2.6' },
  foci: { label: 'Foreign ownership, control, or influence (FOCI)', metric: '3.1' },
  gip: { label: 'Government-led innovation programs (SBIR/STTR, Challenge.gov, BAAs)', metric: '5.1' },
  dpa_title3: { label: 'Defense Production Act (DPA) Title III', metric: '6.1' },
  ibas: { label: 'Industrial Base Analysis and Sustainment (IBAS)', metric: '6.2' },
  critical_tech: { label: 'Critical and emerging technology (Goal 7 data)', metric: '7.1' },
};
const COUNSEL_KINDS = ['counseling', 'proposal_review', 'registration', 'bid_match', 'sblo_referral', 'other'];
const EVENT_KINDS = ['training', 'event'];
const CERT_KEYS: [string, string, string, RegExp][] = [
  ['8a', '2.1', '8(a) / SDB', /8\s*\(a\)|disadvantaged|\bsdb\b/i],
  ['hubzone', '2.2', 'HUBZone', /hubzone/i],
  ['sdvosb', '2.3', 'SDVOSB', /sdvosb|service[- ]disabled/i],
  ['wosb', '2.4', 'WOSB', /\bwosb\b|edwosb|women[- ]owned/i],
];
const DOD = /defense|\bdod\b|army|navy|air force|marine corps|space force|\bdla\b|disa|darpa|\bdha\b|missile defense|socom|transcom|national guard|corps of engineers|\bdeca\b|\bdtra\b|\bnga\b|\bdcma\b|\bdcaa\b/i;
const LOCAL = /county|city of|\bcity\b|township|borough|municipal|village|board of education|school district|authority|town of/i;
/** Who bought it, for the award report: DoD work counts toward the DIB, other federal toward GIB(F), state and local toward GIB(S/L). */
export function awardLevel(o: any): 'dod' | 'federal' | 'state' | 'local' {
  if (o.source === 'NJSTART') return LOCAL.test(o.agency || '') ? 'local' : 'state';
  if (DOD.test(o.agency || '')) return 'dod';
  if (LOCAL.test(o.agency || '') && !/federal|u\.s\.|united states|department of/i.test(o.agency || '')) return 'local';
  return 'federal';
}
const LEVEL_NAME = { dod: 'Federal (DoD): DIB', federal: 'Federal (non-DoD): GIB(F)', state: 'State: GIB(S/L)', local: 'Local: GIB(S/L)' };

/** Known centers people pick from; anyone else uses the locator. */
export const CENTERS: Record<string, { center: string; centerUrl: string; signupUrl: string; contactsUrl: string }> = {
  NJ: { center: 'NJIT APEX Accelerator', centerUrl: 'https://www.njit.edu/apex/', signupUrl: 'https://njitapex.ecenterdirect.com/signup', contactsUrl: 'https://www.njit.edu/apex/contacts' },
  // NJIT serves every NJ county except Union; Union County companies go to UCEDC's APEX Accelerator.
  'NJ-UNION': { center: 'UCEDC APEX Accelerator (Union County)', centerUrl: 'https://ucedc.com/', signupUrl: 'https://ucedc.com/contact/', contactsUrl: 'https://ucedc.com/contact/' },
};

/**
 * Money to perform an award: payroll, equipment and mobilization before the first government payment
 * (often 30+ days after an accepted invoice). UCEDC, a nonprofit lender that also runs an APEX Accelerator,
 * lends to NJ, NYC and parts of NY and PA businesses. Figures from ucedc.com/loans, checked Dec 2026.
 */
export const FINANCING = [
  { id: 'ucedc_rapid', lender: 'UCEDC', name: 'Rapid Response Loan', amount: 'Up to $10,000', terms: 'No collateral; decision in two days or less', fit: 'Small task orders and first invoices', url: 'https://ucedc.com/loans/microloans/' },
  { id: 'ucedc_primelock', lender: 'UCEDC', name: 'Prime Lock Loan', amount: 'Up to $25,000', terms: 'No collateral; rate locked at 5.0% for up to five years', fit: 'Working capital to start a new contract', url: 'https://ucedc.com/loans/microloans/' },
  { id: 'ucedc_micro', lender: 'UCEDC', name: 'Microloan', amount: 'Up to $35,000 (under 2 years in business) or $50,000 (established, profitable)', terms: 'Fixed 5.0%–7.75%, up to 6 years, as little as 10% down, no prepayment penalty', fit: 'Working capital, equipment, inventory', url: 'https://ucedc.com/loans/microloans/' },
  { id: 'ucedc_50k', lender: 'UCEDC', name: 'Loans over $50,000', amount: 'Over $50,000', terms: 'Set case by case after pre-qualification', fit: 'Larger awards and multi-year contracts', url: 'https://ucedc.com/loans/loans-over-50000/' },
  { id: 'sba_caplines', lender: 'SBA', name: 'CAPLines (Contract line, through a bank)', amount: 'Up to $5M', terms: 'Revolving or non-revolving line tied to a specific contract; set by the bank', fit: 'Large awards: fund the work, repay from contract payments', url: 'https://www.sba.gov/funding-programs/loans/7a-loans' },
  { id: 'ucedc_504', lender: 'UCEDC', name: 'SBA 504 loan', amount: 'SBA portion up to $5.5M; projects can exceed $20M with a bank', terms: 'Long-term, fixed; for real estate and major equipment', fit: 'Facility or major equipment a contract needs', url: 'https://ucedc.com/loans/products/' },
];
export const FINANCING_LINKS = { prequal: 'https://ucedc.com/loans/prequal/', checklist: 'https://ucedc.com/loans/checklist/', calculator: 'https://ucedc.com/loans/payment-calculator/' };

/** A dollar figure from text such as "$500K - $999K", "Estimated $2M", "$1,250,000": the middle of a range. */
export function parseValue(...texts: any[]): number | null {
  for (const t of texts) {
    if (typeof t === 'number' && t > 0) return t;
    const str = String(t ?? '');
    const m = [...str.matchAll(/\$\s?(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\s*(k|m|b|thousand|million|billion)?\b/gi)].map(x => {
      const n = Number(x[1].replace(/,/g, '')), u = (x[2] || '').toLowerCase();
      return n * (u.startsWith('b') ? 1e9 : u.startsWith('m') ? 1e6 : u.startsWith('k') || u === 'thousand' ? 1e3 : 1);
    }).filter(n => n >= 1000);
    if (m.length) return Math.round(m.length > 1 ? (m[0] + m[1]) / 2 : m[0]);
  }
  return null;
}

/** Which product fits a bid's estimated value, as a starting point to discuss with the lender. */
export function financingFor(value: number | null | undefined) {
  const v = Number(value) || 0;
  if (!v) return null;
  const need = Math.round(v * 0.15 / 1000) * 1000; // about two months of a one-year award's spend before the first payment
  const pick = need <= 10000 ? 'ucedc_rapid' : need <= 25000 ? 'ucedc_primelock' : need <= 50000 ? 'ucedc_micro' : need <= 500000 ? 'ucedc_50k' : 'sba_caplines';
  return { need, product: FINANCING.find(f => f.id === pick)! };
}

const STATUSES = ['not_registered', 'signed_up', 'assigned', 'active'];
const KINDS = ['counseling', 'proposal_review', 'bid_match', 'registration', 'training', 'event', 'sblo_referral', 'award_report', 'other'];
const ymd = (d = new Date()) => d.toISOString().slice(0, 10);
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86400e3);

export async function relationship(db: Db, ws: string) {
  const [r] = await db.select('apex_relationship', `select=data,updated_at,updated_by&workspace_id=eq.${ws}`);
  return r?.data || {};
}

export async function saveRelationship(db: Db, ws: string, who: string, b: any) {
  const cur = await relationship(db, ws);
  const s = (v: any, n = 200) => (typeof v === 'string' ? v.trim().slice(0, n) : undefined);
  const next: any = { ...cur };
  if (b.state && CENTERS[String(b.state).toUpperCase()] && !cur.center) Object.assign(next, CENTERS[String(b.state).toUpperCase()], { state: String(b.state).toUpperCase() });
  for (const k of ['center', 'counselorName', 'clientId', 'cmmcTarget', 'notes', 'mpp', 'ipOwner', 'productionCapacity', 'website', 'businessControls', 'pocName', 'phone']) if (s(b[k], 400) !== undefined) next[k] = s(b[k], 400);
  if (typeof b.pocEmail === 'string') { const e = b.pocEmail.trim().toLowerCase(); if (e && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) throw new HttpError(400, 'Enter a valid point-of-contact email.'); next.pocEmail = e; }
  if (b.certDates && typeof b.certDates === 'object') next.certDates = Object.fromEntries(CERT_KEYS.map(([k]) => [k, /^\d{4}-\d{2}-\d{2}$/.test(String(b.certDates[k] || '')) ? String(b.certDates[k]) : '']));
  // Details the award report needs that the bid record does not hold (prime or sub, contract number, the buyer's contact, the success story).
  if (b.award && typeof b.award === 'object' && b.award.id) {
    const a = b.award, id = String(a.id).slice(0, 200);
    const awards = { ...(cur.awards || {}) };
    awards[id] = {
      role: a.role === 'sub' ? 'sub' : 'prime', prime: s(a.prime, 200) || '',
      level: ['dod', 'federal', 'state', 'local'].includes(a.level) ? a.level : undefined,
      awardedOn: /^\d{4}-\d{2}-\d{2}$/.test(a.awardedOn || '') ? a.awardedOn : '', contractNumber: s(a.contractNumber, 120) || '',
      coName: s(a.coName, 200) || '', coPhone: s(a.coPhone, 60) || '', jobs: a.jobs === '' || a.jobs == null ? null : Math.max(0, Math.round(Number(a.jobs) || 0)),
      issue: s(a.issue, 1500) || '', contribution: s(a.contribution, 1500) || '',
    };
    next.awards = awards;
  }
  for (const k of ['ownIP', 'ipForeignLicense', 'commercial', 'responsibilityCheck', 'marketingStrategy', 'far52204_21']) if (typeof b[k] === 'boolean') next[k] = b[k];
  if (b.trl !== undefined) next.trl = Math.max(0, Math.min(9, Number(b.trl) || 0));
  if (b.employees !== undefined) next.employees = b.employees === '' ? null : Math.max(0, Math.round(Number(b.employees) || 0));
  for (const k of ['centerUrl', 'signupUrl', 'contactsUrl']) if (typeof b[k] === 'string') { if (b[k] && !/^https:\/\//.test(b[k])) throw new HttpError(400, 'Links must start with https://'); next[k] = b[k].trim().slice(0, 300); }
  if (typeof b.counselorEmail === 'string') { const e = b.counselorEmail.trim().toLowerCase(); if (e && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) throw new HttpError(400, 'Enter a valid counselor email.'); next.counselorEmail = e; }
  if (b.status && STATUSES.includes(b.status)) next.status = b.status;
  for (const k of ['signedUpOn', 'fociAttestedOn', 'sprsDate', 'nist171PlanDate', 'goal7MeetingOn']) if (typeof b[k] === 'string') next[k] = /^\d{4}-\d{2}-\d{2}$/.test(b[k]) ? b[k] : '';
  if (b.sprsScore !== undefined) { const n = Number(b.sprsScore); next.sprsScore = b.sprsScore === '' || !Number.isFinite(n) ? null : Math.max(-203, Math.min(110, Math.round(n))); }
  if (typeof b.foreignOwnership === 'boolean') next.foreignOwnership = b.foreignOwnership;
  if (Array.isArray(b.criticalTech)) next.criticalTech = b.criticalTech.filter((t: string) => CRITICAL_TECH.includes(t));
  await db.upsert('apex_relationship', { workspace_id: ws, data: next, updated_at: new Date().toISOString(), updated_by: who }, 'workspace_id');
  await db.audit(ws, 'apex', `APEX relationship updated by ${who}`);
  return next;
}

export async function logEngagement(db: Db, ws: string, who: string, b: any) {
  const kind = KINDS.includes(b.kind) ? b.kind : 'other';
  const topic = String(b.topic || '').trim().slice(0, 300);
  if (!topic) throw new HttpError(400, 'Say what the session or request was about.');
  const row = {
    workspace_id: ws, kind, topic, created_by: who,
    day: /^\d{4}-\d{2}-\d{2}$/.test(b.day || '') ? b.day : ymd(),
    notes: String(b.notes || '').slice(0, 4000) || null, next_step: String(b.next_step || '').slice(0, 400) || null,
    next_date: /^\d{4}-\d{2}-\d{2}$/.test(b.next_date || '') ? b.next_date : null,
    opportunity_id: b.opportunity_id ? String(b.opportunity_id).slice(0, 200) : null,
  };
  const topics = Array.isArray(b.topics) ? [...new Set(b.topics.map(String).filter((t: string) => TOPICS[t]))] : [];
  if (topics.length) (row as any).topics = topics; // only sent when used, so logging still works before the topics migration is applied
  const [r] = await db.insert('apex_engagements', row);
  if (kind === 'counseling') { const rel = await relationship(db, ws); if (rel.status !== 'active') await saveRelationship(db, ws, who, { status: 'active' }); }
  await db.audit(ws, 'apex', `${kind.replace('_', ' ')} logged by ${who}: ${topic.slice(0, 80)}`);
  return r;
}

export async function updateEngagement(db: Db, ws: string, id: string, b: any) {
  const p: any = {};
  if (typeof b.done === 'boolean') p.done = b.done;
  if (typeof b.notes === 'string') p.notes = b.notes.slice(0, 4000);
  if (typeof b.next_step === 'string') p.next_step = b.next_step.slice(0, 400);
  if (typeof b.next_date === 'string') p.next_date = /^\d{4}-\d{2}-\d{2}$/.test(b.next_date) ? b.next_date : null;
  if (Array.isArray(b.topics)) p.topics = [...new Set(b.topics.map(String).filter((t: string) => TOPICS[t]))];
  await db.update('apex_engagements', `workspace_id=eq.${ws}&id=eq.${Number(id)}`, p);
  return { ok: true };
}

export async function deleteEngagement(db: Db, ws: string, id: string) {
  await db.call(`/apex_engagements?workspace_id=eq.${ws}&id=eq.${Number(id)}`, { method: 'DELETE' });
  return { ok: true };
}

type Check = { id: string; goal: string; metric?: string; name: string; status: 'pass' | 'warn' | 'fail'; detail: string; fix?: string; link?: string; ask?: string };

/**
 * The suitability check an APEX counselor runs at intake, done from what the platform already knows.
 * Pure: takes the gathered facts, returns the checks (tested on its own).
 */
export function assess(f: { today: string; profile: any; rel: any; vault: any[]; opps: any[]; eng: any[]; members: any[]; cmmcBids: number }): { checks: Check[]; score: number; category: string; ready: boolean } {
  const { today, profile: p, rel, vault, opps, eng } = f;
  const slot = (id: string) => vault.find(s => s.id === id);
  const checks: Check[] = [];
  const sam = p.samRegistration || {};
  const samLeft = sam.expires ? daysBetween(today, sam.expires) : null;
  checks.push({
    id: 'sam', goal: PROGRAM.goals[0], metric: '1.1 / 1.2a', name: 'SAM.gov registration active',
    status: sam.status && /active/i.test(sam.status) && samLeft !== null && samLeft > 60 ? 'pass' : sam.status && /active/i.test(sam.status) && samLeft !== null && samLeft > 0 ? 'warn' : 'fail',
    detail: sam.status ? `${sam.status}; expires ${sam.expires}${samLeft !== null ? ` (${samLeft} days)` : ''}. UEI ${p.uei || 'not on profile'}, CAGE ${p.cage || 'not on profile'}.` : 'Not checked against SAM.gov yet.',
    fix: samLeft !== null && samLeft <= 60 ? 'Renew in SAM.gov now; renewal can take weeks. Your counselor can review it with you.' : sam.status ? undefined : 'Run "Check SAM.gov" in Workspace & team.',
    link: 'https://sam.gov/workspace', ask: samLeft !== null && samLeft <= 60 ? 'Review my SAM.gov renewal before it lapses.' : undefined,
  });
  const naics: string[] = (p.naics || []).map(String);
  const small: string[] = sam.smallUnder || [];
  const notSmall = naics.filter(n => (sam.allNaics || naics).includes(n) && !small.includes(n));
  checks.push({
    id: 'size', goal: PROGRAM.goals[0], metric: '1.1 / 1.2a', name: 'Small under each NAICS code you bid',
    status: !sam.status ? 'warn' : notSmall.length ? 'warn' : 'pass',
    detail: !sam.status ? 'Size not checked yet.' : notSmall.length ? `SAM.gov shows the company not small under ${notSmall.join(', ')}.` : `Small under ${small.join(', ') || 'all listed codes'}.`,
    fix: notSmall.length ? 'Check the size answers (employees or average revenue) for those codes in SAM.gov reps and certs.' : undefined,
    ask: notSmall.length ? `Help me confirm my size standard under ${notSmall.join(', ')}.` : undefined,
  });
  const certs = ['sba_cert', 'nj_sbe', 'nj_mbe'].map(slot).filter(s => s && ['on_file', 'expiring'].includes(s.status));
  checks.push({
    id: 'certs', goal: PROGRAM.goals[1], metric: '2.1-2.4', name: 'Small business certifications on file',
    status: certs.length ? (certs.some(c => c.status === 'expiring') ? 'warn' : 'pass') : 'warn',
    detail: certs.length ? certs.map(c => c.name.split('(')[0].trim()).join('; ') : 'No SBA or state certification in the vault.',
    fix: certs.length ? undefined : 'Ask your counselor which SBA programs (8(a), WOSB, HUBZone, SDVOSB) or state certifications you qualify for.',
    ask: certs.length ? undefined : 'Which certifications do I qualify for?',
  });
  const fociAge = rel.fociAttestedOn ? daysBetween(rel.fociAttestedOn, today) : null;
  checks.push({
    id: 'foci', goal: PROGRAM.goals[2], metric: '3.1', name: 'Foreign ownership, control or influence (FOCI) reviewed',
    status: fociAge !== null && fociAge <= 365 ? (rel.foreignOwnership ? 'warn' : 'pass') : 'fail',
    detail: fociAge === null ? 'Not recorded.' : `Reviewed ${rel.fociAttestedOn}: ${rel.foreignOwnership ? 'foreign ownership or influence reported' : 'no foreign ownership, control or influence'}.`,
    fix: fociAge === null || fociAge > 365 ? 'Record who owns and controls the company (and any foreign investors, loans or board seats) below; review it each year.' : rel.foreignOwnership ? 'Talk to your counselor about mitigation before bidding DoD work.' : undefined,
    ask: rel.foreignOwnership ? 'Walk me through FOCI mitigation.' : undefined,
  });
  const sprsAge = rel.sprsDate ? daysBetween(rel.sprsDate, today) : null;
  checks.push({
    id: 'nist', goal: PROGRAM.goals[3], metric: '4.1b', name: 'NIST SP 800-171 score posted in SPRS (DFARS 252.204-7019/7020)',
    status: sprsAge !== null && sprsAge <= 3 * 365 && rel.sprsScore != null ? (rel.sprsScore >= 88 ? 'pass' : 'warn') : f.cmmcBids ? 'fail' : 'warn',
    detail: rel.sprsScore != null && rel.sprsDate ? `Score ${rel.sprsScore} of 110, posted ${rel.sprsDate}.` : `No SPRS score recorded.${f.cmmcBids ? ` ${f.cmmcBids} of your bids ${f.cmmcBids === 1 ? 'names' : 'name'} DFARS 252.204-7012/7019/7021 or CMMC.` : ''}`,
    fix: sprsAge === null ? 'Do the NIST SP 800-171 self-assessment and post the score in SPRS (through PIEE) before bidding DoD work that handles CUI.' : sprsAge > 3 * 365 ? 'The score is more than three years old; reassess.' : undefined,
    link: 'https://piee.eb.mil', ask: sprsAge === null ? 'Help me plan the NIST 800-171 self-assessment.' : undefined,
  });
  checks.push({
    id: 'cmmc', goal: PROGRAM.goals[3], metric: '4.1b', name: 'CMMC level chosen for your DoD work',
    status: rel.cmmcTarget ? 'pass' : f.cmmcBids ? 'fail' : 'warn',
    detail: rel.cmmcTarget ? `Target: ${rel.cmmcTarget}.` : 'No CMMC target recorded.',
    fix: rel.cmmcTarget ? undefined : 'Level 1 for federal contract information only; Level 2 when you handle CUI. Record your target below.',
    link: 'https://dodcio.defense.gov/CMMC/',
  });
  checks.push({
    id: 'ctech', goal: PROGRAM.goals[6], metric: '7.1', name: 'Critical Technology Areas identified',
    status: (rel.criticalTech || []).length ? 'pass' : 'warn',
    detail: (rel.criticalTech || []).length ? rel.criticalTech.join('; ') : 'None chosen. 35% of new APEX clients work in at least one.',
    fix: (rel.criticalTech || []).length ? undefined : 'Pick the areas your work supports below; counselors use them to match you to DoD programs.',
  });
  const cap = slot('capability');
  checks.push({
    id: 'capability', goal: PROGRAM.goals[0], metric: '1.1 / 1.2a', name: 'Capability statement current',
    status: cap?.status === 'on_file' ? 'pass' : cap?.status === 'expiring' ? 'warn' : 'fail',
    detail: cap?.doc ? `${cap.doc.name}${cap.doc.expires ? `, review by ${cap.doc.expires}` : ''}.` : 'Not in the vault.',
    fix: cap?.status === 'on_file' ? undefined : 'Upload it to the vault; ask your counselor to review it.', ask: cap?.status === 'on_file' ? 'Review my capability statement.' : undefined,
  });
  const forecasts = opps.filter(o => o.type === 'Forecast').length;
  checks.push({
    id: 'market', goal: 'Core service: market research', name: 'Market research: agencies that buy what you sell',
    status: forecasts >= 5 ? 'pass' : forecasts ? 'warn' : 'fail',
    detail: `${forecasts} forecast actions and ${opps.filter(o => o.type !== 'Forecast').length} live notices on your board.`,
    fix: forecasts >= 5 ? undefined : 'Add agency forecasts under Forecasts & news.',
  });
  const qualified = opps.filter(o => ['qualify', 'write', 'ready'].includes(o.stage)).length;
  checks.push({
    id: 'bids', goal: 'Core service: bid matching', name: 'Bid matching working',
    status: qualified ? 'pass' : 'warn', detail: `${qualified} bids in qualify, write or ready. APEX bid-match emails sent to your bid inbox are read automatically.`,
    fix: qualified ? undefined : 'Ask your counselor to turn on bid matching to your CloudGovSI bid inbox.', ask: 'Send my bid matches to my CloudGovSI bid inbox.',
  });
  const lastCounsel = eng.filter(e => e.kind === 'counseling').map(e => e.day).sort().pop();
  const counselAge = lastCounsel ? daysBetween(lastCounsel, today) : null;
  checks.push({
    id: 'counselor', goal: PROGRAM.goals[0], metric: '1.3', name: 'Counselor assigned and met in the last 90 days',
    status: rel.counselorEmail && counselAge !== null && counselAge <= 90 ? 'pass' : rel.status && rel.status !== 'not_registered' ? 'warn' : 'fail',
    detail: rel.status === 'not_registered' || !rel.status ? 'Not signed up with an APEX Accelerator yet.' : `${rel.center || 'Center'}; counselor ${rel.counselorName || rel.counselorEmail || 'not assigned yet'}; last session ${lastCounsel || 'none logged'}.`,
    fix: rel.status === 'not_registered' || !rel.status ? 'Sign up with your center (free); it takes about 10 minutes.' : !rel.counselorEmail ? 'Add your counselor below, then invite them as a free adviser seat.' : counselAge === null || counselAge > 90 ? 'Book a session; bring the counselor brief.' : undefined,
    link: rel.signupUrl || PROGRAM.locator,
  });
  const adviserIn = f.members.some(m => m.adviser);
  checks.push({
    id: 'seat', goal: 'Core service: counseling', name: 'Counselor can see your pipeline (free adviser seat)',
    status: adviserIn ? 'pass' : 'warn', detail: adviserIn ? 'An adviser has read-only access.' : 'No adviser seat yet.',
    fix: adviserIn ? undefined : 'Invite your counselor as an adviser; it is free and read-only.',
  });
  const won = opps.filter(o => o.stage === 'won');
  const reported = new Set(eng.filter(e => e.kind === 'award_report').map(e => e.opportunity_id));
  const unreported = won.filter(o => !reported.has(o.id));
  checks.push({
    id: 'awards', goal: PROGRAM.goals[1], metric: '2.1-2.4', name: 'Awards reported to your center',
    status: unreported.length ? 'fail' : 'pass',
    detail: won.length ? `${won.length} won; ${unreported.length} not reported yet.` : 'No awards yet. Report each win; it is how centers show results to DoD.',
    fix: unreported.length ? 'Download the award report and send it to your counselor, then mark it reported.' : undefined,
  });
  checks.push({
    id: 'far21', goal: PROGRAM.goals[3], metric: '4.1a', name: 'FAR 52.204-21 basic safeguarding in place (the 15 CMMC Level 1 practices)',
    status: rel.far52204_21 ? 'pass' : f.cmmcBids ? 'fail' : 'warn',
    detail: rel.far52204_21 ? 'All 15 basic safeguarding requirements implemented (self-attested).' : 'Not recorded. Any contract that handles federal contract information requires it.',
    fix: rel.far52204_21 ? undefined : 'Implement and document the 15 requirements (access control, identification, media sanitization, physical access, boundary protection, patching, malware protection); then tick it in Edit details.',
    link: 'https://www.acquisition.gov/far/52.204-21',
  });
  // DoD's own test (Goals and Metrics 2.1, Appendix I (4)): a new DIB- or GIB(F)-ready client
  //  a. has an active, complete and accurate SAM profile for its relevant (i) NAICS, (ii) FSC and PSC, (iii) socioeconomic identifiers and size;
  //  b. has been informed by the APEX Accelerator about (i) the criticality of cybersecurity compliance, (ii) the importance of capability statements.
  const m = metOn(eng);
  const samActive = !!sam.status && /active/i.test(sam.status) && (samLeft === null || samLeft > 0);
  const psc: string[] = (sam.psc || p.psc || []).map(String);
  const notOnSam = naics.filter(n => sam.allNaics && !sam.allNaics.includes(n));
  const ready = [
    ['a. Active SAM.gov registration', samActive],
    ['a.i Relevant NAICS codes on the SAM.gov profile', !!sam.allNaics?.length && !notOnSam.length],
    ['a.ii FSC/PSC codes on the SAM.gov profile', psc.length > 0],
    ['a.iii Size and socioeconomic status checked against SAM.gov', !!sam.status && Array.isArray(sam.smallUnder)],
    ['b.i Informed by the center about the criticality of cybersecurity compliance', !!(m.cyber || m.far52204_21 || m.project_spectrum)],
    ['b.ii Informed by the center about the importance of capability statements', !!m.capability_statement],
  ] as [string, boolean][];
  const missing = ready.filter(r => !r[1]).map(r => r[0]);
  const dod = opps.some(o => DOD.test(o.agency || '') && !['nobid'].includes(o.stage));
  const label = dod ? 'DIB' : 'GIB(F)';
  checks.unshift({
    id: 'dibready', goal: PROGRAM.goals[0], metric: dod ? '1.1' : '1.2a', name: `${label}-ready by DoD's definition (${PROGRAM.version}, Appendix I)`,
    status: !missing.length ? 'pass' : missing.length <= 2 ? 'warn' : 'fail',
    detail: `${ready.length - missing.length} of ${ready.length} criteria met.${missing.length ? ' Missing: ' + missing.join('; ') + '.' : ''}${dod ? ' DIB because you pursue DoD work.' : ' GIB(F) until you pursue DoD work.'}`,
    fix: !missing.length ? undefined : [!samActive || !sam.allNaics ? 'Run "Check SAM.gov" in Workspace & team' : '', notOnSam.length ? `add NAICS ${notOnSam.join(', ')} to SAM.gov` : '', !psc.length ? 'add PSC codes to SAM.gov and run the check again' : '', !(m.cyber || m.far52204_21 || m.project_spectrum) || !m.capability_statement ? 'when your counselor covers cybersecurity or capability statements, tick that topic on the session you log' : ''].filter(Boolean).join('; ') + '.',
    ask: missing.length ? `Confirm what I still need to be ${label}-ready.` : undefined,
  });
  // Appendix I (5): GIB(S/L)-ready means an active, complete and accurate profile in a state or local system.
  const stateLocal = opps.some(o => o.source === 'NJSTART') || /njstart|state|county|city|municipal/i.test(JSON.stringify(p.registrations || ''));
  const wantsSL = opps.some(o => ['state', 'local'].includes(awardLevel(o)));
  checks.splice(1, 0, {
    id: 'gibsl', goal: PROGRAM.goals[0], metric: '1.2b', name: 'GIB(S/L)-ready: profile in a state or local vendor system',
    status: stateLocal ? 'pass' : wantsSL ? 'fail' : 'warn',
    detail: stateLocal ? 'State or local vendor activity recorded (NJSTART bids or a registration on the profile). Keep the vendor profile active and its commodity codes current.' : wantsSL ? 'You track state or local bids but no state or local vendor registration is recorded.' : 'No state or local vendor registration recorded. Needed only if you sell to state or local government.',
    fix: stateLocal ? undefined : 'Register in NJSTART (and any county or city portal you bid), keeping commodity codes current.', link: stateLocal ? undefined : 'https://www.njstart.gov',
  });
  const pts = checks.reduce((a, c) => a + (c.status === 'pass' ? 1 : c.status === 'warn' ? 0.5 : 0), 0);
  const score = Math.round(pts / checks.length * 100);
  const category = checks[0].status === 'pass' ? `${label}-ready` : stateLocal ? 'GIB(S/L)-ready' : 'Not yet DIB- or GIB-ready';
  return { checks, score, category, ready: !checks.some(c => c.status === 'fail' && ['sam', 'foci', 'capability'].includes(c.id)) };
}

/** The first day each topic was covered with the center, for the "informed by the APEX Accelerator" criteria. Pure. */
export function metOn(eng: any[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const e of eng) for (const t of e.topics || []) if (!out[t] || e.day < out[t]) out[t] = e.day;
  return out;
}

async function facts(db: Db, ws: string) {
  const [profile, rel, vault, opps, eng, members, reqs] = await Promise.all([
    profileOf(db, ws), relationship(db, ws), vaultState(db, ws),
    db.select('opportunities', `select=id,title,agency,number,stage,type,award_amount,awardee,submitted_at,due,source,naics,set_aside,pwin,value_estimate,summary&workspace_id=eq.${ws}&limit=3000`),
    db.select('apex_engagements', `select=*&workspace_id=eq.${ws}&order=day.desc,id.desc&limit=500`),
    db.select('workspace_members', `select=role,adviser&workspace_id=eq.${ws}`).catch(() => []),
    db.select('requirements', `select=opportunity_id,tabs&workspace_id=eq.${ws}&limit=500`).catch(() => []),
  ]);
  const cmmcBids = reqs.filter((r: any) => /252\.204-70(12|19|20|21)|\bcmmc\b/i.test(JSON.stringify(r.tabs || {}))).length;
  return { today: ymd(), profile, rel, vault: vault.slots, opps, eng, members, cmmcBids };
}

export async function apexState(db: Db, ws: string) {
  const f = await facts(db, ws);
  const a = assess(f);
  const today = f.today;
  // Remember the first day each readiness category was met, so the record can say whether the client is a new or sustained ready client (1.1-1.3).
  const readyOn = { ...(f.rel.readyOn || {}) };
  const met = [a.checks[0].status === 'pass' ? a.category : '', a.checks.find(c => c.id === 'gibsl')?.status === 'pass' ? 'GIB(S/L)-ready' : ''].filter(Boolean);
  if (met.some(c => !readyOn[c])) {
    for (const c of met) readyOn[c] = readyOn[c] || today;
    f.rel.readyOn = readyOn;
    await db.upsert('apex_relationship', { workspace_id: ws, data: f.rel, updated_at: new Date().toISOString(), updated_by: 'CloudGovSI readiness check' }, 'workspace_id').catch(e => console.error('apex readyOn', e));
  }
  let events: any[] = f.rel.events || [];
  try { events = await refreshEvents(db, ws, f.rel); } catch (e) { console.error('apex events', e); }
  const readiness2 = await readinessState(db, ws);
  const center = f.rel.center ? f.rel : { ...(CENTERS[String(f.profile.state || 'NJ').toUpperCase()] || {}), ...f.rel };
  const won = f.opps.filter((o: any) => o.stage === 'won');
  return {
    financing: { products: FINANCING, links: FINANCING_LINKS, bids: f.opps.filter((o: any) => ['write', 'ready', 'submitted', 'won'].includes(o.stage)).map((o: any) => { const v = parseValue(Number(o.award_amount) || 0, o.value_estimate, o.summary); return { id: o.id, title: o.title, stage: o.stage, value: v, plan: financingFor(v) }; }).filter((b: any) => b.plan).sort((a: any, b: any) => (b.stage === 'won' ? 1 : 0) - (a.stage === 'won' ? 1 : 0) || b.value - a.value).slice(0, 8) },
    events, certifications: readiness2.certifications, nj: readiness2.nj,
    program: PROGRAM, criticalTech: CRITICAL_TECH, trl: TRL, kinds: KINDS, statuses: STATUSES, centers: CENTERS, topics: TOPICS,
    certKeys: CERT_KEYS.map(([k, metric, name]) => ({ k, metric, name })),
    awards: won.map((o: any) => ({ id: o.id, title: o.title, agency: o.agency, number: o.number, amount: o.award_amount, set_aside: o.set_aside, ...(f.rel.awards?.[o.id] || {}), level: f.rel.awards?.[o.id]?.level || awardLevel(o) })),
    relationship: center, readiness: a, engagements: f.eng,
    upcoming: f.eng.filter((e: any) => e.next_date && !e.done && e.next_date >= today).sort((x: any, y: any) => x.next_date.localeCompare(y.next_date)).slice(0, 5),
    asks: a.checks.filter(c => c.ask && c.status !== 'pass').map(c => c.ask),
    results: { submitted: f.opps.filter((o: any) => ['submitted', 'won', 'lost'].includes(o.stage)).length, won: won.length, value: won.reduce((s: number, o: any) => s + (Number(o.award_amount) || 0), 0), sessions: f.eng.filter((e: any) => e.kind === 'counseling').length, reviews: f.eng.filter((e: any) => e.kind === 'proposal_review').length },
  };
}


/** A printable one-page brief to bring to a counseling session. */
export async function counselorBrief(db: Db, ws: string) {
  const f = await facts(db, ws);
  const a = assess(f);
  const p = f.profile;
  const top = f.opps.filter((o: any) => ['qualify', 'write', 'ready'].includes(o.stage)).sort((x: any, y: any) => (y.pwin || 0) - (x.pwin || 0)).slice(0, 8);
  const forecasts = f.opps.filter((o: any) => o.type === 'Forecast' && (!o.due || o.due >= f.today)).slice(0, 6);
  const asks = a.checks.filter(c => c.ask && c.status !== 'pass').map(c => c.ask);
  const mark = (s: string) => (s === 'pass' ? '✓' : s === 'warn' ? '!' : '✗');
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>APEX counselor brief — ${esc(p.legalName || '')}</title>
<style>body{font:13px/1.45 system-ui,sans-serif;color:#111;max-width:780px;margin:24px auto;padding:0 16px}h1{font-size:22px;margin:0}h2{font-size:15px;margin:18px 0 6px;border-bottom:1px solid #ccc;padding-bottom:3px}table{border-collapse:collapse;width:100%}td,th{border-bottom:1px solid #e5e5e5;padding:4px 6px;text-align:left;vertical-align:top}.m{width:18px;font-weight:700}.pass{color:#137333}.warn{color:#b06000}.fail{color:#b3261e}.k{color:#555}@media print{body{margin:0}}</style></head><body>
<h1>${esc(p.legalName || 'Company')}</h1>
<div class="k">Prepared ${esc(f.today)} for ${esc(f.rel.counselorName || 'my APEX counselor')}${f.rel.center ? ', ' + esc(f.rel.center) : ''}${f.rel.clientId ? ' · Client ID ' + esc(f.rel.clientId) : ''}</div>
<h2>Company</h2><table>
<tr><td>UEI / CAGE</td><td>${esc(p.uei || '—')} / ${esc(p.cage || '—')}</td></tr>
<tr><td>SAM.gov</td><td>${esc(p.samRegistration?.status || 'not checked')}${p.samRegistration?.expires ? ', expires ' + esc(p.samRegistration.expires) : ''}</td></tr>
<tr><td>NAICS</td><td>${esc((p.naics || []).join(', '))}${p.samRegistration?.smallUnder ? ' · small under ' + esc(p.samRegistration.smallUnder.join(', ') || 'none') : ''}</td></tr>
<tr><td>Critical Technology Areas</td><td>${esc((f.rel.criticalTech || []).join('; ') || '—')}</td></tr>
<tr><td>Goal 7 data</td><td>Employees ${esc(f.rel.employees ?? '—')} · Website ${esc(f.rel.website || '—')} · Own IP ${f.rel.ownIP == null ? '—' : f.rel.ownIP ? 'yes' + (f.rel.ipForeignLicense ? ' (licensed to a foreign entity)' : '') : 'no' + (f.rel.ipOwner ? ' (owned by ' + esc(f.rel.ipOwner) + ')' : '')} · ${f.rel.commercial == null ? '' : f.rel.commercial ? 'Commercially available' + (f.rel.productionCapacity ? ', capacity ' + esc(f.rel.productionCapacity) : '') : esc(TRL[f.rel.trl || 0] || 'TRL not set')}</td></tr>
<tr><td>Cybersecurity</td><td>SPRS ${esc(f.rel.sprsScore ?? '—')}${f.rel.sprsDate ? ' (' + esc(f.rel.sprsDate) + ')' : ''} · CMMC target ${esc(f.rel.cmmcTarget || '—')}</td></tr>
</table>
<h2>Readiness: ${a.score}% · ${esc(a.category)} <span class="k">(DoD APEX ${esc(PROGRAM.version)})</span></h2><table>${a.checks.map(c => `<tr><td class="m ${c.status}">${mark(c.status)}</td><td><b>${esc(c.name)}</b>${c.metric ? ` <span class="k">[${esc(c.metric)}]</span>` : ''}<br><span class="k">${esc(c.detail)}${c.fix ? ' → ' + esc(c.fix) : ''}</span></td></tr>`).join('')}</table>
<h2>What I need help with</h2><ol>${asks.map(x => `<li>${esc(x)}</li>`).join('') || '<li>Review of my pipeline and next targets.</li>'}</ol>
<h2>Bids I am working</h2><table><tr><th>Bid</th><th>Agency</th><th>Due</th><th>Win chance</th></tr>${top.map((o: any) => `<tr><td>${esc(o.title)}${o.number ? ' <span class="k">' + esc(o.number) + '</span>' : ''}</td><td>${esc(o.agency || '')}</td><td>${esc(o.due || '')}</td><td>${o.pwin ?? ''}%</td></tr>`).join('') || '<tr><td colspan="4">None yet.</td></tr>'}</table>
<h2>Forecasts I am watching</h2><table>${forecasts.map((o: any) => `<tr><td>${esc(o.title)}</td><td>${esc(o.agency || '')}</td><td>${esc(o.due || '')}</td></tr>`).join('') || '<tr><td>None yet.</td></tr>'}</table>
<h2>History with the center</h2><table>${f.eng.slice(0, 10).map((e: any) => `<tr><td>${esc(e.day)}</td><td>${esc(e.kind.replace('_', ' '))}</td><td>${esc(e.topic)}${e.next_step ? ' → ' + esc(e.next_step) : ''}</td></tr>`).join('') || '<tr><td>First session.</td></tr>'}</table>
</body></html>`;
  return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8', 'content-disposition': `inline; filename="apex-brief-${f.today}.html"` } });
}

const csvq = (v: any) => `"${String(v ?? '').replace(/"/g, '""')}"`;
const mdy = (d?: string) => (d && /^\d{4}-\d{2}-\d{2}/.test(d) ? `${d.slice(5, 7)}/${d.slice(8, 10)}/${d.slice(0, 4)}` : '');
const usd = (n: number) => '$' + Math.round(n).toLocaleString('en-US');

/** Which of the four Goal 2 certifications the company holds, and since when (date from Edit details, else what the profile and vault show). */
function certsHeld(f: any) {
  const text = [f.profile.sizeStatus, JSON.stringify(f.profile.certifications || ''), ...f.vault.filter((v: any) => v.id === 'sba_cert' && v.doc).map((v: any) => v.doc.name)].join(' ');
  return CERT_KEYS.map(([k, metric, name, re]) => {
    const since = f.rel.certDates?.[k] || '';
    return { k, metric, name, re, held: !!since || re.test(text), since };
  });
}

/** The day the client first engaged the center: the sign-up date, else the earliest logged session. */
function firstEngaged(f: any): string {
  return f.rel.signedUpOn || f.eng.map((e: any) => e.day).sort()[0] || '';
}

/**
 * The award report: every submission and award, with the details Goals and Metrics 2.1 asks centers for (contract awards
 * to certified clients, 2.1-2.4; DIB / GIB(F) / GIB(S/L)) and the success-story fields in the APEX Accelerator
 * award-specific terms (Section G: contracting agency contact, contract number, dollar value, the issue and the center's contribution).
 */
export async function awardReport(db: Db, ws: string) {
  const f = await facts(db, ws);
  const rows = f.opps.filter((o: any) => ['submitted', 'won', 'lost'].includes(o.stage));
  const reported = new Set(f.eng.filter((e: any) => e.kind === 'award_report').map((e: any) => e.opportunity_id));
  const certs = certsHeld(f);
  const head = ['Status', 'Award date', 'Contract or award number', 'Solicitation number', 'Title', 'Buying agency', 'Level (DIB / GIB(F) / GIB(S/L))', 'Prime or subcontract', 'Prime contractor (if subcontract)', 'Award amount (USD)', 'NAICS', 'Set-aside', 'Client certifications at award (G&M 2.1-2.4)', 'Contracting agency point of contact', 'Point of contact phone', 'Jobs created or retained', 'Issue (success story)', "Center's contribution and results (success story)", 'Proposal submitted', 'Source', 'Reported to APEX'];
  const csv = [head.map(csvq).join(',')].concat(rows.map((o: any) => {
    const d = f.rel.awards?.[o.id] || {};
    const won = o.stage === 'won';
    const at = d.awardedOn || '';
    const held = won ? certs.filter(c => c.held && (!c.since || !at || c.since <= at)).map(c => c.name).join('; ') : '';
    return [won ? 'Awarded' : o.stage === 'lost' ? 'Not awarded' : 'Submitted', mdy(at), d.contractNumber, o.number, o.title, o.agency, LEVEL_NAME[(d.level || awardLevel(o)) as keyof typeof LEVEL_NAME], won ? (d.role === 'sub' ? 'Subcontract' : 'Prime') : '', d.role === 'sub' ? d.prime : '', won ? o.award_amount : '', o.naics, o.set_aside, held, d.coName, d.coPhone, d.jobs ?? '', d.issue, d.contribution, mdy((o.submitted_at || '').slice(0, 10)), o.source, won ? (reported.has(o.id) ? 'Yes' : 'No') : ''].map(csvq).join(',');
  })).join('\n');
  return new Response(csv, { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="apex-award-report-${f.today}.csv"` } });
}

/**
 * The client's record laid out item by item as in DoD's APEX Accelerators Goals and Metrics 2.1 (FY2025): readiness
 * (1.1-1.3 and Appendix I), certifications and awards (2.1-2.4), SBLO referrals (2.5), Mentor-Protégé (2.6), FOCI (3.1),
 * cybersecurity (4.1a-d), innovation programs (5.1), DPA Title III and IBAS (6.1, 6.2) and the Goal 7 data collection
 * points (Appendix II, 1-12). Counts come from the sessions and events logged with the center and their topics.
 * The client downloads it and chooses to send it; nothing goes to the center on its own.
 */
export async function metricsRecord(db: Db, ws: string) {
  const f = await facts(db, ws);
  const a = assess(f);
  const p: any = f.profile, r = f.rel;
  const by = (id: string) => a.checks.find(c => c.id === id);
  const won = f.opps.filter((o: any) => o.stage === 'won');
  const first = firstEngaged(f);
  const readyOn = r.readyOn || {};
  const tagged = (t: string, kinds: string[]) => f.eng.filter((e: any) => kinds.includes(e.kind) && (e.topics || []).includes(t));
  const list = (l: any[]) => (l.length ? `${l.length}: ${l.map((e: any) => `${mdy(e.day)} ${e.topic}`).join('; ')}` : '0');
  const counseled = (t: string) => list(tagged(t, COUNSEL_KINDS));
  const events = (...t: string[]) => list(f.eng.filter((e: any) => EVENT_KINDS.includes(e.kind) && t.some(x => (e.topics || []).includes(x))));
  const metNow = (cat: string) => (cat === 'GIB(S/L)-ready' ? by('gibsl')?.status === 'pass' : a.category === cat);
  const newOrSustained = (cat: string) => !readyOn[cat] ? (metNow(cat) ? 'Met today; first date not recorded yet (open the APEX page to record it)' : 'Not met') : first && readyOn[cat] > first ? `New: first met ${mdy(readyOn[cat])}, after first engaging the center ${mdy(first)}` : `Sustained: met ${mdy(readyOn[cat])}${first ? `, first engaged ${mdy(first)}` : ''}`;
  const certs = certsHeld(f);
  const contact = typeof p.contact === 'string' ? p.contact : [p.contact?.name, p.contact?.email].filter(Boolean).join(', ');
  const t7 = metOn(f.eng).critical_tech;
  const rows: [string, string, any][] = [
    ['Record', 'Prepared', mdy(f.today)], ['Record', 'Measures', `DoD OSBP APEX Accelerators ${PROGRAM.version} (FY2025)`],
    ['Record', 'Company', p.legalName || ''], ['Record', 'UEI / CAGE', `${p.uei || ''} / ${p.cage || ''}`], ['Record', 'Center / client ID', `${r.center || ''} / ${r.clientId || ''}`],
    ['Record', 'First engaged with the center', mdy(first)],
    ['1.1-1.3', 'Readiness category today', a.category],
    ['Appendix I (4)', `${by('dibready')?.name || ''}`, by('dibready')?.detail || ''],
    ['Appendix I (5)', 'GIB(S/L)-ready: state or local system profile', by('gibsl')?.detail || ''],
    ['1.1', 'DIB-ready: new or sustained', newOrSustained('DIB-ready')],
    ['1.2a', 'GIB(F)-ready: new or sustained', newOrSustained('GIB(F)-ready')],
    ['1.2b', 'GIB(S/L)-ready: new or sustained', newOrSustained('GIB(S/L)-ready')],
    ['1.3d', 'Assisted, not yet DIB- or GIB-ready', a.category.startsWith('Not') && by('gibsl')?.status !== 'pass' ? 'Yes' : 'No'],
    ...certs.flatMap(c => {
      const during = won.filter((o: any) => { const at = r.awards?.[o.id]?.awardedOn || ''; return c.held && (!c.since || !at || c.since <= at); });
      return [
        [c.metric, `${c.name} certified`, c.held ? `Yes${c.since ? ', since ' + mdy(c.since) : ''}` : 'No'],
        [c.metric, `New ${c.name} since engaging the center`, c.held && c.since && first ? (c.since >= first ? 'Yes' : 'No') : c.held ? 'Certification date not recorded' : 'No'],
        [c.metric, `Contract awards while ${c.name} certified (count / USD / numbers)`, c.held ? `${during.length} / ${usd(during.reduce((s: number, o: any) => s + (Number(o.award_amount) || 0), 0))} / ${during.map((o: any) => r.awards?.[o.id]?.contractNumber || o.number || o.title).join('; ')}` : 'n/a'],
      ] as [string, string, any][];
    }),
    ['2.5', 'Referrals to prime contractors\' Small Business Liaison Offices (SBLOs)', list(f.eng.filter((e: any) => e.kind === 'sblo_referral'))],
    ['2.6a', 'Counseled on SBA and DoD Mentor-Protégé Program', counseled('mpp')],
    ['2.6b', 'Mentor-Protégé training events attended', events('mpp')],
    ['2.6', 'Mentor-Protégé agreement in place', r.mpp || 'None recorded'],
    ['3.1a', 'Counseled on FOCI', counseled('foci')],
    ['3.1b', 'FOCI training or events attended', events('foci')],
    ['3.1', 'Ownership reviewed / foreign ownership, control or influence', `${mdy(r.fociAttestedOn) || 'Not recorded'} / ${r.foreignOwnership ? 'Yes' : 'No'}`],
    ['4.1a', 'Counseled on FAR 52.204-21 and its implications', counseled('far52204_21')],
    ['4.1b', 'Counseled on the importance of cybersecurity', counseled('cyber')],
    ['4.1c', 'Project Spectrum training or events attended', events('project_spectrum')],
    ['4.1d', 'Other cybersecurity training or events attended', events('cyber', 'far52204_21')],
    ['4.1', 'Company status: FAR 52.204-21 / SPRS score and date / CMMC target', `${r.far52204_21 ? 'Implemented (self-attested)' : 'Not recorded'} / ${r.sprsScore ?? '—'} ${mdy(r.sprsDate)} / ${r.cmmcTarget || '—'}`],
    ['5.1a', 'Counseled on Government-led Innovation Programs (SBIR/STTR, Challenge.gov, BAAs)', counseled('gip')],
    ['5.1b', 'Innovation program training or events attended', events('gip')],
    ['6.1a', 'Counseled on DPA Title III', counseled('dpa_title3')],
    ['6.1b', 'DPA Title III training or events attended', events('dpa_title3')],
    ['6.2a', 'Counseled on IBAS', counseled('ibas')],
    ['6.2b', 'IBAS training or events attended', events('ibas')],
    ['7.1', 'Working on critical and emerging technologies', (r.criticalTech || []).length ? 'Yes' : 'No'],
    ['Appendix II 1*', 'Meeting date (MM/DD/YYYY)', mdy(r.goal7MeetingOn || t7)],
    ['Appendix II 2*', 'Company name', p.legalName || p.dba || ''],
    ['Appendix II 3*', 'Point of contact (name and email address)', [r.pocName, r.pocEmail].filter(Boolean).join(', ') || contact],
    ['Appendix II 4*', 'Key technology area(s)', (r.criticalTech || []).join('; ')],
    ['Appendix II 5*', 'Own Intellectual Property (IP)? (Yes/No)', r.ownIP == null ? '' : r.ownIP ? 'Yes' : 'No'],
    ['Appendix II 5a*', 'If Yes, does the company license its technology to a foreign national or entity?', r.ownIP ? (r.ipForeignLicense ? 'Yes' : 'No') : ''],
    ['Appendix II 5b*', 'If No, what organization owns the IP?', r.ownIP === false ? r.ipOwner || '' : ''],
    ['Appendix II 6*', 'Commercially available? (Yes/No)', r.commercial == null ? '' : r.commercial ? 'Yes' : 'No'],
    ['Appendix II 6a*', 'If Yes, what is the annual production capacity?', r.commercial ? r.productionCapacity || '' : ''],
    ['Appendix II 6b*', 'If No, what is the approximate Technology Readiness Level (TRL)?', r.commercial === false && r.trl ? TRL[r.trl] : ''],
    ['Appendix II 7', 'Capability statement', by('capability')?.status === 'pass' ? 'On file' : 'Not on file'],
    ['Appendix II 8', 'Number of employees', r.employees ?? ''],
    ['Appendix II 9', 'Website', r.website || p.website || ''],
    ['Appendix II 10', 'Address including 5-digit zip code', p.samRegistration?.address || (typeof p.address === 'string' ? p.address : [p.address?.line1, p.address?.city, p.address?.state, p.address?.zip].filter(Boolean).join(', '))],
    ['Appendix II 11', 'Phone number', r.phone || p.phone || p.contact?.phone || ''],
    ['Appendix II 12', 'Identification numbers such as CAGE', `CAGE ${p.cage || '—'}; UEI ${p.uei || '—'}`],
  ];
  const csv = ['Goals and Metrics item,Field,Value'].concat(rows.map(r2 => r2.map(csvq).join(','))).join('\n');
  await db.audit(ws, 'apex', `Goals and Metrics ${PROGRAM.version} client record downloaded`);
  return new Response(csv, { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="apex-goals-metrics-record-${f.today}.csv"` } });
}

/** Marks every won award as reported (one log entry each), after the person sends the report. */
export async function markReported(db: Db, ws: string, who: string) {
  const f = await facts(db, ws);
  const reported = new Set(f.eng.filter((e: any) => e.kind === 'award_report').map((e: any) => e.opportunity_id));
  const todo = f.opps.filter((o: any) => o.stage === 'won' && !reported.has(o.id));
  if (todo.length) await db.insert('apex_engagements', todo.map((o: any) => ({ workspace_id: ws, kind: 'award_report', topic: `Award reported: ${String(o.title).slice(0, 200)}`, opportunity_id: o.id, done: true, created_by: who })));
  return { reported: todo.length };
}

/** One daily-brief line: what to do next with the center. */
export async function apexDailyLine(db: Db, ws: string) {
  const s = await apexState(db, ws);
  const fails = s.readiness.checks.filter(c => c.status === 'fail');
  const due = s.upcoming.filter((u: any) => u.next_date <= ymd(new Date(Date.now() + 7 * 86400e3)));
  return `APEX readiness ${s.readiness.score}%${fails.length ? `; fix: ${fails.slice(0, 3).map(c => c.name).join('; ')}` : ''}${due.length ? `; this week: ${due.map((u: any) => u.next_step || u.topic).join('; ')}` : ''}`;
}

