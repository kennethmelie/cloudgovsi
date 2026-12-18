import { pool } from '../agentpool';
import { Env, HttpError, Listing } from '../types';

const mmddyyyy = (d: Date) => `${String(d.getUTCMonth() + 1).padStart(2, '0')}/${String(d.getUTCDate()).padStart(2, '0')}/${d.getUTCFullYear()}`;

/** SAM.gov answers with an error body (sometimes with status 200) when the key's daily allowance is used up. */
export function samError(status: number, body: any): string {
  const code = String(body?.error?.code || body?.code || '');
  const msg = String(body?.error?.message || body?.message || body?.errorMessage || '');
  if (status === 429 || /OVER_RATE_LIMIT|rate limit|throttl/i.test(code + ' ' + msg)) return 'SAM.gov daily API allowance used up for this key. It resets at midnight UTC (7 PM Eastern); results already saved stay on the board.';
  if (status === 401 || status === 403 || /API_KEY_INVALID|API_KEY_MISSING|invalid api key/i.test(code + ' ' + msg)) return 'SAM.gov rejected the API key. Check SAM_API_KEY in the Worker settings.';
  if (status >= 400 || (!Array.isArray(body?.opportunitiesData) && (code || msg))) return 'SAM.gov: ' + (msg || code || 'HTTP ' + status).slice(0, 200);
  return '';
}

/** Notices that announce a decision already made: nothing to bid on. */
export const NOT_BIDDABLE = /^(award notice|justification|consolidate\/\(substantially\) bundle|sale of surplus property|intent to bundle)/i;

function toListing(n: any, code: string): Listing {
  const due = (n.responseDeadLine || '').slice(0, 10);
  return {
    title: n.title,
    number: n.solicitationNumber || n.noticeId,
    agency: n.fullParentPathName || '',
    due,
    url: n.uiLink || `https://sam.gov/opp/${n.noticeId}/view`,
    summary: [n.type, n.typeOfSetAsideDescription, n.placeOfPerformance?.state?.name].filter(Boolean).join(' · '),
    naics: n.naicsCode || code,
    setAside: n.typeOfSetAsideDescription || '',
    type: n.type || n.baseType || '',
    detail: n.description || '',
    noticeId: n.noticeId,
    contacts: samContacts(n.pointOfContact),
  } as Listing;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** SAM.gov's pointOfContact list: the contracting officer or specialist named on the notice. */
export function samContacts(poc: any): NonNullable<Listing['contacts']> {
  return (Array.isArray(poc) ? poc : []).filter((c: any) => c && (c.fullName || c.email)).slice(0, 4).map((c: any) => ({
    name: String(c.fullName || '').trim().slice(0, 120),
    title: String(c.title || '').trim().slice(0, 120),
    email: EMAIL.test(String(c.email || '').trim()) ? String(c.email).trim().toLowerCase() : '',
    phone: String(c.phone || '').trim().slice(0, 40),
    role: c.type === 'primary' ? 'Primary contact' : c.type === 'secondary' ? 'Secondary contact' : 'Point of contact',
  })).filter(c => c.name || c.email);
}

export interface SamCache { get(key: string): Promise<Listing[] | null>; put(key: string, l: Listing[]): Promise<void> }

/**
 * SAM.gov Get Opportunities API (v2), used when a SAM_API_KEY is set. One agent per NAICS code,
 * all running at once, over the last 90 days; keeps only active notices whose response date is ahead.
 * Answers are cached for 6 hours per NAICS code so a rescan, with any keywords, doesn't spend the key's daily allowance.
 */
export async function searchSam(env: Env, naics: string[], keywords: string, cache?: SamCache): Promise<Listing[]> {
  if (!env.SAM_API_KEY) throw new HttpError(400, 'Add your SAM.gov API key in Alerts & integrations to scan SAM.gov (sam.gov → your profile → Public API Key).');
  const to = new Date();
  const from = new Date(to.getTime() - 90 * 864e5);
  const today = to.toISOString().slice(0, 10);
  const codes = naics.length ? naics : ['541511'];
  const results = await pool(codes, codes.length, async code => {
    const key = `v4|${code}`;
    const hit = await cache?.get(key).catch(() => null);
    if (hit) return hit;
    const q = new URLSearchParams({ api_key: env.SAM_API_KEY!, postedFrom: mmddyyyy(from), postedTo: mmddyyyy(to), ncode: code, limit: '1000' });
    const r = await fetch('https://api.sam.gov/opportunities/v2/search?' + q.toString(), { signal: AbortSignal.timeout(45000) });
    const body: any = await r.json().catch(() => ({}));
    const err = samError(r.status, body);
    if (err) throw new HttpError(r.status === 429 ? 429 : 502, err);
    const list = (body.opportunitiesData || []).filter((n: any) => !(n.active && n.active !== 'Yes') && !NOT_BIDDABLE.test(String(n.type || n.baseType || ''))).map((n: any) => toListing(n, code));
    // Empty answers are not cached: an empty page can be a quiet allowance limit.
    if (list.length) await cache?.put(key, list).catch(() => {});
    return list;
  });
  const failed = results.filter(r => r.status === 'rejected') as PromiseRejectedResult[];
  if (failed.length === results.length) throw failed[0].reason;
  // Keywords match any word in the title or description, applied after the cache so one
  // NAICS search serves every keyword.
  const words = keywords.toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length > 2);
  const hit = (l: Listing) => !words.length || words.some(w => (l.title + ' ' + (l.detail || '') + ' ' + l.summary).toLowerCase().includes(w));
  const seen = new Set<string>();
  const out: Listing[] = [];
  for (const r of results) if (r.status === 'fulfilled') for (const l of r.value) {
    const id = String((l as any).noticeId || l.number);
    if (seen.has(id) || (l.due && l.due < today) || !hit(l)) continue;
    seen.add(id); out.push(l);
  }
  if (failed.length) (out as any).partial = `${failed.length} of ${codes.length} NAICS searches failed: ${String(failed[0].reason?.message || failed[0].reason).slice(0, 160)}`;
  return out;
}

/** The notice description lives behind a separate SAM.gov URL that needs the key. */
export async function samDescription(env: Env, descUrl: string): Promise<string> {
  if (!env.SAM_API_KEY || !/^https:\/\/api\.sam\.gov\//.test(descUrl)) return '';
  const r = await fetch(descUrl + (descUrl.includes('?') ? '&' : '?') + 'api_key=' + env.SAM_API_KEY);
  if (!r.ok) return '';
  const t = await r.text();
  try { return String(JSON.parse(t).description || t); } catch { return t; }
}
