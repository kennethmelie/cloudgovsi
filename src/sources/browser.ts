import puppeteer from '@cloudflare/puppeteer';
import { Env } from '../types';

const NJSTART_OPEN_BIDS = 'https://www.njstart.gov/bso/view/search/external/advancedSearchBid.xhtml?openBids=true';
const PUBLIC_PURCHASE_LOGIN = 'https://www.publicpurchase.com/gems/login/process';

/** Reads the visible text of one public page with Cloudflare Browser Rendering. */
export async function pageText(env: Env, url: string): Promise<string> {
  const browser = await puppeteer.launch(env.BROWSER);
  try {
    const page = await browser.newPage();
    await page.goto(url, { waitUntil: 'networkidle2', timeout: 45000 });
    return await page.evaluate(() => (globalThis as any).document.body.innerText);
  } finally {
    await browser.close();
  }
}

/** NJSTART public bid search, open bids only. No sign-in needed. */
export function njstartOpenBids(env: Env): Promise<string> {
  return pageText(env, NJSTART_OPEN_BIDS);
}

const PUBLIC_PURCHASE_SEARCH = 'https://www.publicpurchase.com/gems/browse/search';
const bodyText = (page: any): Promise<string> => page.evaluate(() => (globalThis as any).document.body.innerText);

/**
 * Public Purchase open bid search. Read directly; if the site asks for a
 * sign-in and the company's own credentials are set as Cloudflare secrets,
 * sign in and come back to the search. Credentials never pass through Claude.
 * Keywords, when given, are typed into the search box.
 */
export async function publicPurchaseBids(env: Env, keywords = ''): Promise<string> {
  const browser = await puppeteer.launch(env.BROWSER);
  try {
    const page = await browser.newPage();
    await page.goto(PUBLIC_PURCHASE_SEARCH, { waitUntil: 'networkidle2', timeout: 45000 });
    if (await page.$('input[type="password"]')) {
      if (!env.PUBLICPURCHASE_USERNAME || !env.PUBLICPURCHASE_PASSWORD) {
        throw new Error('Public Purchase asked for a sign-in. Add PUBLICPURCHASE_USERNAME and PUBLICPURCHASE_PASSWORD in Cloudflare.');
      }
      if (!page.url().includes('/login')) await page.goto(PUBLIC_PURCHASE_LOGIN, { waitUntil: 'networkidle2', timeout: 45000 });
      const user = await page.$('input[name="uname"], input[name="username"], input[type="email"], input[type="text"]');
      const pass = await page.$('input[type="password"]');
      if (!user || !pass) throw new Error('Public Purchase sign-in form changed; update the selectors in src/sources/browser.ts.');
      await user.type(env.PUBLICPURCHASE_USERNAME);
      await pass.type(env.PUBLICPURCHASE_PASSWORD);
      await Promise.all([page.waitForNavigation({ waitUntil: 'networkidle2', timeout: 45000 }), pass.press('Enter')]);
      if (await page.$('input[type="password"]')) throw new Error('Public Purchase did not accept the stored sign-in.');
      await page.goto(PUBLIC_PURCHASE_SEARCH, { waitUntil: 'networkidle2', timeout: 45000 });
    }
    if (keywords) {
      const box = await page.$('input[type="search"], input[name*="keyword" i], input[name*="search" i], input[name="q"], form input[type="text"]');
      if (box) {
        await box.type(keywords);
        await Promise.all([page.waitForNavigation({ waitUntil: 'networkidle2', timeout: 45000 }).catch(() => null), box.press('Enter')]);
      }
    }
    return await bodyText(page);
  } finally {
    await browser.close();
  }
}
