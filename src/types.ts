export interface Env {
  ASSETS: Fetcher;
  BROWSER: Fetcher;
  SUPABASE_URL: string;
  SUPABASE_PUBLISHABLE_KEY: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
  ANTHROPIC_API_KEY?: string;
  SAM_API_KEY?: string;
  PUBLICPURCHASE_USERNAME?: string;
  PUBLICPURCHASE_PASSWORD?: string;
  CLAUDE_MODEL_FAST: string;
  CLAUDE_MODEL_DEEP: string;
  DEFAULT_WORKSPACE_ID: string;
}

export type Source = 'SAM.gov' | 'NJSTART' | 'Public Purchase';
export const SOURCES: Source[] = ['SAM.gov', 'NJSTART', 'Public Purchase'];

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
}

export class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
