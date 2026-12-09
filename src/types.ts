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
}

export type Source = 'SAM.gov' | 'NJSTART' | 'Public Purchase' | 'IonWave' | 'Grants.gov' | 'Recompete';
export const SOURCES: Source[] = ['SAM.gov', 'NJSTART', 'Public Purchase', 'IonWave', 'Grants.gov', 'Recompete'];
/** Sources the scanner reads on a schedule. */
export const SCANNED: Source[] = ['SAM.gov', 'NJSTART', 'Grants.gov'];
/** Sources that arrive by email rather than by scanning. */
export const EMAIL_SOURCES: Source[] = ['Public Purchase', 'IonWave'];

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

export class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
