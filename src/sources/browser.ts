import puppeteer from '@cloudflare/puppeteer';
import { Env } from '../types';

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

export interface Snapshot { text: string; links: { t: string; h: string }[] }

/**
 * Opens a public page in Cloudflare Browser Rendering and returns its visible
 * text plus every link on it, so each listing can point at its own page.
 * If keywords are given and the page has a search box, they are typed into it.
 */
export async function snapshot(env: Env, url: string, keywords = ''): Promise<Snapshot> {
  const browser = await puppeteer.launch(env.BROWSER);
  try {
    const page = await browser.newPage();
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
    await browser.close();
  }
}

/** Plain page text, for reading one solicitation. */
export async function pageText(env: Env, url: string): Promise<string> {
  return (await snapshot(env, url)).text;
}
