/**
 * Watched public pages, per workspace: local bid pages (county, city, college, authority), agency
 * procurement forecasts, and contracting news. Each is read once a day with a plain fetch (no
 * sign-in, no hosted browser), and Claude lists what is on it. Forecasts land on the board as type
 * "Forecast"; news keeps only headlines and links that mention an agency or prime you track.
 */
import { claudeJSON } from './claude';
import { Db, enc } from './db';
import { profileOf, saveListings } from './pipeline';
import { fetchSnapshot, snapshot, Snapshot } from './sources/browser';
import { Env, HttpError, Listing, publicUrl } from './types';
import { fit } from './guard';

export type WatchKind = 'bids' | 'forecast' | 'news' | 'signal';

/** Pages people can add with one click. Agency forecast links are from Acquisition.gov's forecast list. */
export const CATALOG: { name: string; url: string; kind: WatchKind; area: string }[] = [
  { name: 'Hudson County Community College — vendor opportunities', url: 'https://www.hccc.edu/administration/vendor-opportunities/', kind: 'bids', area: 'NJ local' },
  { name: 'Department of Homeland Security forecast (APFS)', url: 'https://apfs-era.dhs.gov/public-view', kind: 'forecast', area: 'Federal forecast' },
  { name: 'Department of Veterans Affairs forecast (Acquisition Gateway)', url: 'https://acquisitiongateway.gov/forecast-search?agency=8', kind: 'forecast', area: 'Federal forecast' },
  { name: 'All agencies on GSA Acquisition Gateway forecast (GSA, VA, HHS, DOL, DOI, DOT, State, USDA, ED, Commerce, SSA, SBA, OPM, NRC, NSF, FCC)', url: 'https://acquisitiongateway.gov/forecast-search', kind: 'forecast', area: 'Federal forecast' },
  { name: 'Department of Commerce forecast', url: 'https://www.commerce.gov/oam/vendors/procurement-forecasts', kind: 'forecast', area: 'Federal forecast' },
  { name: 'Department of Energy forecast', url: 'https://www.energy.gov/osdbu/acquisition-forecast', kind: 'forecast', area: 'Federal forecast' },
  { name: 'Department of Labor forecast', url: 'https://www.dol.gov/agencies/oasam/centers-offices/business-operations-center/osdbu/procurement-forecast', kind: 'forecast', area: 'Federal forecast' },
  { name: 'Department of the Interior forecast', url: 'https://www.doi.gov/pmb/osdbu/forecast', kind: 'forecast', area: 'Federal forecast' },
  { name: 'Department of the Treasury forecast', url: 'https://sbecs.treas.gov/Forecast', kind: 'forecast', area: 'Federal forecast' },
  { name: 'Department of Transportation forecast', url: 'https://www.transportation.gov/osdbu/procurement-forecast/summary', kind: 'forecast', area: 'Federal forecast' },
  { name: 'Department of State forecast', url: 'https://www.state.gov/Procurement-Forecast', kind: 'forecast', area: 'Federal forecast' },
  { name: 'Department of Justice opportunities', url: 'https://www.justice.gov/osdbu/find-contracting-opportunities', kind: 'forecast', area: 'Federal forecast' },
  { name: 'Department of Education forecast', url: 'https://www2.ed.gov/fund/contract/find/forecast.html', kind: 'forecast', area: 'Federal forecast' },
  { name: 'Department of Agriculture forecast', url: 'https://www.usda.gov/da/osdbu/forecast', kind: 'forecast', area: 'Federal forecast' },
  { name: 'HUD forecast', url: 'https://www.hud.gov/program_offices/sdb/4cast', kind: 'forecast', area: 'Federal forecast' },
  { name: 'GSA forecast', url: 'https://www.gsa.gov/small-business/forecast-of-contracting-opportunities', kind: 'forecast', area: 'Federal forecast' },
  { name: 'NASA forecast', url: 'https://www.hq.nasa.gov/office/procurement/forecast/', kind: 'forecast', area: 'Federal forecast' },
  { name: 'NSF forecast', url: 'https://www.nsf.gov/about/contracting/forecast.jsp', kind: 'forecast', area: 'Federal forecast' },
  { name: 'NRC forecast', url: 'https://www.nrc.gov/about-nrc/contracting/small-business/forecast.html', kind: 'forecast', area: 'Federal forecast' },
  { name: 'Social Security Administration forecast', url: 'https://www.ssa.gov/osdbu/contract-forecast-intro.html', kind: 'forecast', area: 'Federal forecast' },
  { name: 'NJ DEP grant and loan programs (demand signals for town and county IT buys)', url: 'https://dep.nj.gov/grantandloanprograms/', kind: 'signal', area: 'NJ grant signals' },
  { name: 'Jersey City — Requests for Proposals', url: 'https://www.jerseycitynj.gov/jobs/requests_for_proposal', kind: 'bids', area: 'NJ local' },
  { name: 'Contract awards in your NAICS codes (USASpending.gov, new awards, last 14 days)', url: 'https://www.usaspending.gov/search', kind: 'news', area: 'Award news' },
  { name: 'Pentagon daily contract announcements (defense.gov)', url: 'https://www.war.gov/DesktopModules/ArticleCS/RSS.ashx?ContentType=400&Site=945&max=10', kind: 'news', area: 'Award news' },
];

