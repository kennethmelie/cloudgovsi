import { sha256 } from './agents';
import { Db, enc } from './db';
import { Env, HttpError } from './types';

/** Creates a workspace API key. The full key is shown once; only its SHA-256 is stored. */
export async function createKey(db: Db, ws: string, name: string, who: string) {
  const raw = 'cgsi_' + [...crypto.getRandomValues(new Uint8Array(24))].map(b => b.toString(16).padStart(2, '0')).join('');
  await db.insert('api_keys', { workspace_id: ws, name: name.slice(0, 80) || 'API key', prefix: raw.slice(0, 12), key_hash: await sha256(raw), created_by: who });
  await db.audit(ws, 'api-key', `created "${name.slice(0, 80)}" (${raw.slice(0, 12)}…) by ${who}`);
  return raw;
}

/** Resolves a Bearer API key to its workspace, using the service role. */
export async function workspaceForKey(env: Env, req: Request): Promise<{ ws: string; db: Db; keyId: string } | null> {
  const h = req.headers.get('authorization') || req.headers.get('x-api-key') || '';
  const raw = h.replace(/^Bearer\s+/i, '').trim();
  if (!raw.startsWith('cgsi_')) return null;
  const db = new Db(env, 'service');
  const [k] = await db.select('api_keys', `select=id,workspace_id,revoked_at&key_hash=eq.${enc(await sha256(raw))}`);
  if (!k || k.revoked_at) throw new HttpError(401, 'API key is not valid.');
  db.update('api_keys', `id=eq.${k.id}`, { last_used_at: new Date().toISOString() }).catch(() => {});
  return { ws: k.workspace_id, db, keyId: k.id };
}
