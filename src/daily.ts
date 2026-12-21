import { GS_KEY, allowed as gsAllowed, settingsFrom as gsSettings } from './sources/govspend';
import { checkAmendment } from './agents';
import { Db } from './db';
import { notify, settingsOf } from './notify';
import { scan } from './pipeline';
import { scanSubnet, scoreSubs } from './sub';
import { buildAll } from './firstwin';
import { campaignDaily } from './campaign';
import { reconcileProfile } from './sources/samentity';
import { readAllWatch } from './watch';
import { apexDailyLine } from './apex';
import { secretInfo } from './tenancy';
import { pageText } from './sources/browser';
import { samDescription } from './sources/sam';
import { Env, Opportunity } from './types';

const ymd = (d: Date) => d.toISOString().slice(0, 10);
const ACTIVE = '(new,qualify,write,ready)';
const TRACKED = '(qualify,write,ready)';

/**
 * The morning run: scan the scanned sources, watch tracked pursuits for
 * amendments, flag stale ones, send deadline reminders and one digest.
 */
export async function daily(env: Env, db: Db, ws: string, threshold = 85) {
  const s = await settingsOf(db, ws);
  const started = new Date().toISOString();
  const [p] = await db.select('capture_profiles', `select=data&workspace_id=eq.${ws}`);
  const naics: string[] = Array.isArray(p?.data?.naics) ? p.data.naics : [];
  // Coordinator: every source agent, SBA SUBNet included, runs at the same time.
  let subnet = 'not run';
  const [report] = await Promise.all([
    scan(env, db, ws, ['SAM.gov', 'NJSTART', 'Grants.gov', ...(await govspendInMorning(env, ws, p?.data) ? ['GovSpend' as const] : [])], naics, ''),
    scanSubnet(env, db, ws, 12).then(r => { subnet = `${r.read} read, ${r.fresh} new`; }, (e: any) => { subnet = 'failed: ' + String(e?.message || e).slice(0, 120); }),
  ]);
  try { await scoreSubs(env, db, ws, undefined, true); } catch (e) { console.error('sub score', e); }
  // First Win engine: refresh the playbook on today's bids; build runbooks only for focus bids that lack one.
  let firstWin = '';
  try { const r = await buildAll(env, db, ws, true); firstWin = `First Win: playbook refreshed, ${r.runbooks} new runbook${r.runbooks === 1 ? '' : 's'}`; } catch (e: any) { firstWin = 'First Win: ' + String(e?.message || e).slice(0, 120); }

  // Amendment watch on pursuits we are actively working.
  const tracked = await db.select<Opportunity>('opportunities', `select=*&workspace_id=eq.${ws}&stage=in.${TRACKED}&url=not.is.null&limit=40`);
  const amended: string[] = [];
  for (const o of tracked) {
    try {
      let current = '';
      if (o.source === 'SAM.gov' && /^https:\/\/api\.sam\.gov\//.test(String(o.detail || ''))) current = await samDescription(env, String(o.detail));
      if (!current && o.url && o.source !== 'SAM.gov' && !/publicpurchase\.com|ionwave\.net/.test(o.url)) current = await pageText(env, o.url);
      if (!current) continue;
      const r = await checkAmendment(env, db, ws, o, current);
      if (r) amended.push(`${o.title}: ${r.summary}${r.impact ? ' Action: ' + r.impact : ''}`);
    } catch (e) { console.error('amendment watch', o.id, e); }
  }

  // Stale pursuits: active but untouched for N days.
  const staleBefore = new Date(Date.now() - (s.stale_days || 14) * 864e5).toISOString();
  const stale = await db.select<Opportunity>('opportunities', `select=id,title,stage&workspace_id=eq.${ws}&stage=in.${TRACKED}&updated_at=lt.${staleBefore}`);
  if (stale.length) await db.update('opportunities', `workspace_id=eq.${ws}&id=in.(${stale.map(o => `"${o.id}"`).map(encodeURIComponent).join(',')})`, { stale: true });

  // Past-due pursuits never submitted move to No bid.
  const today = ymd(new Date());
  const lapsed = await db.select<Opportunity>('opportunities', `select=id,title&workspace_id=eq.${ws}&stage=in.${ACTIVE}&due=lt.${today}`);
  if (lapsed.length) {
    await db.update('opportunities', `workspace_id=eq.${ws}&id=in.(${lapsed.map(o => encodeURIComponent(`"${o.id}"`)).join(',')})`, { stage: 'nobid', outcome_reason: 'Deadline passed without submission' });
    await db.audit(ws, 'lapsed', `${lapsed.length} past-due pursuits moved to No bid`);
  }

  // Deadline reminders for pursuits and open tasks.
  const days = (s.reminder_days?.length ? s.reminder_days : [7, 3, 1]).map(n => ymd(new Date(Date.now() + n * 864e5)));
  const dueSoon = await db.select<Opportunity>('opportunities', `select=id,title,due,stage&workspace_id=eq.${ws}&stage=in.${TRACKED}&due=in.(${days.join(',')})`);
  const tasksSoon = await db.select('tasks', `select=title,due,opportunity_id,owner_email&workspace_id=eq.${ws}&done=is.false&due=in.(${[today, ...days].join(',')})`);

  // New matches since yesterday's run.
  const since = new Date(Date.now() - 26 * 3600e3).toISOString();
  const fresh = await db.select<Opportunity>('opportunities', `select=id,title,agency,due,pwin,source,url&workspace_id=eq.${ws}&scored_at=gte.${since}&pwin=gte.${threshold}&requires_subcontracting=is.false&order=pwin.desc&limit=25`);

  const subFresh = await db.select('sub_notices', `select=title,prime,closes,sub_pwin,url&workspace_id=eq.${ws}&scored_at=gte.${since}&sub_pwin=gte.60&order=sub_pwin.desc&limit=10`).catch(() => []);

  const lines: string[] = [];
  if (fresh.length) lines.push(`New matches at or above ${threshold}% as prime:`, ...fresh.map(o => `- ${o.pwin}% ${o.title} (${o.agency || o.source}, due ${o.due || 'n/a'}) ${o.url || ''}`), '');
  if (subFresh.length) lines.push('New subcontracting notices that fit (SBA SUBNet):', ...subFresh.map((n: any) => `- ${n.sub_pwin}% ${n.title}, posted by ${n.prime || 'a prime'}, closes ${n.closes || 'n/a'} ${n.url || ''}`), '');
  if (dueSoon.length) lines.push('Deadlines coming up:', ...dueSoon.map(o => `- ${o.due}: ${o.title}`), '');
  if (tasksSoon.length) lines.push('Tasks due:', ...tasksSoon.map((t: any) => `- ${t.due}: ${t.title}${t.owner_email ? ' (' + t.owner_email + ')' : ''}`), '');
  if (amended.length) lines.push('Amendments detected:', ...amended.map(a => '- ' + a), '');
  if (stale.length) lines.push(`Stale pursuits (no change in ${s.stale_days || 14} days):`, ...stale.map(o => `- ${o.title} (${o.stage})`), '');
  if (lapsed.length) lines.push('Moved to No bid after the deadline passed:', ...lapsed.map(o => '- ' + o.title), '');
  // Keep the profile in step with the SAM.gov registration (status, expiry, NAICS, size).
  let samLine = '';
  try { const r = await reconcileProfile(env, db, ws, true); const warn = r.issues.filter(i => /Registration/.test(i.field)); samLine = `SAM.gov registration ${r.entity.status || 'unknown'} until ${r.entity.expires || '?'}${warn.length ? ' — ' + warn.map(w => w.action).join(' ') : ''}`; } catch (e: any) { samLine = 'SAM.gov registration check: ' + String(e?.message || e).slice(0, 120); }
  // SAM.gov's terms require a new API key every 90 days: warn from day 80.
  let keyLine = '';
  try { const k = (await secretInfo(env, ws)).sam_api_key; keyLine = !k ? 'SAM.gov API key: rotation date not recorded. Make a new key on sam.gov and record it in Workspace & team.' : k.ageDays >= 80 ? `SAM.gov API key is ${k.ageDays} days old: SAM.gov requires a new one every 90 days. Replace it in Workspace & team.` : ''; } catch { /* keep going */ }
  let watchLine = '';
  try { const w = await readAllWatch(env, db, ws); if (w.pages) watchLine = `Watched pages: ${w.pages} read, ${w.found} items${w.failed ? `, ${w.failed} failed` : ''}`; } catch (e: any) { watchLine = 'Watched pages: ' + String(e?.message || e).slice(0, 100); }
  let apexLine = '';
  try { apexLine = await apexDailyLine(db, ws); } catch { /* keep going */ }
  let camp = '';
  try { camp = await campaignDaily(env, db, ws); } catch (e: any) { camp = 'Campaign: ' + String(e?.message || e).slice(0, 120); }
  if (firstWin) lines.push(firstWin, '');
  if (camp) lines.push(camp, '');
  if (samLine) lines.push(samLine, '');
  if (keyLine) lines.push(keyLine, '');
  if (watchLine) lines.push(watchLine, '');
  if (apexLine) lines.push(apexLine, '');
  lines.push('Scans: ' + Object.entries(report).map(([k, v]) => `${k} ${v}`).join('; ') + `; SBA SUBNet ${subnet}`);

  const worthSending = fresh.length || subFresh.length || dueSoon.length || tasksSoon.length || amended.length || stale.length || lapsed.length;
  if (s.digest_enabled !== false && worthSending) {
    await notify(env, s, 'daily_digest', `CloudGovSI: ${fresh.length} new match${fresh.length === 1 ? '' : 'es'}, ${dueSoon.length} deadline${dueSoon.length === 1 ? '' : 's'} soon`, lines, { fresh, dueSoon, amended, stale: stale.map(o => o.id) });
  }
  await db.audit(ws, 'daily', `started ${started}: ${fresh.length} new, ${amended.length} amended, ${stale.length} stale, ${lapsed.length} lapsed`);
}

/** GovSpend joins the morning scan only when approved, keyed, and left on by the workspace. */
async function govspendInMorning(env: Env, ws: string, profile: any) {
  if (!gsAllowed(env, (env as any).__kind || '') || !gsSettings(profile).daily) return false;
  return !!(await secretInfo(env, ws))[GS_KEY];
}
