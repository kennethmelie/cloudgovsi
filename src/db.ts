import { Env, HttpError } from './types';

/**
 * Thin Supabase REST client. With a user token every call runs under that
 * user's row-level security; the service key is used only by the daily cron.
 */
export class Db {
  private base: string;
  private headers: Record<string, string>;

  constructor(env: Env, auth: { token: string } | 'service') {
    this.base = env.SUPABASE_URL + '/rest/v1';
    if (auth === 'service') {
      if (!env.SUPABASE_SERVICE_ROLE_KEY) throw new HttpError(500, 'SUPABASE_SERVICE_ROLE_KEY is not set.');
      this.headers = { apikey: env.SUPABASE_SERVICE_ROLE_KEY, authorization: 'Bearer ' + env.SUPABASE_SERVICE_ROLE_KEY };
    } else {
      this.headers = { apikey: env.SUPABASE_PUBLISHABLE_KEY, authorization: 'Bearer ' + auth.token };
    }
  }

  private async call(path: string, init: RequestInit = {}, extra: Record<string, string> = {}) {
    const r = await fetch(this.base + path, {
      ...init,
      headers: { ...this.headers, 'content-type': 'application/json', ...extra },
    });
    const text = await r.text();
    if (!r.ok) throw new HttpError(r.status === 401 || r.status === 403 ? 403 : 502, 'Database: ' + text.slice(0, 300));
    return text ? JSON.parse(text) : null;
  }

  select<T = any>(table: string, query: string): Promise<T[]> {
    return this.call(`/${table}?${query}`);
  }
  upsert<T = any>(table: string, rows: object | object[], onConflict: string): Promise<T[]> {
    return this.call(`/${table}?on_conflict=${onConflict}`, { method: 'POST', body: JSON.stringify(rows) }, { prefer: 'resolution=merge-duplicates,return=representation' });
  }
  insert<T = any>(table: string, rows: object | object[]): Promise<T[]> {
    return this.call(`/${table}`, { method: 'POST', body: JSON.stringify(rows) }, { prefer: 'return=representation' });
  }
  update<T = any>(table: string, filter: string, patch: object): Promise<T[]> {
    return this.call(`/${table}?${filter}`, { method: 'PATCH', body: JSON.stringify(patch) }, { prefer: 'return=representation' });
  }
  rpc<T = any>(fn: string, args: object): Promise<T> {
    return this.call(`/rpc/${fn}`, { method: 'POST', body: JSON.stringify(args) });
  }

  async audit(workspaceId: string, action: string, detail: string) {
    await this.insert('audit_ledger', { workspace_id: workspaceId, action, detail: detail.slice(0, 500) });
  }

  async workspaceFor(userId: string): Promise<string> {
    const rows = await this.select<{ workspace_id: string }>('workspace_members', `select=workspace_id&user_id=eq.${userId}&limit=1`);
    if (!rows.length) throw new HttpError(403, 'Your account has no workspace yet. Ask the owner to invite your email.');
    return rows[0].workspace_id;
  }
}

export const enc = encodeURIComponent;