/** Sources every workspace gets from the start; people can still remove them on the watch page. */
export const STANDARD = CATALOG.filter(c => c.url === 'https://acquisitiongateway.gov/forecast-search');
export async function addStandardWatch(db: Db, ws: string) {
  for (const s of STANDARD) await db.upsert('watch_pages', { workspace_id: ws, url: s.url, name: s.name, kind: s.kind, added_by: 'CloudGovSI (standard)' }, 'workspace_id,url');
}

const ymd = () => new Date().toISOString().slice(0, 10);

export async function listWatch(db: Db, ws: string) {
  const [pages, news] = await Promise.all([
    db.select('watch_pages', `select=*&workspace_id=eq.${ws}&order=kind.asc,name.asc`),
    db.select('news_items', `select=title,url,published,matched,source_name,found_at&workspace_id=eq.${ws}&order=found_at.desc&limit=60`),
  ]);
  return { pages, news, catalog: CATALOG };
}

export async function addWatch(db: Db, ws: string, who: string, b: any) {
  const url = publicUrl(String(b.url || '')).toString();
  if (/sam\.gov|bidnetdirect\.com|publicpurchase\.com|ionwave\.net/i.test(url)) throw new HttpError(400, 'That site has its own feed: SAM.gov via the API; BidNet Direct, Public Purchase and IonWave via bid emails to your workspace inbox.');
  const kind: WatchKind = ['bids', 'forecast', 'news', 'signal'].includes(b.kind) ? b.kind : 'bids';
  const name = String(b.name || new URL(url).hostname).slice(0, 120);
  const [p] = await db.upsert('watch_pages', { workspace_id: ws, url, name, kind, added_by: who }, 'workspace_id,url');
  await db.audit(ws, 'watch', `added ${kind} page ${name} by ${who}`);
  return p;
}

export async function removeWatch(db: Db, ws: string, id: string) {
  await db.call(`/watch_pages?workspace_id=eq.${ws}&id=eq.${Number(id)}`, { method: 'DELETE' });
  return { ok: true };
}

function newsPrompt(snap: Snapshot, track: string[]) {
  return `Below is text and links from a government-contracting news page or contract announcement. List ONLY the items that are about a name in TRACKED (agency, company or program) or that award or announce software, IT, cloud, cybersecurity, data, GIS, AI or education technology work; skip everything else. On a contract announcement page every contract names an agency, so there keep only the software, IT, cloud, cybersecurity, data, GIS, AI or education technology contracts. At most 30 items, newest first; keep each title under 160 characters (for a contract: who won, how much, from whom, for what).
Mark "matched" with the TRACKED names the item is about, or ["Your line of work"] for an IT/software item with no tracked name. Never invent an item; copy each url exactly from LINKS (several items may share one url).
TRACKED: ${JSON.stringify(track.slice(0, 80))}
Return JSON: [{"title":"","url":"","published":"YYYY-MM-DD or empty","matched":[""]}]
TEXT:
${fit('watch:text', snap.text, 80000)}
LINKS:
${snap.links.map(l => l.t + ' → ' + l.h).join('\n').slice(0, 20000)}`;
}

