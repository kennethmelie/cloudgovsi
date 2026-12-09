/**
 * Labor-rate benchmarks from GSA's public CALC+ ceiling-rates API (MAS contract rates) and a
 * contact history built from every solicitation the workspace has read.
 */
import { Db } from './db';
import { HttpError } from './types';

const CALC = 'https://api.gsa.gov/acquisition/calc/v3/api/ceilingrates/';

const pct = (xs: number[], p: number) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); const i = (s.length - 1) * p; const lo = Math.floor(i), hi = Math.ceil(i); return Math.round((s[lo] + (s[hi] - s[lo]) * (i - lo)) * 100) / 100; };

/** Hourly ceiling rates for a labor category, overall and for small businesses, with experience bands. */
export async function laborRates(q: string, opts: { minYears?: number; small?: boolean } = {}) {
  q = q.trim();
  if (q.length < 3) throw new HttpError(400, 'Type a labor category, e.g. "Software Developer".');
  const params = new URLSearchParams({ keyword: q, page: '1', page_size: '500' });
  const r = await fetch(CALC + '?' + params, { headers: { accept: 'application/json', 'user-agent': 'CloudGovSI/1.0 (+https://cloudgovsi.com)' }, signal: AbortSignal.timeout(25000) });
  if (!r.ok) throw new HttpError(502, `GSA CALC+ answered ${r.status}. Try again later.`);
  const j: any = await r.json().catch(() => ({}));
  // Filters applied here, on the returned rows, so a change in the API's filter syntax can't silently widen the sample.
  const hits = (j.hits?.hits || []).map((h: any) => h._source || {}).filter((x: any) => Number(x.current_price) > 0)
    .filter((x: any) => !opts.small || /^s/i.test(String(x.business_size || '')))
    .filter((x: any) => !(opts.minYears! > 0) || Number(x.min_years_experience) >= opts.minYears!);
  const prices = hits.map((x: any) => Number(x.current_price));
  const band = (lo: number, hi: number) => { const xs = hits.filter((x: any) => Number(x.min_years_experience) >= lo && Number(x.min_years_experience) < hi).map((x: any) => Number(x.current_price)); return { n: xs.length, median: pct(xs, 0.5) }; };
  return {
    query: q, total: j.hits?.total?.value ?? hits.length, sample: hits.length,
    p10: pct(prices, 0.1), p25: pct(prices, 0.25), median: pct(prices, 0.5), p75: pct(prices, 0.75), p90: pct(prices, 0.9),
    bands: [['0–4 years', band(0, 5)], ['5–9 years', band(5, 10)], ['10+ years', band(10, 99)]],
    examples: hits.slice(0, 12).map((x: any) => ({ category: x.labor_category, vendor: x.vendor_name, price: Number(x.current_price), years: x.min_years_experience, education: x.education_level, size: x.business_size, worksite: x.worksite })),
    source: 'GSA CALC+ labor ceiling rates (fully burdened hourly ceiling prices on GSA schedule contracts)',
  };
}

/** Everyone named in the workspace's solicitations, with the bids they appear on. */
export async function contacts(db: Db, ws: string) {
  const rows = await db.select('opportunities', `select=id,title,agency,due,stage,contacts&workspace_id=eq.${ws}&contacts=not.is.null&limit=1000`);
  const by = new Map<string, any>();
  for (const o of rows) for (const c of (o.contacts || [])) {
    const key = (c.email || c.name || '').toLowerCase().trim(); if (!key) continue;
    const e = by.get(key) || { name: c.name || '', email: c.email || '', phone: c.phone || '', title: c.title || '', roles: new Set<string>(), agencies: new Set<string>(), bids: [] as any[] };
    if (c.role) e.roles.add(c.role); if (o.agency) e.agencies.add(String(o.agency).split('.').slice(-1)[0].trim());
    if (!e.phone && c.phone) e.phone = c.phone; if (!e.title && c.title) e.title = c.title;
    e.bids.push({ id: o.id, title: o.title, due: o.due, stage: o.stage });
    by.set(key, e);
  }
  return [...by.values()].map(e => ({ ...e, roles: [...e.roles], agencies: [...e.agencies] })).sort((a, b) => b.bids.length - a.bids.length || a.name.localeCompare(b.name));
}
