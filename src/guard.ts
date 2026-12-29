/**
 * Truncation guard. Every prompt input goes through fit(): it is kept whole when it fits. When it does not,
 * long strings are shortened first, then whole list items are dropped from the end with a note saying how many,
 * so the JSON stays valid and the model knows something was left out. Every cut is recorded and shown in
 * the maintenance report, so budgets can be raised where it matters.
 */
import { Db } from './db';
import { Env } from './types';

type Ev = { where: string; original: number; kept: number };
const pending: Ev[] = [];

export function record(where: string, original: number, kept: number) {
  if (pending.length < 500) pending.push({ where, original, kept });
}

export async function flushTruncations(env: Env) {
  if (!pending.length) return;
  const rows = pending.splice(0).map(e => ({ where_: e.where.slice(0, 80), original: e.original, kept: e.kept }));
  await new Db(env, 'service').insert('truncation_events', rows).catch(() => {});
}

const capStrings = (v: any, cap: number): any =>
  typeof v === 'string' ? (v.length > cap ? v.slice(0, cap) + ` [… ${v.length - cap} more characters]` : v)
  : Array.isArray(v) ? v.map(x => capStrings(x, cap))
  : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, capStrings(x, cap)])) : v;

function longestArray(v: any, path: any[] = [], best: { path: any[]; len: number } = { path: [], len: 0 }) {
  if (Array.isArray(v)) { if (v.length > best.len) { best.path = path; best.len = v.length; } v.forEach((x, i) => longestArray(x, [...path, i], best)); }
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) longestArray(x, [...path, k], best);
  return best;
}

/** Text to put in a prompt: the value as is when it fits `budget` characters, otherwise a valid, marked shortening. */
export function fit(where: string, v: any, budget: number): string {
  if (v === undefined || v === null) return JSON.stringify(v ?? null);
  if (typeof v === 'string') {
    if (v.length <= budget) return v;
    record(where, v.length, budget);
    const head = Math.floor(budget * 0.85), tail = Math.max(0, budget - head - 80);
    return v.slice(0, head) + `\n[… ${v.length - head - tail} characters not shown …]\n` + (tail ? v.slice(-tail) : '');
  }
  let s = JSON.stringify(v);
  if (s.length <= budget) return s;
  const original = s.length;
  let w = JSON.parse(s);
  for (const cap of [20000, 8000, 3000, 1200, 400]) { w = capStrings(w, cap); s = JSON.stringify(w); if (s.length <= budget) { record(where, original, s.length); return s; } }
  for (let i = 0; i < 60 && s.length > budget; i++) {
    const { path, len } = longestArray(w);
    if (len < 2) break;
    let parent: any = w; for (const k of path) parent = parent[k];
    // Fold an earlier marker into the new one so it always gives the total left out.
    let prior = 0; const lastEl = parent[parent.length - 1];
    if (typeof lastEl === 'string') { const m = lastEl.match(/^\[(\d+) more items not shown\]$/); if (m) { prior = Number(m[1]); parent.pop(); } }
    const keep = Math.max(1, Math.floor(parent.length * 0.75));
    const dropped = parent.length - keep + prior;
    parent.splice(keep);
    parent.push(`[${dropped} more items not shown]`);
    s = JSON.stringify(w);
  }
  record(where, original, Math.min(s.length, budget));
  return s.length <= budget ? s : s.slice(0, budget);
}
