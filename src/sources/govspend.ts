/**
 * GovSpend source (parked). Reads a customer's own GovSpend bids through the GovSpend API with that
 * customer's own key; CloudGovSI never shares one company's GovSpend data with another.
 *
 * Two switches must both be on before anything is called:
 *  1. Platform gate, the Worker variable GOVSPEND_ENABLED: unset = parked, "operator" = only the operator
 *     workspace (for testing after API access is confirmed), "on" = every workspace (after approval).
 *  2. The workspace has saved its own GovSpend API key.
 * Each search asks for a capped number of records, because GovSpend meters records against the plan.
 */
import { Db } from '../db';
import { Env, HttpError, Listing } from '../types';

const BASE = 'https://api.govspend.com';
export const GS_KEY = 'govspend_api_key';
export type GsGate = 'off' | 'operator' | 'on';
export type GsSettings = { keywords: string[]; states: string[]; maxRecords: number; daily: boolean };

export const gateOf = (env: Env): GsGate => {
  const v = String((env as any).GOVSPEND_ENABLED || '').trim().toLowerCase();
  return v === 'on' ? 'on' : v === 'operator' ? 'operator' : 'off';
};
/** Whether this workspace may use GovSpend at all (key aside). */
export const allowed = (env: Env, kind: string) => { const g = gateOf(env); return g === 'on' || (g === 'operator' && kind === 'internal'); };

export function settingsFrom(profile: any): GsSettings {
  const g = profile?.govspend || {};
  const list = (x: any) => (Array.isArray(x) ? x : String(x || '').split(/[,\n]/)).map((s: any) => String(s).trim()).filter(Boolean);
  const kw = list(g.keywords);
  const fallback = list(profile?.keywords || profile?.capabilityKeywords).slice(0, 8);
  return {
    keywords: (kw.length ? kw : fallback).slice(0, 20).map(s => s.slice(0, 80)),
    states: list(g.states).map(s => s.toUpperCase()).filter(s => /^[A-Z]{2}$/.test(s)).slice(0, 56),
    maxRecords: Math.min(200, Math.max(10, Number(g.maxRecords) || 50)),
    daily: g.daily !== false,
  };
}

async function call(key: string, method: 'GET' | 'POST', path: string, body?: any) {
  const r = await fetch(BASE + path, {
    method,
    headers: { 'x-api-key': key, 'content-type': 'application/json', accept: 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const d: any = await r.json().catch(() => ({}));
  if (r.ok) return d;
  const why = r.status === 401 ? 'GovSpend did not accept the API key.'
    : r.status === 403 ? 'This GovSpend account does not include API access for bids.'
    : r.status === 429 ? `GovSpend's rate limit was reached${d?.retryAfterMs ? `; try again in ${Math.ceil(d.retryAfterMs / 60000)} min` : ''}.`
    : `GovSpend returned ${r.status}${d?.detail ? ': ' + String(d.detail).slice(0, 160) : ''}.`;
  throw new HttpError(r.status === 401 || r.status === 403 ? 400 : 502, why);
}

const pick = (o: any, ...paths: string[]) => {
  for (const p of paths) { const v = p.split('.').reduce((a, k) => (a == null ? a : a[k]), o); if (v != null && v !== '') return v; }
  return undefined;
};
const day = (v: any) => (v ? String(v).slice(0, 10) : undefined);

/** One GovSpend bid record as a CloudGovSI listing. Field names are read defensively. */
export function toListing(b: any): Listing | null {
  const title = pick(b, 'title', 'name', 'bidTitle');
  if (!title) return null;
  const agency = pick(b, 'agency.name', 'agencyName', 'agency');
  const state = pick(b, 'agency.stateCode', 'stateCode', 'state');
  const url = pick(b, 'url', 'sourceUrl', 'link', 'bidUrl', 'govspendUrl');
  const desc = pick(b, 'description', 'summary', 'scope');
  const number = pick(b, 'solicitationNumber', 'bidNumber', 'number', 'referenceNumber');
  return {
    title: String(title).slice(0, 500),
    number: String(number || 'GS-' + (pick(b, 'id') || title)).slice(0, 120),
    agency: agency ? `${typeof agency === 'string' ? agency : ''}${state ? ` (${state})` : ''}`.trim() || undefined : undefined,
    due: day(pick(b, 'dueDate', 'closeDate', 'responseDate')),
    url: typeof url === 'string' && /^https:\/\//.test(url) ? url : undefined,
    summary: desc ? String(desc).slice(0, 1200) : undefined,
    naics: pick(b, 'naics', 'naicsCode') ? String(pick(b, 'naics', 'naicsCode')).slice(0, 6) : undefined,
    setAside: pick(b, 'setAside', 'setAsideType') ? String(pick(b, 'setAside', 'setAsideType')) : undefined,
    type: pick(b, 'type', 'bidType') ? String(pick(b, 'type', 'bidType')) : 'Bid',
    detail: desc ? String(desc).slice(0, 20000) : undefined,
  };
}

/** Open bids matching the workspace's GovSpend keywords and states, soonest due first. */
export async function searchGovspend(key: string, s: GsSettings): Promise<Listing[]> {
  if (!s.keywords.length) throw new HttpError(400, 'Add GovSpend keywords on the Discover tab first.');
  const and: any[] = [{ field: 'dueDate', gte: new Date().toISOString().slice(0, 10) }];
  if (s.states.length) and.push({ field: 'agency.stateCode', in: s.states });
  const d = await call(key, 'POST', '/v1/search', {
    dataset: 'bids', mode: 'lexical', query: s.keywords, filter: { and },
    sort: [{ field: 'dueDate', dir: 'asc' }], page: { size: s.maxRecords },
  });
  const out = (Array.isArray(d?.data) ? d.data : []).map(toListing).filter(Boolean) as Listing[];
  (out as any).partial = d?.total?.count > out.length ? `${out.length} of ${d.total.count} matches; raise the record cap to read more` : '';
  return out;
}

/** Checks the key without pulling bid records: lists the bids dataset's fields. */
export async function testKey(key: string) {
  const d = await call(key, 'GET', '/v1/fields/bids');
  const n = Array.isArray(d) ? d.length : Array.isArray(d?.fields) ? d.fields.length : Array.isArray(d?.data) ? d.data.length : 0;
  return { ok: true, fields: n };
}

export async function saveSettings(db: Db, ws: string, b: any, who: string) {
  const [row] = await db.select('capture_profiles', `select=data&workspace_id=eq.${ws}`);
  const data = row?.data || {};
  const s = settingsFrom({ ...data, govspend: { keywords: b.keywords, states: b.states, maxRecords: b.maxRecords, daily: b.daily } });
  data.govspend = s;
  await db.upsert('capture_profiles', [{ workspace_id: ws, data }], 'workspace_id');
  await db.audit(ws, 'govspend', `${who} set GovSpend search: ${s.keywords.length} keywords, ${s.states.join(' ') || 'all states'}, up to ${s.maxRecords} records a scan${s.daily ? ', in the morning scan' : ''}`);
  return s;
}
