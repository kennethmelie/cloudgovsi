/**
 * Watched public pages, per workspace: local bid pages (county, city, college, authority), agency
 * procurement forecasts, and contracting news. Each is read once a day with a plain fetch (no
 * sign-in, no hosted browser), and Claude lists what is on it. Forecasts land on the board as type
 * "Forecast"; news keeps only headlines and links that mention an agency or prime you track.
 */
import { claudeJSON } from './claude';
import { Db, enc } from './db';
import { saveListings } from './pipeline';
import { fetchSnapshot, Snapshot } from './sources/browser';
import { Env, HttpError, Listing } from './types';

export type WatchKind = 'bids' | 'forecast' | 'news';

/** Pages people can add with one click. Agency forecast links are from Acquisition.gov's forecast list. */
export const CATALOG: { name: string; url: string; kind: WatchKind; area: string }[] = [
  { name: 'Hudson County Community College — vendor opportunities', url: 'https://www.hccc.edu/administration/vendor-opportunities/', kind: 'bids', area: 'NJ local' },
  { name: 'Department of Homeland Security forecast (APFS)', url: 'https://apfs-cloud.dhs.gov/forecast', kind: 'forecast', area: 'Federal forecast' },
  { name: 'Department of Veterans Affairs forecast', url: 'https://www.va.gov/osdbu/acquisition/', kind: 'forecast', area: 'Federal forecast' },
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
  { name: 'GovCon Wire — contracting news', url: 'https://www.govconwire.com/', kind: 'news', area: 'News' },
  { name: 'ExecutiveGov — news feed', url: 'https://www.executivegov.com/news-feed', kind: 'news', area: 'News' },
];

const ymd = () => new Date().toISOString().slice(0, 10);

export async function listWatch(db: Db, ws: string) {
  const [pages, news] = await Promise.all([
    db.select('watch_pages', `select=*&workspace_id=eq.${ws}&order=kind.asc,name.asc`),
    db.select('news_items', `select=title,url,published,matched,source_name,found_at&workspace_id=eq.${ws}&order=found_at.desc&limit=60`),
  ]);
  return { pages, news, catalog: CATALOG };
}

export async function addWatch(db: Db, ws: string, who: string, b: any) {
  const url = String(b.url || '').trim();
  if (!/^https:\/\/[^\s]+$/.test(url)) throw new HttpError(400, 'Use a full https:// link to a public page.');
  if (/sam\.gov|bidnetdirect\.com|publicpurchase\.com|ionwave\.net/i.test(url)) throw new HttpError(400, 'That site has its own feed: SAM.gov via the API; BidNet Direct, Public Purchase and IonWave via bid emails to your workspace inbox.');
  const kind: WatchKind = ['bids', 'forecast', 'news'].includes(b.kind) ? b.kind : 'bids';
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
  return `Below is text and links from a government-contracting news page. List the news items (headlines) that actually appear, newest first.
Mark "matched" with the names from TRACKED that the headline is about (agency, company or program); empty if none. Never invent an item; copy each url exactly from LINKS.
TRACKED: ${JSON.stringify(track.slice(0, 80))}
Return JSON: [{"title":"","url":"","published":"YYYY-MM-DD or empty","matched":[""]}]
TEXT:
${snap.text.slice(0, 40000)}
LINKS:
${snap.links.map(l => l.t + ' → ' + l.h).join('\n').slice(0, 20000)}`;
}

function listPrompt(snap: Snapshot, kind: WatchKind, name: string) {
  return `Below is text and links from a public ${kind === 'forecast' ? 'agency procurement forecast' : 'bid opportunities'} page (${name}). List every ${kind === 'forecast' ? 'forecast contract action (a planned future buy)' : 'open solicitation (RFP, RFQ, bid, quote)'} that actually appears. Never invent one; skip closed or awarded items and navigation.
For "url", copy the exact link from LINKS that belongs to the item, or leave it empty.
Return JSON: [{"title":"","number":"","agency":"","due":"YYYY-MM-DD: response due date, or for a forecast the expected solicitation date; empty if none","url":"","summary":"one or two sentences incl. estimated value and set-aside if shown","naics":"","setAside":""}]. Empty array if none.
TEXT:
${snap.text.slice(0, 60000)}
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

/** Reads one watched page and records what it found. */
export async function readWatch(env: Env, db: Db, ws: string, page: any) {
  const snap = await fetchSnapshot(page.url);
  if (!snap || snap.text.length < 200) {
    await db.update('watch_pages', `workspace_id=eq.${ws}&id=eq.${page.id}`, { last_read: new Date().toISOString(), last_count: 0, last_note: 'The page needs JavaScript or did not answer, so it cannot be read without a browser.' });
    return { id: page.id, found: 0, note: 'unreadable' };
  }
  if (page.kind === 'news') {
    const items = await claudeJSON<any[]>(env, env.CLAUDE_MODEL_FAST, newsPrompt(snap, await trackedNames(db, ws)), 6000);
    const keep = (Array.isArray(items) ? items : []).filter(i => i && i.title && /^https:\/\//.test(i.url || '') && snap.links.some(l => l.h === i.url) && (i.matched || []).length);
    if (keep.length) await db.upsert('news_items', keep.slice(0, 40).map(i => ({ workspace_id: ws, url: i.url, title: String(i.title).slice(0, 300), published: /^\d{4}-\d{2}-\d{2}$/.test(i.published || '') ? i.published : null, matched: (i.matched || []).map(String).slice(0, 6), source_name: page.name })), 'workspace_id,url');
    await db.update('watch_pages', `workspace_id=eq.${ws}&id=eq.${page.id}`, { last_read: new Date().toISOString(), last_count: keep.length, last_note: null });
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
