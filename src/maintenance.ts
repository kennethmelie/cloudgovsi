/**
 * Self-maintenance agent. Runs after each workspace's morning run (and on demand). It checks the things that
 * quietly go wrong, fixes what is safe to fix by itself, and reports the rest with a button to the screen that
 * fixes it. No AI calls: every check reads the database or retries a source.
 *
 * Fixes it makes on its own: re-runs a bid source that failed this morning (once), and re-reads watched pages
 * that have not been read in 3 days. It never changes a bid's stage, deletes anything a person wrote, or sends anything.
 */
import { Db } from './db';
import { scan, profileOf } from './pipeline';
import { readWatch } from './watch';
import { vaultState } from './vault';
import { planOf } from './tenancy';
import { Env, Source } from './types';

type Check = { id: string; name: string; status: 'ok' | 'warn' | 'fail'; detail: string; go?: string; action?: string };
const DAY = 864e5;
const iso = (ms: number) => new Date(ms).toISOString();
const ymd = (ms: number) => iso(ms).slice(0, 10);

/** Why the capability statement may be out of date, or [] when it is current. Also used by the vault screen. */
export async function capabilityScout(db: Db, ws: string) {
  const [vault, [prof], won, pp] = await Promise.all([
    vaultState(db, ws),
    db.select('capture_profiles', `select=updated_at&workspace_id=eq.${ws}`),
    db.select('opportunities', `select=title,updated_at&workspace_id=eq.${ws}&stage=eq.won&order=updated_at.desc&limit=20`),
    db.select('documents', `select=name,kind,created_at&workspace_id=eq.${ws}&kind=eq.past_performance&order=created_at.desc&limit=20`).catch(() => []),
  ]) as any;
  const slot = (vault.slots || []).find((s: any) => s.id === 'capability');
  const doc = slot?.doc;
  const at = doc ? Date.parse(doc.created_at || doc.uploaded_at || '') : NaN;
  const reasons: string[] = [];
  if (!doc) reasons.push('No capability statement is on file.');
  else {
    if (Number.isFinite(at) && Date.now() - at > 180 * DAY) reasons.push(`It is ${Math.round((Date.now() - at) / (30 * DAY))} months old.`);
    if (slot.status === 'expired' || slot.status === 'expiring') reasons.push(slot.status === 'expired' ? 'Its 12-month refresh date has passed.' : 'Its 12-month refresh date is close.');
    if (prof?.updated_at && Number.isFinite(at) && Date.parse(prof.updated_at) > at + DAY) reasons.push('Your capture profile changed after it was made (NAICS, certifications, contacts or capabilities).');
    const newWins = won.filter((o: any) => Number.isFinite(at) && Date.parse(o.updated_at) > at);
    if (newWins.length) reasons.push(`${newWins.length} contract${newWins.length > 1 ? 's' : ''} won since then: ${newWins.slice(0, 3).map((o: any) => o.title).join('; ')}.`);
    const newPP = pp.filter((d: any) => Number.isFinite(at) && Date.parse(d.created_at) > at);
    if (newPP.length) reasons.push(`${newPP.length} past performance document${newPP.length > 1 ? 's' : ''} added since then.`);
  }
  return { current: !reasons.length, reasons, onFile: doc ? { name: doc.name, at: Number.isFinite(at) ? ymd(at) : null } : null };
}