/** Several contracts announced on one page share its link: give each its own anchor so none overwrites another. */
export function uniqueUrls<T extends { url: string; title: string }>(items: T[]): T[] {
  const seen = new Map<string, number>();
  return items.map(i => {
    const n = (seen.get(i.url) || 0) + 1; seen.set(i.url, n);
    return n === 1 ? i : { ...i, url: i.url.split('#')[0] + '#' + String(i.title).toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 60) };
  });
}

function listPrompt(snap: Snapshot, kind: WatchKind, name: string) {
  return `Below is text and links from a public ${kind === 'forecast' ? 'agency procurement forecast' : 'bid opportunities'} page (${name}). List every ${kind === 'forecast' ? 'forecast contract action (a planned future buy)' : 'open solicitation (RFP, RFQ, bid, quote)'} that actually appears. Never invent one; skip closed or awarded items and navigation.
For "url", copy the exact link from LINKS that belongs to the item, or leave it empty.
Return JSON: [{"title":"","number":"","agency":"","due":"YYYY-MM-DD: response due date, or for a forecast the expected solicitation date; empty if none","url":"","summary":"one or two sentences incl. estimated value and set-aside if shown","naics":"","setAside":""}]. Empty array if none.
TEXT:
${fit('watch:text', snap.text, 120000)}
LINKS:
${snap.links.map(l => l.t + ' → ' + l.h).join('\n').slice(0, 25000)}`;
}

async function trackedNames(db: Db, ws: string) {
  const [opps, primes] = await Promise.all([
    db.select('opportunities', `select=agency&workspace_id=eq.${ws}&stage=in.(qualify,write,ready,submitted)&limit=200`),
    db.select('teaming_primes', `select=name&workspace_id=eq.${ws}&order=fit.desc.nullslast&limit=30`).catch(() => []),
  ]);
  const ag = opps.map((o: any) => String(o.agency || '').split('.')[0].trim()).filter(Boolean);
  return [...new Set([...ag, ...primes.map((p: any) => p.name)])];
}

/** Old links that moved: DHS APFS moved hosts, the VA forecast lives on Acquisition Gateway, GovCon Wire is read through its feed. */
export function canonicalUrl(url: string) {
  if (/apfs-cloud\.dhs\.gov|apfs-era\.dhs\.gov/.test(url)) return 'https://apfs-era.dhs.gov/public-view';
  if (/va\.gov\/osdbu\/acquisition|vendorportal\.ecms\.va\.gov\/evp\/fco/i.test(url)) return 'https://acquisitiongateway.gov/forecast-search?agency=8';
  if (/^https:\/\/(www\.)?govconwire\.com\/?$/.test(url)) return 'https://www.govconwire.com/feed/';
  return url;
}

const naicsOf = (profile: any): string[] => (Array.isArray(profile?.naics) ? profile.naics : String(profile?.naics || '').split(/[,\s]+/)).map(String).filter((n: string) => /^\d{6}$/.test(n));
const strip = (h: string) => String(h || '').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&#0?39;|&rsquo;/g, "'").replace(/&[a-z]+;/g, ' ').replace(/\s+/g, ' ').trim();
const UAH = { 'user-agent': 'Mozilla/5.0 (compatible; CloudGovSI/1.0; +https://cloudgovsi.com)', accept: 'application/json, application/xml, text/xml, */*' };

