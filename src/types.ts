export interface Env {
  ASSETS: Fetcher;
  BROWSER: Fetcher;
  DOCS: R2Bucket;
  MAILER?: SendEmail;
  ALERT_FROM?: string;
  SUPABASE_URL: string;
  SUPABASE_PUBLISHABLE_KEY: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
  ANTHROPIC_API_KEY?: string;
  SAM_API_KEY?: string;
  CLAUDE_MODEL_FAST: string;
  CLAUDE_MODEL_DEEP: string;
  DEFAULT_WORKSPACE_ID: string;
  INBOUND_ADDRESS?: string;
  INBOUND_OWNER_ADDRESSES?: string;
  STRIPE_SECRET_KEY?: string;
  STRIPE_PORTAL_CONFIG?: string;
}

export type Source = 'SAM.gov' | 'NJSTART' | 'Public Purchase' | 'IonWave' | 'BidNet Direct' | 'Bonfire' | 'DemandStar' | 'OpenGov' | 'GSA eBuy' | 'NASA SEWP' | 'Grants.gov' | 'GovSpend' | 'Recompete' | 'Other';
export const SOURCES: Source[] = ['SAM.gov', 'NJSTART', 'Public Purchase', 'IonWave', 'BidNet Direct', 'Bonfire', 'DemandStar', 'OpenGov', 'GSA eBuy', 'NASA SEWP', 'Grants.gov', 'GovSpend', 'Recompete', 'Other'];

/** Which source a solicitation link belongs to, from its host. */
export function sourceForUrl(u: string): Source {
  let h = '';
  try { h = new URL(u).hostname.toLowerCase(); } catch { return 'Other'; }
  const is = (d: string) => h === d || h.endsWith('.' + d);
  if (is('sam.gov')) return 'SAM.gov';
  if (is('njstart.gov') || is('nj.gov') || is('state.nj.us')) return 'NJSTART';
  if (is('publicpurchase.com')) return 'Public Purchase';
  if (is('ionwave.net')) return 'IonWave';
  if (is('bidnetdirect.com') || is('bidnet.com')) return 'BidNet Direct';
  if (is('bonfirehub.com') || is('gobonfire.com')) return 'Bonfire';
  if (is('demandstar.com')) return 'DemandStar';
  if (is('opengov.com')) return 'OpenGov';
  if (is('ebuy.gsa.gov')) return 'GSA eBuy';
  if (is('sewp.nasa.gov')) return 'NASA SEWP';
  if (is('grants.gov')) return 'Grants.gov';
  if (is('usaspending.gov')) return 'Recompete';
  return 'Other';
}
/** Sources the scanner reads on a schedule. */
export const SCANNED: Source[] = ['SAM.gov', 'NJSTART', 'Grants.gov'];
/** Sources that arrive by email rather than by scanning. */
export const EMAIL_SOURCES: Source[] = ['Public Purchase', 'IonWave', 'BidNet Direct', 'Bonfire', 'DemandStar', 'OpenGov', 'GSA eBuy', 'NASA SEWP'];

export interface Listing {
  title: string;
  number?: string;
  agency?: string;
  due?: string;
  url?: string;
  summary?: string;
  naics?: string;
  setAside?: string;
  type?: string;
  detail?: string;
  /** Points of contact named on the notice (SAM.gov lists them in the API). */
  contacts?: { name: string; title: string; email: string; phone: string; role: string }[];
}

export interface Opportunity {
  workspace_id: string;
  id: string;
  source: Source;
  title: string;
  number?: string | null;
  agency?: string | null;
  due?: string | null;
  url?: string | null;
  summary?: string | null;
  naics?: string | null;
  set_aside?: string | null;
  type?: string | null;
  detail?: string | null;
  contacts?: Listing['contacts'] | null;
  stage?: string;
  pwin?: number | null;
  requires_subcontracting?: boolean | null;
  set_aside_ok?: boolean | null;
  reasons?: string[];
  gaps?: string[];
  scored_at?: string | null;
  found_at?: string;
  confirmation?: string | null;
  submitted_at?: string | null;
  [extra: string]: any;
}

/**
 * A user-supplied link the Worker will fetch: https only, a public host name, never a bare IP, localhost,
 * an internal name or CloudGovSI itself (so it can't be used to probe internal services or loop back).
 */
export function publicUrl(raw: string): URL {
  let u: URL;
  try { u = new URL(String(raw || '').trim()); } catch { throw new HttpError(400, 'Use a full https:// link.'); }
  const h = u.hostname.toLowerCase();
  if (u.protocol !== 'https:' || u.username || u.password || (u.port && u.port !== '443')) throw new HttpError(400, 'Use a plain https:// link.');
  if (!h.includes('.') || /^[\d.]+$/.test(h) || h.includes(':') || h.startsWith('[') || /(^|\.)(localhost|local|internal|intranet|lan|home|corp|test|invalid|example)$/.test(h) || /(^|\.)cloudgovsi\.com$/.test(h) || /(^|\.)(workers\.dev|supabase\.co|r2\.cloudflarestorage\.com)$/.test(h)) throw new HttpError(400, 'That link points to a private or internal address.');
  return u;
}

export class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
