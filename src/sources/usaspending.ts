import { HttpError } from '../types';

/** One past federal contract award from USAspending.gov (public, no key). */
export interface Award {
  awardId: string;
  recipient: string;
  amount: number;
  start: string;
  end: string;
  agency: string;
  subAgency: string;
  description: string;
  url: string;
}

const FIELDS = ['Award ID', 'Recipient Name', 'Award Amount', 'Start Date', 'End Date', 'Awarding Agency', 'Awarding Sub Agency', 'Description', 'generated_internal_id'];
const ymd = (d: Date) => d.toISOString().slice(0, 10);

export function awardsBody(opts: { naics?: string[]; keywords?: string[]; agency?: string; years?: number; limit?: number; page?: number }) {
  const now = new Date();
  const from = new Date(now.getTime() - (opts.years ?? 5) * 365 * 864e5);
  const filters: any = {
    award_type_codes: ['A', 'B', 'C', 'D'],
    time_period: [{ start_date: ymd(from), end_date: ymd(now) }],
  };
  if (opts.naics?.length) filters.naics_codes = { require: opts.naics };
  if (opts.keywords?.length) filters.keywords = opts.keywords;
  if (opts.agency) filters.agencies = [{ type: 'awarding', tier: 'toptier', name: opts.agency }];
  return { filters, fields: FIELDS, sort: 'Award Amount', order: 'desc', limit: opts.limit ?? 50, page: opts.page ?? 1, subawards: false };
}

export function toAward(r: any): Award {
  const gid = r.generated_internal_id || r.internal_id || '';
  return {
    awardId: String(r['Award ID'] || ''),
    recipient: String(r['Recipient Name'] || ''),
    amount: Number(r['Award Amount']) || 0,
    start: String(r['Start Date'] || ''),
    end: String(r['End Date'] || ''),
    agency: String(r['Awarding Agency'] || ''),
    subAgency: String(r['Awarding Sub Agency'] || ''),
    description: String(r['Description'] || '').slice(0, 400),
    url: gid ? `https://www.usaspending.gov/award/${encodeURIComponent(gid)}` : '',
  };
}

export async function searchAwards(opts: Parameters<typeof awardsBody>[0]): Promise<Award[]> {
  const r = await fetch('https://api.usaspending.gov/api/v2/search/spending_by_award/', {
    method: 'POST',
    // USAspending's firewall turns away requests that don't name themselves.
    headers: { 'content-type': 'application/json', accept: 'application/json', 'user-agent': 'Mozilla/5.0 (compatible; CloudGovSI/1.0; +https://cloudgovsi.com)' },
    body: JSON.stringify(awardsBody(opts)),
    signal: AbortSignal.timeout(45000),
  });
  if (!r.ok) throw new HttpError(502, r.status === 403 ? 'USAspending turned the request away (403). Try again in a few minutes.' : 'USAspending: ' + (await r.text()).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200));
  const data: any = await r.json();
  return (data.results || []).map(toAward);
}

/** Contracts in these NAICS codes whose period of performance ends 3–18 months from now: likely recompetes. */
export async function recompetes(naics: string[]): Promise<Award[]> {
  const soon = Date.now() + 90 * 864e5, late = Date.now() + 548 * 864e5;
  const out: Award[] = [];
  for (let page = 1; page <= 4; page++) {
    const batch = await searchAwards({ naics, years: 6, limit: 100, page });
    for (const a of batch) {
      const t = Date.parse(a.end);
      if (t >= soon && t <= late) out.push(a);
    }
    if (batch.length < 100) break;
  }
  return out;
}

/** Spread of award values, for pricing benchmarks. */
export function priceStats(awards: Award[]) {
  const v = awards.map(a => a.amount).filter(n => n > 0).sort((a, b) => a - b);
  if (!v.length) return null;
  const q = (p: number) => v[Math.min(v.length - 1, Math.floor(p * (v.length - 1)))];
  return { count: v.length, low: v[0], p25: q(0.25), median: q(0.5), p75: q(0.75), high: v[v.length - 1] };
}