/** DHS APFS public JSON: every published forecast, kept when its NAICS is one of yours. */
export async function dhsForecast(naics: string[]): Promise<Listing[]> {
  const r = await fetch('https://apfs-era.dhs.gov/api/apfs-public/forecasts?page=0&size=1000&sort=forecastPublished,desc', { headers: UAH, signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error('DHS APFS answered ' + r.status);
  const j: any = await r.json();
  return (j.items || []).filter((i: any) => !naics.length || naics.includes(String(i.naics || '').slice(0, 6))).map((i: any) => ({
    title: String(i.title || ''), number: i.apfsNumber, agency: 'Department of Homeland Security. ' + (i.component || ''),
    due: i.estimatedSolicitationRelease || '', url: 'https://apfs-era.dhs.gov/public-view', naics: String(i.naics || '').slice(0, 6),
    setAside: i.smallBusinessSetAside && i.smallBusinessSetAside !== 'N/A' ? i.smallBusinessSetAside : (i.smallBusinessProgram || ''),
    summary: [i.description, i.dollarRange && 'Estimated ' + i.dollarRange, i.contractVehicle && 'Vehicle: ' + i.contractVehicle, i.contractStatus].filter(Boolean).join('. ').slice(0, 900),
    type: 'Forecast',
  }));
}

const AG = 'https://ag-dashboard.acquisitiongateway.gov/api/v3.0/resources/forecast-search';
/** GSA Acquisition Gateway forecast (16 agencies, VA included): searched by your NAICS codes, optionally one agency. */
export async function gatewayForecast(naics: string[], agency = '', maxPages = 12): Promise<Listing[]> {
  const first: any = await (await fetch(AG + '?page=0', { headers: UAH, signal: AbortSignal.timeout(30000) })).json();
  const opts = first?.filters?.field_naics_code_target_id?.options || [];
  const tids = opts.filter((o: any) => naics.includes(String(o.name).slice(0, 6))).map((o: any) => o.tid);
  const agName = agency ? (first?.filters?.field_result_id_target_id?.options || []).find((o: any) => String(o.tid) === agency)?.name : '';
  const q = tids.map((t: string) => 'field_naics_code_target_id[]=' + t).join('&');
  const base = [agency ? 'field_result_id_target_id=' + encodeURIComponent(agency) : '', q].filter(Boolean).join('&');
  const out: Listing[] = [];
  for (let p = 0; p < maxPages; p++) {
    const j: any = p === 0 && !base ? first : await (await fetch(AG + '?' + base + '&page=' + p, { headers: UAH, signal: AbortSignal.timeout(30000) })).json();
    const data = j?.listing?.data || [];
    for (const d of data) {
      const x = d.render || {};
      const code = (strip(x.field_naics_code).match(/\d{6}/) || [''])[0];
      if (agName && x.field_result_id !== agName) continue;
      if (naics.length && code && !naics.includes(code)) continue;
      out.push({
        title: strip(x.title), number: 'AG-' + (x.field_source_listing_id || x.nid), agency: [x.field_result_id, strip(x.field_funding_organization)].filter(Boolean).join('. '),
        due: (String(x.field_period_of_performance || '').match(/datetime="(\d{4}-\d{2}-\d{2})/) || ['', ''])[1],
        url: `https://acquisitiongateway.gov/forecast-search/resources/${x.nid}?nid=${x.nid}`, naics: code,
        setAside: strip(x.field_acquisition_strategy), type: 'Forecast',
        summary: [strip(x.body).slice(0, 600), x.field_estimated_contract_v_max && 'Estimated ' + strip(x.field_estimated_contract_v_max), x.field_estimated_award_fy && 'Award FY' + strip(x.field_estimated_award_fy), strip(x.field_award_status)].filter(Boolean).join('. '),
      });
    }
    if (data.length < 25) break;
  }
  return out;
}

const money = (n: number) => n >= 1e9 ? `$${(n / 1e9).toFixed(1)}B` : n >= 1e6 ? `$${(n / 1e6).toFixed(1)}M` : `$${Math.round(n / 1e3)}K`;
const titleCase = (t: string) => String(t || '').toLowerCase().replace(/\b([a-z])/g, c => c.toUpperCase()).replace(/\b(Llc|Inc|Usa|Us|It|Gis)\b/g, w => w.toUpperCase());

/** New federal contract awards under the workspace's NAICS codes, straight from USASpending.gov: who won, how much, from whom. */
export async function usaspendingAwards(naics: string[], days = 14, minValue = 250000) {
  if (!naics.length) return [];
  const end = ymd(), start = new Date(Date.now() - days * 864e5).toISOString().slice(0, 10);
  const r = await fetch('https://api.usaspending.gov/api/v2/search/spending_by_award/', {
    method: 'POST', headers: { ...UAH, 'content-type': 'application/json' }, signal: AbortSignal.timeout(30000),
    body: JSON.stringify({ filters: { time_period: [{ start_date: start, end_date: end, date_type: 'new_awards_only' }], award_type_codes: ['A', 'B', 'C', 'D'], naics_codes: { require: naics.slice(0, 20) }, award_amounts: [{ lower_bound: minValue }] },
      fields: ['Award ID', 'Recipient Name', 'Award Amount', 'Awarding Agency', 'Awarding Sub Agency', 'Start Date', 'Description', 'NAICS', 'generated_internal_id'], sort: 'Award Amount', order: 'desc', limit: 60, page: 1 }),
  });
  if (!r.ok) throw new Error('USASpending ' + r.status);
  const j: any = await r.json();
  return (j.results || []).filter((x: any) => x.generated_internal_id && x['Recipient Name']).map((x: any) => ({
    url: 'https://www.usaspending.gov/award/' + encodeURIComponent(x.generated_internal_id),
    title: `${titleCase(x['Recipient Name'])} wins ${money(+x['Award Amount'] || 0)} from ${x['Awarding Sub Agency'] || x['Awarding Agency']}: ${String(x.Description || '').slice(0, 140).toLowerCase().replace(/^./, (c: string) => c.toUpperCase())}`.slice(0, 300),
    published: /^\d{4}-\d{2}-\d{2}$/.test(x['Start Date'] || '') ? x['Start Date'] : null,
    matched: ['Contract award', 'NAICS ' + (x.NAICS?.code || ''), String(x['Awarding Agency'] || '')].filter(Boolean),
  }));
}

/** The full text of the newest posts a feed links to, each paragraph tagged with its post's link. */
let lastExpand = '';
export async function expandPosts(feed: Snapshot, n = 3, env?: Env): Promise<Snapshot | null> {
  const posts = feed.links.slice(0, n);
  let pages = await Promise.all(posts.map(l => fetchSnapshot(l.h).catch(() => null)));
  if (!pages.some(p => p && p.text.length > 500)) {
    const probe = await fetch(posts[0]?.h || '', { headers: UAH, redirect: 'follow', signal: AbortSignal.timeout(15000) }).then(r => `HTTP ${r.status} from ${new URL(r.url).hostname}`).catch(e => 'error ' + String(e?.message || e).slice(0, 60));
    console.log(JSON.stringify({ at: 'expandPosts', post: posts[0]?.h, plain: probe }));
    lastExpand = 'plain read: ' + probe;
  }
  // Sites that refuse plain reads (defense.gov) usually render for the hosted browser: newest post first, one minute at most.
  if (env && !pages.some(p => p && p.text.length > 500)) {
    const first = await Promise.race([snapshot(env, posts[0].h).catch((e: any) => { lastExpand += '; browser: ' + String(e?.message || e).slice(0, 80); return null; }), new Promise<null>(r => setTimeout(() => r(null), 60000))]);
    if (!first) lastExpand += '; browser: no page within a minute'; else if (first.text.length <= 500) lastExpand += `; browser: only ${first.text.length} characters`;
    pages = [first];
  }
  const parts = pages.map((p, i) => p && p.text.length > 500 ? `=== POST: ${posts[i].t} | LINK: ${posts[i].h} ===\n${p.text.slice(0, 18000)}` : '').filter(Boolean);
  return parts.length ? { text: parts.join('\n\n'), links: posts } : null;
}

/** RSS or Atom feed into the same shape a page read gives, so news matching works the same way. */
export async function feedSnapshot(url: string): Promise<Snapshot | null> {
  try {
    const r = await fetch(url, { headers: UAH, signal: AbortSignal.timeout(25000) });
    if (!r.ok) return null;
    const x = await r.text();
    const items = [...x.matchAll(/<(item|entry)[\s>][\s\S]*?<\/\1>/g)].map(m => m[0]);
    if (!items.length) return null;
    const pick = (it: string, tag: string) => { const m = it.match(new RegExp('<' + tag + '[^>]*>([\\s\\S]*?)<\\/' + tag + '>')); return m ? strip(m[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')) : ''; };
    const links = items.map(it => ({ t: pick(it, 'title'), h: pick(it, 'link') || ((it.match(/<link[^>]*href="([^"]+)"/) || ['', ''])[1]) })).filter(l => /^https:\/\//.test(l.h));
    const text = items.map(it => [pick(it, 'title'), pick(it, 'pubDate') || pick(it, 'updated'), pick(it, 'description').slice(0, 400)].join(' — ')).join('\n');
    return { text, links };
  } catch { return null; }
}

async function structured(page: any, profile: any): Promise<Listing[] | null> {
  const url = canonicalUrl(page.url), naics = naicsOf(profile);
  if (/apfs-era\.dhs\.gov/.test(url)) return dhsForecast(naics);
  if (/acquisitiongateway\.gov\/forecast/.test(url)) return gatewayForecast(naics, new URL(url).searchParams.get('agency') || '');
  return null;
}

/** Reads one watched page and records what it found. */
export async function readWatch(env: Env, db: Db, ws: string, page: any) {
  const url = canonicalUrl(page.url);
  try { publicUrl(url); } catch { await db.update('watch_pages', `workspace_id=eq.${ws}&id=eq.${page.id}`, { last_read: new Date().toISOString(), last_count: 0, last_note: 'Not read: that link points to a private or internal address.' }); return { id: page.id, found: 0, note: 'blocked' }; }
  if (url !== page.url) { await db.update('watch_pages', `workspace_id=eq.${ws}&id=eq.${page.id}`, { url }).catch(() => null); page = { ...page, url }; }
  // Award news straight from USASpending.gov: no AI reading, no site to block us.
  if (page.kind === 'news' && /usaspending\.gov/.test(url)) {
    const items = await usaspendingAwards(naicsOf(await profileOf(db, ws)));
    if (items.length) await db.upsert('news_items', items.map((i: any) => ({ workspace_id: ws, ...i, source_name: 'USASpending.gov awards' })), 'workspace_id,url');
    await db.update('watch_pages', `workspace_id=eq.${ws}&id=eq.${page.id}`, { last_read: new Date().toISOString(), last_count: items.length, last_note: items.length ? null : 'No new awards over $250K under your NAICS codes in the last 14 days.' });
    return { id: page.id, found: items.length, via: 'feed' };
  }
  // Official data feeds first (no AI reading needed for the listing itself).
  const feed = await structured(page, await profileOf(db, ws));
  if (feed) {
    const list = feed.filter(l => l.title).slice(0, 80);
    const r = list.length ? await saveListings(env, db, ws, 'Other', list) : { found: 0, fresh: 0 };
    await db.update('watch_pages', `workspace_id=eq.${ws}&id=eq.${page.id}`, { last_read: new Date().toISOString(), last_count: r.found, last_note: list.length ? null : 'Read the official feed; nothing under your NAICS codes right now.' });
    return { id: page.id, found: r.found, fresh: r.fresh, via: 'feed' };
  }
  let snap = /\/(feed|rss)(\/|\.xml)?$|\.xml$|atom|rss\.ashx/i.test(url) ? await feedSnapshot(url) : await fetchSnapshot(url);
  // Contract announcement feeds list one post per day; the contracts are inside each post, so read the latest posts in full.
  let expandNote = '';
  if (snap && page.kind === 'news' && /defense\.gov|war\.gov/.test(url)) { lastExpand = ''; const full = await expandPosts(snap, 3, env); if (full) snap = full; else expandNote = 'Showing daily headlines only; the posts would not open (' + lastExpand + ').'; }
  if (!snap || snap.text.length < 200) snap = (await feedSnapshot(url.replace(/\/?$/, '/feed/'))) || null;
  if ((!snap || snap.text.length < 200) && page.kind === 'news') {
    // A news site that turns away automated readers: its headlines from Google News's public feed for that site.
    const host = new URL(url).hostname.replace(/^www\./, '');
    snap = await feedSnapshot(`https://news.google.com/rss/search?q=${encodeURIComponent('site:' + host + ' when:7d')}&hl=en-US&gl=US&ceid=US:en`);
  }
  if (!snap || snap.text.length < 200) {
    // Last resort: the hosted browser renders pages that need JavaScript, within one minute.
    try { snap = await Promise.race([snapshot(env, url), new Promise<null>(r => setTimeout(() => r(null), 60000))]); } catch { snap = null; }
  }
  if (!snap || snap.text.length < 200) {
    await db.update('watch_pages', `workspace_id=eq.${ws}&id=eq.${page.id}`, { last_read: new Date().toISOString(), last_count: 0, last_note: page.kind === 'news' ? 'This site turns away automated readers. Use the official award feeds instead (USASpending.gov awards and Pentagon contract announcements in the catalog), or send its newsletter to your bid inbox.' : 'The site refused automated reads (plain, feed and browser). Open it yourself, or ask it for email alerts to your bid inbox.' });
    return { id: page.id, found: 0, note: 'unreadable' };
  }
  if (page.kind === 'signal') {
    // Grant programs and awards: money that turns into local purchases. Kept in the news feed, not on the board.
    const items = await claudeJSON<any[]>(env, env.CLAUDE_MODEL_FAST, `Below is text and links from a public grant and loan programs page (${page.name}). List the programs or awards that could lead the recipients to buy software, data, GIS, mapping, monitoring, reporting, IT or technology services (for example stormwater mapping, asset tracking, EV charging networks, recycling tonnage reporting, research data platforms). Skip ones that only fund land, construction or equipment with no technology work.
For each, copy the exact link from LINKS, say who receives the money (towns, counties, nonprofits, schools, universities) and the technology work it is likely to create. Never invent a program or link.
Return JSON: [{"title":"program name: likely tech work","url":"","published":"YYYY-MM-DD deadline if shown, else empty","matched":["who receives it"]}]
TEXT:
${fit('watch:text', snap.text, 80000)}
LINKS:
${snap.links.map(l => l.t + ' → ' + l.h).join('\n').slice(0, 20000)}`, 5000);
    const keep = (Array.isArray(items) ? items : []).filter(i => i && i.title && /^https:\/\//.test(i.url || '') && snap.links.some(l => l.h === i.url));
    if (keep.length) await db.upsert('news_items', keep.slice(0, 30).map(i => ({ workspace_id: ws, url: i.url, title: String(i.title).slice(0, 300), published: /^\d{4}-\d{2}-\d{2}$/.test(i.published || '') ? i.published : null, matched: ['Grant signal', ...(i.matched || []).map(String)].slice(0, 6), source_name: page.name })), 'workspace_id,url');
    await db.update('watch_pages', `workspace_id=eq.${ws}&id=eq.${page.id}`, { last_read: new Date().toISOString(), last_count: keep.length, last_note: null });
    return { id: page.id, found: keep.length };
  }
  if (page.kind === 'news') {
    let items: any[] = [];
    try { items = await claudeJSON<any[]>(env, env.CLAUDE_MODEL_FAST, newsPrompt(snap, await trackedNames(db, ws)), 8000); }
    catch (e: any) {
      await db.update('watch_pages', `workspace_id=eq.${ws}&id=eq.${page.id}`, { last_read: new Date().toISOString(), last_count: 0, last_note: 'Read the page, but sorting its headlines failed: ' + String(e?.message || e).slice(0, 120) + ' It will try again on the next morning run.' });
      return { id: page.id, found: 0, note: 'ai_failed' };
    }
    const keep = uniqueUrls((Array.isArray(items) ? items : []).filter(i => i && i.title && /^https:\/\//.test(i.url || '') && snap.links.some(l => l.h === i.url) && (i.matched || []).length));
    if (keep.length) await db.upsert('news_items', keep.slice(0, 40).map(i => ({ workspace_id: ws, url: i.url, title: String(i.title).slice(0, 300), published: /^\d{4}-\d{2}-\d{2}$/.test(i.published || '') ? i.published : null, matched: (i.matched || []).map(String).slice(0, 6), source_name: page.name })), 'workspace_id,url');
    await db.update('watch_pages', `workspace_id=eq.${ws}&id=eq.${page.id}`, { last_read: new Date().toISOString(), last_count: keep.length, last_note: expandNote || null });
    return { id: page.id, found: keep.length };
  }
  const items = await claudeJSON<Listing[]>(env, env.CLAUDE_MODEL_FAST, listPrompt(snap, page.kind, page.name), 8000);
  const list = (Array.isArray(items) ? items : []).filter(i => i && i.title).map(i => ({
    ...i, url: i.url && snap.links.some(l => l.h === i.url) ? i.url : page.url,
    agency: i.agency || page.name, type: page.kind === 'forecast' ? 'Forecast' : (i.type || 'Solicitation'),
    number: i.number || ('W' + page.id + '-' + String(i.title).toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40)),
  }));
  const r = list.length ? await saveListings(env, db, ws, 'Other', list) : { found: 0, fresh: 0 };
  await db.update('watch_pages', `workspace_id=eq.${ws}&id=eq.${page.id}`, { last_read: new Date().toISOString(), last_count: r.found, last_note: null });
  return { id: page.id, found: r.found, fresh: r.fresh };
}

/** Daily: every watched page of the workspace, a few at a time. */
export async function readAllWatch(env: Env, db: Db, ws: string) {
  const pages = await db.select('watch_pages', `select=*&workspace_id=eq.${ws}&or=(last_read.is.null,last_read.lt.${ymd()})`);
  let found = 0, failed = 0;
  for (const p of pages.slice(0, 25)) { try { found += (await readWatch(env, db, ws, p)).found; } catch (e) { failed++; console.error('watch', p.url, e); } }
  return { pages: pages.length, found, failed };
}

/** A contracting-news newsletter that arrived in the workspace inbox: keep the headlines about what you track. */
export async function ingestNewsEmail(env: Env, db: Db, ws: string, subject: string, snap: Snapshot) {
  const items = await claudeJSON<any[]>(env, env.CLAUDE_MODEL_FAST, newsPrompt(snap, await trackedNames(db, ws)), 6000);
  const keep = (Array.isArray(items) ? items : []).filter(i => i && i.title && /^https:\/\//.test(i.url || '') && snap.links.some(l => l.h === i.url) && (i.matched || []).length);
  if (keep.length) await db.upsert('news_items', keep.slice(0, 40).map(i => ({ workspace_id: ws, url: i.url, title: String(i.title).slice(0, 300), published: /^\d{4}-\d{2}-\d{2}$/.test(i.published || '') ? i.published : ymd(), matched: (i.matched || []).map(String).slice(0, 6), source_name: 'Newsletter: ' + subject.slice(0, 80) })), 'workspace_id,url');
  await db.audit(ws, 'email', `news email "${subject.slice(0, 100)}": ${keep.length} matched headlines`);
  return { kept: keep.length };
}
