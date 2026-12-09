import puppeteer from '@cloudflare/puppeteer';
import { Env, HttpError } from '../types';

/** Public pages only. No source needs a sign-in. */
export const URLS = {
  samSearch: (naics: string, keywords: string) =>
    'https://sam.gov/search/?index=opp&page=1&pageSize=100&sort=-modifiedDate' +
    '&sfm%5Bstatus%5D%5Bis_active%5D=true' +
    '&sfm%5BserviceClassificationWrapper%5D%5Bnaics%5D%5B0%5D%5Bkey%5D=' + encodeURIComponent(naics) +
    (keywords ? '&sfm%5BsimpleSearch%5D%5BkeywordRadio%5D=ALL&sfm%5BsimpleSearch%5D%5BkeywordTags%5D%5B0%5D%5Bvalue%5D=' + encodeURIComponent(keywords) : ''),
  njstartOpenBids: 'https://www.njstart.gov/bso/view/search/external/advancedSearchBid.xhtml?openBids=true',
  njstartBid: (docId: string) => `https://www.njstart.gov/bso/external/bidDetail.sdo?docId=${encodeURIComponent(docId)}&external=true&parentUrl=close`,
  publicPurchaseSearch: 'https://www.publicpurchase.com/gems/browse/search',
};

let browserDownUntil = 0;

export interface Snapshot { text: string; links: { t: string; h: string }[] }

const UA = 'Mozilla/5.0 (compatible; CloudGovSI/1.0; +https://cloudgovsi.com)';
const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };
const decode = (s: string) => s.replace(/&(#x?[0-9a-f]+|[a-z]+|#39);/gi, (m, e) => {
  if (ENT[e.toLowerCase()]) return ENT[e.toLowerCase()];
  if (e[0] === '#') { const n = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return Number.isFinite(n) ? String.fromCodePoint(n) : m; }
  return m;
});

/** Turns server-rendered HTML into visible text plus its https links. Exported for tests. */
export function htmlSnapshot(html: string, base: string): Snapshot {
  const body = html.replace(/<(script|style|noscript|svg|template)[^>]*>[\s\S]*?<\/\1>/gi, ' ').replace(/<!--[\s\S]*?-->/g, ' ');
  const links: { t: string; h: string }[] = [];
  const seen = new Set<string>();
  for (const m of body.matchAll(/<a\b[^>]*href\s*=\s*(["'])(.*?)\1[^>]*>([\s\S]*?)<\/a>/gi)) {
    let h = '';
    try { h = new URL(decode(m[2]), base).href; } catch { continue; }
    const t = decode(m[3].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim().slice(0, 160);
    if (!/^https:\/\//.test(h) || !t || seen.has(h)) continue;
    seen.add(h); links.push({ t, h });
    if (links.length >= 400) break;
  }
  const text = decode(body.replace(/<(br|\/p|\/div|\/li|\/tr|\/h[1-6]|\/td|\/th|\/dt|\/dd)[^>]*>/gi, '\n').replace(/<[^>]+>/g, ' '))
    .replace(/[ \t\f\v]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim();
  return { text, links };
}

/** True when a fetched page is an empty shell that needs JavaScript to show its content. */
export const needsBrowser = (s: Snapshot) => s.text.length < 1200 || /enable javascript|requires javascript|you need to enable/i.test(s.text.slice(0, 2000));

async function fetchSnapshot(url: string): Promise<Snapshot | null> {
  try {
    const r = await fetch(url, { headers: { 'user-agent': UA, accept: 'text/html,application/xhtml+xml' }, redirect: 'follow', signal: AbortSignal.timeout(25000) });
    if (!r.ok || !/html/i.test(r.headers.get('content-type') || '')) return null;
    const snap = htmlSnapshot(await r.text(), r.url || url);
    return needsBrowser(snap) ? null : snap;
  } catch { return null; }
}

async function launch(env: Env) {
  let last: unknown;
  for (let i = 0; i < 3; i++) {
    try { return await puppeteer.launch(env.BROWSER); }
    catch (e) { last = e; await new Promise(r => setTimeout(r, 3000 * (i + 1))); }
  }
  throw new Error('Cloudflare Browser Rendering is not responding right now: ' + String((last as any)?.message || last).slice(0, 160));
}

/**
 * Reads a public page and returns its visible text plus every link on it, so each listing can
 * point at its own page. Server-rendered pages are fetched directly; pages that need JavaScript
 * (sam.gov search, NJSTART) open in Cloudflare Browser Rendering, with retries.
 * If keywords are given and the page has a search box, they are typed into it (browser only).
 */
export async function snapshot(env: Env, url: string, keywords = ''): Promise<Snapshot> {
  if (!keywords && !/^https:\/\/(sam\.gov|www\.njstart\.gov)\//.test(url)) {
    const quick = await fetchSnapshot(url);
    if (quick) return quick;
  }
  // Circuit breaker: once the hosted browser stops answering (daily limit, outage), don't keep trying for 30 minutes.
  if (Date.now() < browserDownUntil) throw new HttpError(503, 'The hosted browser is resting after repeated failures; try again in a few minutes.');
  let browser: any;
  try { browser = await launch(env); } catch (e) { browserDownUntil = Date.now() + 30 * 60e3; throw e; }
  try {
    const page = await browser.newPage();
    await page.setUserAgent(UA);
    await page.goto(url, { waitUntil: 'networkidle2', timeout: 50000 });
    if (keywords) {
      const box = await page.$('input[type="search"], input[name*="keyword" i], input[name*="search" i], input[name="q"], form input[type="text"]');
      if (box) {
        await box.type(keywords);
        await Promise.all([page.waitForNavigation({ waitUntil: 'networkidle2', timeout: 45000 }).catch(() => null), box.press('Enter')]);
      }
    }
    return await page.evaluate(() => {
      const d = (globalThis as any).document;
      const seen = new Set<string>();
      const links: { t: string; h: string }[] = [];
      for (const a of d.querySelectorAll('a[href]')) {
        const h = String(a.href || '');
        const t = String(a.innerText || a.title || '').trim().replace(/\s+/g, ' ').slice(0, 160);
        if (!/^https:\/\//.test(h) || !t || seen.has(h)) continue;
        seen.add(h);
        links.push({ t, h });
        if (links.length >= 400) break;
      }
      return { text: String(d.body.innerText || ''), links };
    });
  } finally {
    await browser.close().catch(() => {});
  }
}

/** Plain page text, for reading one solicitation. */
export async function pageText(env: Env, url: string): Promise<string> {
  return (await snapshot(env, url)).text;
}
