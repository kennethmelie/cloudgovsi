/**
 * Garbage collector: removes records that are dead by definition and nothing else.
 *  - sign-in request log older than 7 days (only used to rate-limit sign-in codes)
 *  - cached search results older than 7 days (rebuilt on the next search)
 *  - scan run history older than 90 days (the app shows the last 30)
 *  - news items older than 180 days that never matched the profile
 *  - invites never accepted after 30 days
 *  - stored files with no document row (an upload that failed half-way) once they are 7 days old,
 *    and files whose workspace no longer exists
 * Document rows whose file is missing are reported, never deleted: they may be someone's only record.
 * The audit ledger, bids, drafts, documents, billing records and anything a person wrote are never touched.
 */
import { Db } from './db';
import { Env } from './types';

const ago = (days: number) => new Date(Date.now() - days * 864e5).toISOString();
const RULES: [table: string, col: string, filter: string, label: string][] = [
  ['signin_requests', 'at', 'at=lt.{7}', 'sign-in requests older than 7 days'],
  ['sam_cache', 'at', 'at=lt.{7}', 'cached search results older than 7 days'],
  ['scan_runs', 'id', 'started_at=lt.{90}', 'scan history older than 90 days'],
  ['news_items', 'url', 'found_at=lt.{180}&matched=eq.[]', 'unmatched news older than 180 days'],
  ['workspace_invites', 'email', 'created_at=lt.{30}', 'invites not accepted after 30 days'],
];

export async function collectGarbage(env: Env, dryRun = true) {
  const db = new Db(env, 'service');
  const report: { item: string; count: number; deleted: boolean }[] = [];
  for (const [table, col, f0, label] of RULES) {
    const f = f0.replace(/\{(\d+)\}/, (_, d) => ago(Number(d)));
    const rows = await db.select(table, `select=${col}&${f}&limit=5000`).catch(() => null);
    if (rows === null) { report.push({ item: label + ' (could not read)', count: 0, deleted: false }); continue; }
    if (rows.length && !dryRun) await db.call(`/${table}?${f}`, { method: 'DELETE' });
    report.push({ item: label, count: rows.length, deleted: !dryRun && rows.length > 0 });
  }

  // Stored files against document rows.
  const [docs, wss] = await Promise.all([
    db.select('documents', 'select=r2_key&limit=100000'),
    db.select('workspaces', 'select=id&limit=100000'),
  ]);
  const keys = new Set(docs.map((d: any) => d.r2_key));
  const live = new Set(wss.map((w: any) => w.id));
  const seen = new Set<string>();
  const orphans: string[] = [];
  let cursor: string | undefined;
  do {
    const page: R2Objects = await env.DOCS.list({ cursor, limit: 1000 });
    for (const o of page.objects) {
      seen.add(o.key);
      const ws = o.key.split('/')[0];
      const old = o.uploaded.getTime() < Date.now() - 7 * 864e5;
      if (!live.has(ws) || (!keys.has(o.key) && old)) orphans.push(o.key);
    }
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  if (orphans.length && !dryRun) for (let i = 0; i < orphans.length; i += 1000) await env.DOCS.delete(orphans.slice(i, i + 1000));
  report.push({ item: 'stored files with no document row or no workspace', count: orphans.length, deleted: !dryRun && orphans.length > 0 });
  const missing = [...keys].filter(k => !seen.has(k));
  report.push({ item: 'document rows whose file is missing (reported only)', count: missing.length, deleted: false });

  return { dryRun, at: new Date().toISOString(), files: seen.size, documents: keys.size, report };
}
