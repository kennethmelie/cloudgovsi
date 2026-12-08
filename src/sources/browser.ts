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

/**
 * Public Purchase shows bids only to signed-in vendors. The company's own
 * credentials come from Cloudflare secrets the owner sets; they never pass
 * through Claude or the browser UI. Returns the text of the vendor's bid list.
 */
export async function publicPurchaseBids(env: Env): Promise<string> {
  if (!env.PUBLICPURCHASE_USERNAME || !env.PUBLICPURCHASE_PASSWORD) {
    throw new Error('Public Purchase sign-in is not set up. Add PUBLICPURCHASE_USERNAME and PUBLICPURCHASE_PASSWORD in Cloudflare.');
  }
  const browser = await puppeteer.launch(env.BROWSER);
  try {
    const page = await browser.newPage();
    await page.goto(PUBLIC_PURCHASE_LOGIN, { waitUntil: 'networkidle2', timeout: 45000 });
    const user = await page.$('input[name="uname"], input[name="username"], input[type="email"], input[type="text"]');
    const pass = await page.$('input[type="password"]');
    if (!user || !pass) throw new Error('Public Purchase sign-in form changed; update the selectors in src/sources/browser.ts.');
    await user.type(env.PUBLICPURCHASE_USERNAME);
    await pass.type(env.PUBLICPURCHASE_PASSWORD);
    await Promise.all([page.waitForNavigation({ waitUntil: 'networkidle2', timeout: 45000 }), pass.press('Enter')]);
    if (await page.$('input[type="password"]')) throw new Error('Public Purchase did not accept the stored sign-in.');
    // The vendor home page lists the bids matched to the company's registered categories.
    return await page.evaluate(() => (globalThis as any).document.body.innerText);
  } finally {
    await browser.close();
  }
}
