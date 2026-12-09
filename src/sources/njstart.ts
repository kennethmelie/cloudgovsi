import { HttpError, Listing } from '../types';
import { URLS } from './browser';

/** "MM/DD/YYYY h:mm AM" → "YYYY-MM-DD" */
const iso = (s: string) => { const m = s.match(/(\d{2})\/(\d{2})\/(\d{4})/); return m ? `${m[3]}-${m[1]}-${m[2]}` : ''; };
const clean = (h: string) => h.replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&nbsp;/g, ' ').replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim();

/**
 * NJSTART's public open-bids page sends the whole results table in its HTML, after a very long
 * search form. Read the table rows directly: bid number, organization, buyer, description,
 * available date and bid opening date. No browser and no Claude call needed.
 * Columns: number | number | organization | (blank) | contract # | buyer | description | available | opening | awarded | status
 */
export function parseNjstart(html: string): Listing[] {
  const out: Listing[] = [];
  const seen = new Set<string>();
  for (const m of html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const cells = [...m[1].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map(c => clean(c[1]));
    if (cells.length < 9) continue;
    const number = cells.find(c => /^[A-Z0-9][A-Z0-9-]{5,}$/.test(c)) || '';
    const dates = cells.filter(c => /^\d{2}\/\d{2}\/\d{4}/.test(c));
    if (!number || dates.length < 2 || seen.has(number)) continue;
    const status = cells[cells.length - 1];
    if (status && !/sent|open|issued/i.test(status)) continue;
    seen.add(number);
    const numIdx = cells.lastIndexOf(number);
    const org = cells[numIdx + 1] || 'State of New Jersey';
    // The description sits just before the first date column; the buyer just before it.
    const firstDate = cells.findIndex(c => /^\d{2}\/\d{2}\/\d{4}/.test(c));
    const description = cells[firstDate - 1] || number;
    const buyer = cells.slice(numIdx + 2, firstDate - 1).filter(Boolean).pop() || '';
    out.push({
      title: description.replace(/^T\d{3,5}[A-Z]?\s*(?:-\s*)?/, ''),
      number,
      agency: org,
      due: iso(dates[dates.length - 1]),
      url: /^\d{2}DPP\d{5}$/.test(number) ? URLS.njstartBid(number) : URLS.njstartOpenBids,
      summary: [description, buyer && 'Buyer: ' + buyer, 'Available ' + dates[0]].filter(Boolean).join(' · '),
      type: 'Bid',
    } as Listing);
  }
  return out;
}

export async function searchNjstart(): Promise<Listing[]> {
  const r = await fetch(URLS.njstartOpenBids, {
    headers: { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 CloudGovSI', accept: 'text/html' },
    signal: AbortSignal.timeout(40000),
  });
  if (!r.ok) throw new HttpError(502, 'NJSTART answered ' + r.status);
  const list = parseNjstart(await r.text());
  if (!list.length) throw new HttpError(502, 'NJSTART page had no bid table; its layout may have changed.');
  return list;
}