export async function runMaintenance(env: Env, db: Db, ws: string, opts: { fix?: boolean } = {}) {
  const fix = opts.fix !== false;
  const checks: Check[] = [];
  const fixed: string[] = [];
  const now = Date.now();
  const [[w], runs, watch, pursued, trunc] = await Promise.all([
    db.select('workspaces', `select=kind,plan,trial_ends,usage_month,claude_calls,status&id=eq.${ws}`),
    db.select('scan_runs', `select=source,status,found,note,started_at&workspace_id=eq.${ws}&started_at=gte.${iso(now - 3 * DAY)}&order=started_at.desc&limit=60`),
    db.select('watch_pages', `select=*&workspace_id=eq.${ws}&limit=100`),
    db.select('opportunities', `select=id,title,due,stage&workspace_id=eq.${ws}&stage=in.(qualify,write,ready)&limit=500`),
    new Db(env, 'service').select('truncation_events', `select=where_,original,kept&at=gte.${iso(now - DAY)}&limit=500`).catch(() => []),
  ]) as any;

  // 1. Bid sources: the latest run of each.
  const latest: Record<string, any> = {};
  for (const r of runs) if (!latest[r.source]) latest[r.source] = r;
  const failed = Object.values(latest).filter((r: any) => r.status === 'failed');
  if (failed.length && fix) {
    const naics: string[] = ((await profileOf(db, ws)) as any)?.naics || [];
    for (const r of failed as any[]) {
      try { await scan(env, db, ws, [r.source as Source], naics, ''); fixed.push(`Re-ran ${r.source} after this morning's failure.`); }
      catch (e: any) { /* reported below */ }
    }
  }
  const after = fix && failed.length
    ? await db.select('scan_runs', `select=source,status,note&workspace_id=eq.${ws}&started_at=gte.${iso(now - 60e3)}&order=started_at.desc`).catch(() => [])
    : [];
  for (const [src, r] of Object.entries(latest) as [string, any][]) {
    const retry = after.find((x: any) => x.source === src);
    const st = retry ? retry.status : r.status;
    const quiet = runs.filter((x: any) => x.source === src && x.status === 'done').slice(0, 3);
    if (st === 'failed') checks.push({ id: 'src:' + src, name: `${src} scan`, status: 'fail', detail: `Failed${retry ? ' again on retry' : ''}: ${(retry?.note || r.note || 'no detail').slice(0, 160)}`, go: 'discover' });
    else if (quiet.length >= 3 && quiet.every((x: any) => !x.found)) checks.push({ id: 'src:' + src, name: `${src} scan`, status: 'warn', detail: 'Ran but found nothing three times in a row. Check your NAICS codes and keywords, or the source may have changed.', go: 'profile' });
    else checks.push({ id: 'src:' + src, name: `${src} scan`, status: 'ok', detail: `${retry ? 'Fixed on retry. ' : ''}Last run ${String(r.started_at).slice(0, 16).replace('T', ' ')} UTC, ${r.found ?? 0} read.` });
  }
  if (!Object.keys(latest).length) checks.push({ id: 'src:none', name: 'Bid sources', status: 'warn', detail: 'No scan has run in the last 3 days.', go: 'discover' });

  // 2. SAM.gov key for customer workspaces.
  if (w?.kind !== 'internal' && !(env as any).SAM_API_KEY) checks.push({ id: 'sam-key', name: 'SAM.gov API key', status: 'warn', detail: 'No SAM.gov API key is saved, so federal notices are limited. Add yours under Workspace & team.', go: 'workspace' });

  // 3. Watched pages not read for 3 days: re-read them (needs no AI unless new listings appear).
  const staleWatch = watch.filter((p: any) => !p.last_read || now - Date.parse(p.last_read) > 3 * DAY);
  if (staleWatch.length && fix) {
    for (const p of staleWatch.slice(0, 5)) { try { await readWatch(env, db, ws, p); p.__ok = true; fixed.push(`Re-read watched page "${p.name}".`); } catch { /* reported below */ } }
  }
  const stillStale = staleWatch.filter((p: any) => !p.__ok);
  checks.push(stillStale.length
    ? { id: 'watch', name: 'Watched pages', status: 'warn', detail: `${stillStale.length} could not be read in 3 days: ${stillStale.slice(0, 3).map((p: any) => p.name).join(', ')}. Check the address still works.`, go: 'watch' }
    : { id: 'watch', name: 'Watched pages', status: 'ok', detail: `${watch.length} page${watch.length === 1 ? '' : 's'}, all read in the last 3 days${staleWatch.length ? ` (${staleWatch.length} re-read today)` : ''}.` });

  // 4. Pursuits: past due but still open, and due within 3 days.
  const today = ymd(now), soon = ymd(now + 3 * DAY);
  const pastDue = pursued.filter((o: any) => o.due && o.due < today);
  const dueSoon = pursued.filter((o: any) => o.due && o.due >= today && o.due <= soon);
  checks.push(pastDue.length
    ? { id: 'past-due', name: 'Past-due pursuits', status: 'warn', detail: `${pastDue.length} still marked as in progress after their due date: ${pastDue.slice(0, 3).map((o: any) => o.title).join('; ')}. Mark each submitted, no-bid or lost so reports stay accurate.`, go: 'board' }
    : { id: 'past-due', name: 'Past-due pursuits', status: 'ok', detail: 'None.' });
  if (dueSoon.length) checks.push({ id: 'due-soon', name: 'Due in 3 days', status: 'warn', detail: dueSoon.map((o: any) => `${o.title} (${o.due})`).slice(0, 4).join('; '), go: 'submit' });

  // 5. Compliance documents.
  const v = await vaultState(db, ws);
  const bad = v.slots.filter((s: any) => s.status === 'expired' || (s.status === 'expiring'));
  checks.push(bad.length
    ? { id: 'vault', name: 'Compliance documents', status: v.summary.expired ? 'fail' : 'warn', detail: bad.map((s: any) => `${s.name} ${s.status === 'expired' ? 'expired' : 'expiring soon'}`).join('; '), go: 'docs' }
    : { id: 'vault', name: 'Compliance documents', status: 'ok', detail: `${v.summary.onFile} on file, none expiring.` });

  // 6. Capability statement scout.
  const cap = await capabilityScout(db, ws);
  checks.push(cap.current
    ? { id: 'capability', name: 'Capability statement', status: 'ok', detail: `Current (${cap.onFile?.name || 'on file'}${cap.onFile?.at ? ', ' + cap.onFile.at : ''}).` }
    : { id: 'capability', name: 'Capability statement', status: 'warn', detail: cap.reasons.join(' '), go: 'docs', action: 'capRefresh' });

  // 7. Plan: AI allowance and trial end.
  if (w && w.kind !== 'internal') {
    const plan = planOf(w.plan); const used = w.usage_month === iso(now).slice(0, 7) ? w.claude_calls : 0;
    const pct = Math.round(100 * used / plan.claudeCalls);
    checks.push({ id: 'usage', name: 'AI allowance', status: pct >= 90 ? 'fail' : pct >= 75 ? 'warn' : 'ok', detail: `${used} of ${plan.claudeCalls} actions used this month (${pct}%).`, go: pct >= 75 ? 'workspace' : undefined });
    if (w.plan === 'trial' && w.trial_ends && w.trial_ends <= soon) checks.push({ id: 'trial', name: 'Free trial', status: 'warn', detail: `Ends ${w.trial_ends}. Choose a plan to keep your data flowing.`, go: 'workspace' });
  }

  // 8. Truncation guard (operator only): anything still shortened in the last 24 hours, platform-wide.
  if (w?.kind === 'internal') {
    const by: Record<string, number> = {};
    for (const t of trunc) by[t.where_] = (by[t.where_] || 0) + 1;
    const top = Object.entries(by).sort((a, b) => b[1] - a[1]);
    checks.push(top.length
      ? { id: 'truncation', name: 'Truncation guard', status: 'warn', detail: `${trunc.length} input${trunc.length === 1 ? ' was' : 's were'} shortened in 24 hours (marked, never cut silently). Most at: ${top.slice(0, 4).map(([k, n]) => `${k} ×${n}`).join(', ')}.` }
      : { id: 'truncation', name: 'Truncation guard', status: 'ok', detail: 'Nothing had to be shortened in the last 24 hours.' });
  }

  const status = checks.some(c => c.status === 'fail') ? 'fail' : checks.some(c => c.status === 'warn') ? 'warn' : 'ok';
  const row = { workspace_id: ws, status, checks, fixed, at: iso(Date.now()) };
  // Maintenance records are server-only tables; the workspace filter is explicit.
  await new Db(env, 'service').insert('maintenance_runs', row).catch((e: any) => console.error('maintenance save', e));
  await db.audit(ws, 'maintenance', `${status}: ${checks.filter(c => c.status !== 'ok').length} to look at, ${fixed.length} fixed`).catch(() => {});
  return row;
}

export async function lastMaintenance(env: Env, ws: string) {
  const [r] = await new Db(env, 'service').select('maintenance_runs', `select=at,status,checks,fixed&workspace_id=eq.${ws}&order=at.desc&limit=1`);
  return r || null;
}
