import PostalMime from 'postal-mime';
import { Env } from '../types';
import type { Snapshot } from './browser';

const MAX_BYTES = 5 * 1024 * 1024;

const stripTags = (h: string) =>
  h.replace(/<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<br\s*\/?>|<\/(p|div|tr|li|h\d)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim();

export type EmailSource = 'Public Purchase' | 'IonWave' | 'BidNet Direct' | 'Bonfire' | 'DemandStar' | 'OpenGov' | 'GSA eBuy' | 'NASA SEWP' | 'Other' | 'News';
export interface InboundCheck { ok: boolean; reason?: string; source?: EmailSource }

/** Bid-notice senders CloudGovSI accepts, by domain. IonWave notices come from <agency>@customer.ionwave.net. */
function sourceForDomain(domain: string, local = ''): EmailSource | undefined {
  if (domain === 'publicpurchase.com' || domain.endsWith('.publicpurchase.com')) return 'Public Purchase';
  if (domain === 'ionwave.net' || domain.endsWith('.ionwave.net')) return 'IonWave';
  // BidNet Direct (Jersey City and many NJ towns, schools and authorities) sends its bid alerts from these domains.
  if (/(^|\.)(bidnetdirect\.com|bidnet\.com|mdfcommerce\.com)$/.test(domain)) return 'BidNet Direct';
  // Bonfire (now part of Euna Solutions), DemandStar and OpenGov Procurement send bid alerts to registered vendors.
  if (/(^|\.)(bonfirehub\.com|gobonfire\.com|eunasolutions\.com)$/.test(domain)) return 'Bonfire';
  if (/(^|\.)demandstar\.com$/.test(domain)) return 'DemandStar';
  if (/(^|\.)opengov\.com$/.test(domain)) return 'OpenGov';
  // GSA eBuy and NASA SEWP RFQ notices: only their own mailers, not every gsa.gov or nasa.gov address.
  if ((domain === 'gsa.gov' || domain.endsWith('.gsa.gov')) && /ebuy/.test(local + ' ' + domain)) return 'GSA eBuy';
  if ((domain === 'nasa.gov' || domain.endsWith('.nasa.gov')) && /sewp/.test(local + ' ' + domain)) return 'NASA SEWP';
  // Contracting news newsletters (GovCon Wire, ExecutiveGov and the rest of Executive Mosaic): headlines, not bids.
  if (/(^|\.)(govconwire\.com|executivegov\.com|executivemosaic\.com|potomacofficersclub\.com)$/.test(domain)) return 'News';
  // APEX Accelerator bid-match notices (NJIT and many centers send them through eCenterDirect).
  if (/(^|\.)(ecenterdirect\.com|njit\.edu)$/.test(domain)) return 'Other';
  return undefined;
}

/**
 * Accepts mail only from a known bid-notice sender (Public Purchase, IonWave)
 * or from the owner's own addresses (forwarding), and only when the sender
 * passed SPF or DKIM.
 */
export function checkSender(env: Env, from: string, headers: Headers, size: number): InboundCheck {
  if (size > MAX_BYTES) return { ok: false, reason: 'Message too large' };
  const addr = from.toLowerCase().trim();
  const [local, domain = ''] = addr.split('@');
  const owners = (env.INBOUND_OWNER_ADDRESSES || '').toLowerCase().split(',').map(s => s.trim()).filter(Boolean);
  const source = sourceForDomain(domain, local);
  const auth = (headers.get('authentication-results') || headers.get('arc-authentication-results') || '').toLowerCase();
  if (source || owners.includes(addr)) {
    if (auth && !/dkim=pass|spf=pass/.test(auth)) return { ok: false, reason: 'Sender failed SPF and DKIM' };
    return { ok: true, source };
  }
  // A mailbox rule that redirects mail (for example Network Solutions to bids@) changes the envelope sender.
  // Then trust the visible From only when that sender's own DKIM signature, or the forwarder's ARC seal, passed.
  const hdrFrom = ((headers.get('from') || '').match(/[^\s<>"]+@[^\s<>"]+/) || [''])[0].toLowerCase();
  const [hdrLocal, hdrDomain = ''] = hdrFrom.split('@');
  const viaSource = sourceForDomain(hdrDomain, hdrLocal);
  const dkimAligned = hdrDomain && new RegExp('dkim=pass[^;]*header\\.(d|i)=@?([a-z0-9.-]*\\.)?' + hdrDomain.replace(/\./g, '\\.')).test(auth);
  if (viaSource && (dkimAligned || /\barc=pass/.test(auth))) return { ok: true, source: viaSource };
  return { ok: false, reason: 'Sender not accepted' };
}

/** Turns one inbound email into page-like text plus the links it contains. */
export async function emailSnapshot(raw: ReadableStream): Promise<{ subject: string; snap: Snapshot; detected?: EmailSource }> {
  const mail = await PostalMime.parse(raw);
  const html = mail.html || '';
  const links: { t: string; h: string }[] = [];
  const seen = new Set<string>();
  for (const m of html.matchAll(/<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    const h = m[1].replace(/&amp;/g, '&').trim();
    const t = stripTags(m[2]).slice(0, 160);
    if (!/^https:\/\//i.test(h) || !t || seen.has(h)) continue;
    seen.add(h);
    links.push({ t, h });
    if (links.length >= 400) break;
  }
  const text = (mail.text && mail.text.trim()) || stripTags(html);
  for (const m of text.matchAll(/https:\/\/[^\s<>"')]+/g)) {
    if (!seen.has(m[0]) && links.length < 400) { seen.add(m[0]); links.push({ t: m[0], h: m[0] }); }
  }
  const subject = mail.subject || '';
  // For forwarded mail the sender is the owner, so tell the source from the content.
  const all = subject + ' ' + text + ' ' + links.map(l => l.h).join(' ');
  return { subject, snap: { text: `Subject: ${subject}\n\n${text}`, links }, detected: detectSource(all) };
}

/** For forwarded mail the sender is the owner, so tell the source from the content. Most specific first. */
export function detectSource(all: string): EmailSource | undefined {
  const rules: [RegExp, EmailSource][] = [
    [/ebuy\.gsa\.gov|\bGSA eBuy\b|\beBuy RFQ\b/i, 'GSA eBuy'],
    [/sewp\.nasa\.gov|\bSEWP\b/i, 'NASA SEWP'],
    [/ionwave\.net|ionwave/i, 'IonWave'],
    [/publicpurchase\.com|public ?purchase/i, 'Public Purchase'],
    [/bidnetdirect\.com|bidnet direct/i, 'BidNet Direct'],
    [/bonfirehub\.com|gobonfire\.com|\bbonfire\b/i, 'Bonfire'],
    [/demandstar\.com|demandstar/i, 'DemandStar'],
    [/procurement\.opengov\.com|opengov procurement/i, 'OpenGov'],
  ];
  return rules.find(([re]) => re.test(all))?.[1];
}
