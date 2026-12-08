import { Env, HttpError, Listing } from '../types';

const mmddyyyy = (d: Date) => `${String(d.getUTCMonth() + 1).padStart(2, '0')}/${String(d.getUTCDate()).padStart(2, '0')}/${d.getUTCFullYear()}`;

/**
 * Optional: SAM.gov Get Opportunities API (v2), used only when a SAM_API_KEY
 * is set. Without it, CloudGovSI reads the public sam.gov search page. One request per NAICS code over the
 * last 90 days; keeps only active notices whose response date is ahead.
 */
export async function searchSam(env: Env, naics: string[], keywords: string): Promise<Listing[]> {
  if (!env.SAM_API_KEY) throw new HttpError(500, 'SAM_API_KEY is not set.');
  const to = new Date();
  const from = new Date(to.getTime() - 90 * 864e5);
  const out: Listing[] = [];
  const seen = new Set<string>();
  for (const code of naics.length ? naics : ['541511']) {
    const q = new URLSearchParams({ api_key: env.SAM_API_KEY, postedFrom: mmddyyyy(from), postedTo: mmddyyyy(to), ncode: code, limit: '1000' });
    if (keywords) q.set('title', keywords);
    const r = await fetch('https://api.sam.gov/opportunities/v2/search?' + q.toString());
    if (r.status === 429) throw new HttpError(429, 'SAM.gov daily API limit reached. Try again tomorrow.');
    if (!r.ok) throw new HttpError(502, 'SAM.gov: ' + (await r.text()).slice(0, 200));
    const data: any = await r.json();
    for (const n of data.opportunitiesData || []) {
      if (n.active && n.active !== 'Yes') continue;
      const due = (n.responseDeadLine || '').slice(0, 10);
      if (due && due < to.toISOString().slice(0, 10)) continue;
      if (seen.has(n.noticeId)) continue;
      seen.add(n.noticeId);
      out.push({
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
      });
    }
  }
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
