import { HttpError, Listing } from '../types';

/** "MM/DD/YYYY" → "YYYY-MM-DD" */
const iso = (d?: string) => {
  const m = String(d || '').match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  return m ? `${m[3]}-${m[1]}-${m[2]}` : '';
};

/**
 * Grants.gov search2 — public, no key. Searches forecasted and posted
 * opportunities for each keyword; for-profit eligibility is judged by the scorer.
 */
export async function searchGrants(keywords: string[]): Promise<Listing[]> {
  const out: Listing[] = [];
  const seen = new Set<string>();
  for (const keyword of keywords.length ? keywords : ['software']) {
    const r = await fetch('https://api.grants.gov/v1/api/search2', {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json', 'user-agent': 'Mozilla/5.0 (compatible; CloudGovSI/1.0; +https://cloudgovsi.com)' },
      body: JSON.stringify({ rows: 100, keyword, oppStatuses: 'forecasted|posted' }),
    });
    if (!r.ok) throw new HttpError(502, 'Grants.gov: ' + (await r.text()).slice(0, 200));
    const data: any = await r.json();
    for (const h of data?.data?.oppHits || []) {
      if (!h?.id || seen.has(String(h.id))) continue;
      seen.add(String(h.id));
      out.push({
        title: String(h.title || ''),
        number: String(h.number || h.id),
        agency: String(h.agencyName || h.agencyCode || ''),
        due: iso(h.closeDate),
        url: `https://www.grants.gov/search-results-detail/${encodeURIComponent(h.id)}`,
        summary: [h.oppStatus, h.docType, (h.alnist || []).length ? 'ALN ' + h.alnist.join(', ') : ''].filter(Boolean).join(' · '),
        type: 'Grant ' + String(h.oppStatus || ''),
      });
    }
  }
  return out;
}

/** Keeps grants a software company could plausibly win, newest closing first, capped. */
const TECH = /software|digital|\bdata\b|cyber|artificial intelligence|\bai\b|machine learning|cloud|computing|information technology|technolog|platform|analytics|moderniz|automation|innovation|\bsbir\b|\bsttr\b|broadband|education|e-?learning|workforce|\bstem\b/i;
export function relevantGrants(list: Listing[], cap = 60): Listing[] {
  const t = new Date().toISOString().slice(0, 10);
  return list.filter(g => TECH.test(g.title) && (!g.due || g.due >= t)).sort((a, b) => (a.due || '9999').localeCompare(b.due || '9999')).slice(0, cap);
}
