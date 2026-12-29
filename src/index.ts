import { GS_KEY, allowed as gsAllowed, gateOf as gsGate, saveSettings as gsSave, settingsFrom as gsSettings, testKey as gsTest } from './sources/govspend';
import { openPortal, startCheckout, stripeWebhook } from './billing';
import { requireUser } from './auth';
import { Db, enc } from './db';
import { addOne, draft, extractRequirements, ingestEmail, scan, scoreAndSave } from './pipeline';
import { briefing, capturePlan, goNoGo, marketIntel, outreachDraft, recompeteList, riskReview, trackRecompete } from './agents';
import { daily } from './daily';
import { requestSignin } from './signin';
import { reconcileProfile } from './sources/samentity';
import { collectGarbage } from './gc';
import { redTeam } from './redteam';
import { capabilityScout, lastMaintenance, runMaintenance } from './maintenance';
import { flushTruncations } from './guard';
import { addMember, ownerEmail, planOf, priceList, quote, requestPlan, createWorkspace, dueForDaily, markDaily, flushUsage, isOperator, listMembers, myWorkspaces, pickWorkspace, planInfo, removeMember, setSecret, getSecret, secretInfo, setTenant, TenantEnv, tenantEnv, tenants, workspaceForInbound } from './tenancy';
import { bundle, packageDocs, setDates, vaultState } from './vault';
import { addWatch, ingestNewsEmail, listWatch, readWatch, removeWatch } from './watch';
import { contacts, laborRates } from './intel';
import { addToBench, assign, benchState, findSubs, recheckBench, removePartner, setLosType, unassign, updatePartner } from './subfind';
import { buildWinPlan } from './winplan';
import { capabilityStatement, refreshEvents } from './readiness';
import { reviewAgreement } from './agreements';
import { apexState, metricsRecord, awardReport, counselorBrief, deleteEngagement, logEngagement, markReported, saveRelationship, updateEngagement } from './apex';
import { answerAndRedraft, approve, rebuild, campaignState, evaluate, planDay, recordSubmitted, reject, saveSettings, workQueue } from './campaign';
import { buildAll, buildAllRunbooks, buildPlaybook, buildRunbook, firstWinState, runbookToTasks, setStep } from './firstwin';
import { buildPrimes, readyToSub, saveSubReady, scanSubnet, scoreSubs, setTeaming, teamingDraft } from './sub';
import { deleteDoc, downloadDoc, uploadDoc } from './docs';
import { docx, xlsx } from './export';
import { createKey, workspaceForKey } from './keys';
import { mcp } from './mcp';
import { notify, settingsOf } from './notify';
import { checkSender, emailSnapshot } from './sources/email';
import { Env, HttpError, Opportunity, publicUrl, SCANNED, Source, SOURCES, sourceForUrl } from './types';

const STAGES = ['new', 'qualify', 'write', 'ready', 'submitted', 'nobid', 'won', 'lost'];
const file = (bytes: Uint8Array | string, name: string, type: string) => new Response(bytes, { headers: { 'content-type': type, 'content-disposition': `attachment; filename="${name.replace(/[^\w .-]/g, '_')}"`, 'cache-control': 'no-store' } });
const safeName = (s: string) => String(s || 'response').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'response';
const OPP_COLS = 'id,source,title,number,agency,due,url,summary,naics,set_aside,type,stage,pwin,requires_subcontracting,set_aside_ok,reasons,gaps,scored_at,found_at,confirmation,submitted_at,value_estimate,owner_email,go_decision,go_score,go_detail,brief,capture_plan,market,contacts,outcome_reason,award_amount,awardee,amended_at,updated_at,stale,sub,debrief,price,team';
const cleanJson = (v: any, keys: string[], max: number) => {
  const o: any = {}; for (const k of keys) if (v[k] !== undefined) o[k] = v[k];
  const s = JSON.stringify(o); if (s.length > max) throw new HttpError(413, 'That is too much to save at once.');
  return JSON.parse(s);
};
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

async function api(req: Request, env: Env, url: URL): Promise<Response> {
  if (url.pathname === '/api/signin' && req.method === 'POST') {
    const b: any = await req.json().catch(() => ({}));
    try { return json(await requestSignin(env, b.email, req.headers.get('cf-connecting-ip') || '', url.origin)); }
    catch (e: any) { if (e instanceof HttpError && e.message === 'fallback') return json({ sent: false, fallback: true }); throw e; }
  }
  if (url.pathname === '/api/config') return json({ supabaseUrl: env.SUPABASE_URL, supabaseKey: env.SUPABASE_PUBLISHABLE_KEY, inbound: env.INBOUND_ADDRESS || '' });

  // Read-only REST for API keys (integrations, Zapier, n8n): /api/v1/opportunities
  if (url.pathname.startsWith('/api/v1/')) {
    const k = await workspaceForKey(env, req);
    if (!k) throw new HttpError(401, 'Send a CloudGovSI API key as a Bearer token.');
    if (req.method !== 'GET' || url.pathname !== '/api/v1/opportunities') throw new HttpError(404, 'No such endpoint.');
    const min = Number(url.searchParams.get('min_pwin') ?? 0) || 0;
    return json(await k.db.select('opportunities', `select=${OPP_COLS}&workspace_id=eq.${k.ws}&pwin=gte.${min}&order=pwin.desc.nullslast&limit=500`));
  }

  // Stripe posts billing events here; each is re-read from Stripe before it is applied.
  if (url.pathname === '/api/stripe/webhook' && req.method === 'POST') return stripeWebhook(req, env);

  // Public price list for the pricing page (no sign-in).
  if (url.pathname === '/api/pricing' && req.method === 'GET') return json({ plans: priceList(), apexDiscount: 25, trialDays: 14 });
  const me = await requireUser(req, env);
  const parts = url.pathname.split('/').filter(Boolean).slice(1); // after "api"
  // Before a workspace exists: who am I, which workspaces can I open, start a new one.
  if (parts[0] === 'me' && req.method === 'GET') return json({ email: me.email, workspaces: await myWorkspaces(env, me.userId), operator: isOperator(env, me.email) });
  if (parts[0] === 'workspaces' && req.method === 'POST') return json(await createWorkspace(env, me.userId, me.email, await req.json().catch(() => ({}))));
  if (parts[0] === 'admin') {
    if (!isOperator(env, me.email)) throw new HttpError(403, 'Operator only.');
    if (req.method === 'GET' && parts[1] === 'gc') return json(await collectGarbage(env, true));
    if (req.method === 'POST' && parts[1] === 'gc') return json(await collectGarbage(env, false));
    if (req.method === 'GET') return json(await tenants(env));
    if (req.method === 'PATCH' && parts[1]) return json(await setTenant(env, decodeURIComponent(parts[1]), me.email, await req.json().catch(() => ({}))));
    throw new HttpError(404, 'No such endpoint.');
  }
  const pick = await pickWorkspace(env, me.userId, req.headers.get('x-workspace'));
  const ws = pick.id;
  // Everything below runs with this workspace's own environment: its SAM.gov key, its plan, its usage meter.
  env = await tenantEnv(env, ws);
  (req as any).__tenant = env;
  const db = new Db(env, me);
  if (req.method === 'POST' && parts[0] === 'docs') return json(await uploadDoc(env, db, ws, me.email, await req.formData()));
  const body: any = req.method === 'GET' || req.method === 'DELETE' ? {} : await req.json().catch(() => ({}));
  const id = parts[1] ? decodeURIComponent(parts[1]) : '';
  const f = `workspace_id=eq.${ws}`;

  // Read-only seats (viewers, including free adviser seats) can read and comment, but never change data or
  // start AI work that spends the company's allowance.
  const route = `${req.method} ${parts[0]}`;
  if (pick.role === 'viewer' && (req.method !== 'GET' || AI_GETS.has(parts[0])) && !VIEWER_WRITES.has(route)) throw new HttpError(403, 'Your seat is read-only. Ask an owner or editor to do this.');
  switch (route) {
    case 'GET state': {
      const [w, profile, opportunities, requirements, drafts, ledger, runs, tasks, notes, amendments, documents, settings, keys, members, subNotices, primes] = await Promise.all([
        db.select('workspaces', `select=id,name&id=eq.${ws}`),
        db.select('capture_profiles', `select=data&${f}`),
        // Every open or still-pursued bid, plus the most recent closed no-bids and losses. A single capped query used to drop unscored bids once there were more than 1,000.
        Promise.all([
          db.select('opportunities', `select=${OPP_COLS}&${f}&or=(stage.not.in.(nobid,lost),due.gte.${new Date().toISOString().slice(0, 10)},due.is.null)&order=pwin.desc.nullslast&limit=5000`),
          db.select('opportunities', `select=${OPP_COLS}&${f}&stage=in.(nobid,lost)&due=lt.${new Date().toISOString().slice(0, 10)}&order=due.desc&limit=300`),
        ]).then(([a, b]) => a.concat(b)),
        // Requirements and drafts are heavy and used one bid at a time: the app loads them on demand (GET bidwork/<id>).
        db.select('requirements', `select=opportunity_id,extracted_at&${f}`),
        db.select('drafts', `select=opportunity_id,drafted_at,packaged_at&${f}`),
        db.select('audit_ledger', `select=id,at,action,detail,hash&${f}&order=id.desc&limit=200`),
        db.select('scan_runs', `select=source,started_at,finished_at,found,new_count,status,note&${f}&order=id.desc&limit=30`),
        db.select('tasks', `select=id,opportunity_id,title,due,owner_email,done,kind&${f}&order=due.asc.nullslast&limit=1000`),
        db.select('notes', `select=id,opportunity_id,author_email,body,created_at&${f}&order=id.desc&limit=500`),
        db.select('amendments', `select=id,opportunity_id,detected_at,summary,impact&${f}&order=id.desc&limit=200`),
        db.select('documents', `select=id,kind,name,size_bytes,created_at,uploaded_by&${f}&kind=neq.compliance&order=created_at.desc`),
        db.select('workspace_settings', `select=alert_email,digest_enabled,reminder_days,stale_days,slack_webhook,teams_webhook,webhook_url&${f}`),
        db.select('api_keys', `select=id,name,prefix,created_at,last_used_at,revoked_at&${f}&order=created_at.desc`).catch(() => []),
        db.select('workspace_members', `select=user_id,role&${f}`),
        db.select('sub_notices', `select=*&${f}&order=sub_pwin.desc.nullslast&limit=300`).catch(() => []),
        db.select('teaming_primes', `select=*&${f}&order=fit.desc.nullslast,total.desc&limit=100`).catch(() => []),
      ]);
      const role = members.find((m: any) => m.user_id === me.userId)?.role || 'viewer';
      return json({ workspace: w[0], profile: profile[0]?.data || null, opportunities, requirements, drafts, ledger, runs, tasks, notes, amendments, documents, settings: settings[0] || {}, keys, role, email: me.email, subNotices, primes });
    }
    case 'PUT profile': {
      const data = body && typeof body === 'object' ? body : {};
      // Merge onto what is stored, so settings other screens keep in the profile (GovSpend, Ready to sub) survive any client.
      const [cur] = await db.select('capture_profiles', `select=data&${f}`);
      const { updatedAt: _a, ...before } = cur?.data || {};
      const { updatedAt: _b, ...incoming } = data as any;
      const merged = { ...before, ...incoming };
      // Saving without a change keeps the last-changed date, so the capability statement scout isn't fooled.
      if (cur && JSON.stringify(merged) === JSON.stringify(before)) return json({ ok: true, unchanged: true });
      await db.upsert('capture_profiles', { workspace_id: ws, data: { ...merged, updatedAt: new Date().toISOString() }, updated_at: new Date().toISOString() }, 'workspace_id');
      await db.audit(ws, 'profile', 'updated by ' + me.email);
      return json({ ok: true });
    }
    case 'POST scan': {
      const sources = (Array.isArray(body.sources) ? body.sources : SCANNED).filter((s: string) => SOURCES.includes(s as Source));
      const naics = (Array.isArray(body.naics) ? body.naics : []).map(String).filter((n: string) => /^\d{6}$/.test(n));
      return json({ report: await scan(env, db, ws, sources, naics, String(body.keywords || '').slice(0, 100)) });
    }
    case 'POST add': {
      if (body.url) publicUrl(String(body.url));
      const source = SOURCES.includes(body.source) ? body.source : 'SAM.gov';
      return json({ ids: await addOne(env, db, ws, source, String(body.url || ''), String(body.text || '').slice(0, 200000)) });
    }
    case 'POST check': {
      // One step from a link: read it, score pWin as prime, extract every requirement.
      const link = String(body.url || '').trim();
      const text = String(body.text || '').slice(0, 200000);
      if (!/^https:\/\/[^\s]+$/.test(link) && !text) throw new HttpError(400, 'Paste an https link to the solicitation.');
      if (link) publicUrl(link);
      const source: Source = SOURCES.includes(body.source) ? body.source : link ? sourceForUrl(link) : 'Other';
      let ids: string[];
      try { ids = await addOne(env, db, ws, source, link, text); }
      catch (e: any) {
        if (!text && /publicpurchase\.com|ionwave\.net/.test(link)) throw new HttpError(422, 'That page is behind the portal sign-in. Open it yourself, copy the solicitation text, and paste it in the box.');
        throw e;
      }
      const id = ids[0];
      let reqError = '';
      try { await extractRequirements(env, db, ws, id); } catch (e: any) { reqError = String(e?.message || e).slice(0, 200); }
      const [o] = await db.select('opportunities', `select=${OPP_COLS}&${f}&id=eq.${enc(id)}`);
      const [rq] = await db.select('requirements', `select=overview,tabs&${f}&opportunity_id=eq.${enc(id)}`);
      await db.audit(ws, 'check', `${id} from ${link || 'pasted text'} (${me.email})`);
      return json({ opportunity: o, requirements: rq || null, others: ids.slice(1), reqError });
    }
    case 'POST score': {
      const want: string[] = Array.isArray(body.ids) ? body.ids.map(String) : [];
      const q = want.length ? `&id=in.(${want.map(x => enc(`"${x}"`)).join(',')})` : `&stage=not.in.(submitted,won,lost)`;
      const opps = await db.select<Opportunity>('opportunities', `select=*&${f}${q}&limit=500`);
      await scoreAndSave(env, db, ws, opps);
      return json({ scored: opps.length });
    }
    case 'PATCH opps': {
      const patch: any = { stale: false };
      if (body.stage !== undefined) {
        if (!STAGES.includes(body.stage)) throw new HttpError(400, 'Unknown status.');
        // Human approval gate: "submitted" is recorded only after the person attests they pressed submit on the portal.
        if (body.stage === 'submitted' && body.attest !== true) throw new HttpError(400, 'Confirm you submitted it on the portal yourself.');
        patch.stage = body.stage;
        if (body.stage === 'submitted') { patch.submitted_at = new Date().toISOString(); patch.confirmation = String(body.confirmation || '').slice(0, 120); }
      }
      if (typeof body.owner_email === 'string') patch.owner_email = body.owner_email.slice(0, 200) || null;
      if (typeof body.value_estimate === 'string') patch.value_estimate = body.value_estimate.slice(0, 100) || null;
      if (typeof body.outcome_reason === 'string') patch.outcome_reason = body.outcome_reason.slice(0, 1000) || null;
      if (typeof body.awardee === 'string') patch.awardee = body.awardee.slice(0, 200) || null;
      if (body.award_amount !== undefined) patch.award_amount = Number(body.award_amount) || null;
      // Debriefing dates and lessons, and the price volume: plain JSON the app builds, size-capped and stripped to known keys.
      if (body.debrief && typeof body.debrief === 'object') patch.debrief = cleanJson(body.debrief, ['kind', 'dod', 'setAside', 'orderOver75', 'notice', 'noticeDate', 'requested', 'offered', 'held', 'answered', 'lessons'], 20000);
      if (body.price && typeof body.price === 'object') patch.price = cleanJson(body.price, ['years', 'esc', 'fringe', 'overhead', 'ga', 'fee', 'odc', 'ptw', 'lines', 'total', 'wrap', 'at'], 60000);
      if (body.due !== undefined) patch.due = /^\d{4}-\d{2}-\d{2}$/.test(body.due) ? body.due : null;
      await db.update('opportunities', `${f}&id=eq.${enc(id)}`, patch);
      const what = patch.stage ? `${id} → ${patch.stage}${patch.confirmation ? ' conf ' + patch.confirmation : ''}` : `${id} updated (${Object.keys(patch).filter(k => k !== 'stale').join(', ')})`;
      await db.audit(ws, patch.stage === 'submitted' ? 'submitted' : patch.stage ? 'stage' : 'update', `${what} (${me.email})`);
      if (patch.stage && ['won', 'lost', 'submitted'].includes(patch.stage)) {
        const [o] = await db.select('opportunities', `select=title&${f}&id=eq.${enc(id)}`);
        notify(env, await settingsOf(db, ws), 'pursuit_' + patch.stage, `CloudGovSI: ${o?.title || id} marked ${patch.stage}`, [`By ${me.email}`, patch.outcome_reason ? 'Reason: ' + patch.outcome_reason : ''].filter(Boolean)).catch(() => {});
      }
      return json({ ok: true });
    }
    case 'POST gonogo': return json(await goNoGo(env, db, ws, id));
    case 'POST plan': return json(await capturePlan(env, db, ws, id, me.email));
    case 'POST brief': { await briefing(env, db, ws, id); return json({ ok: true }); }
    case 'POST review': return json(await riskReview(env, db, ws, id));
    case 'POST redteam': return json(await redTeam(env, db, ws, id));
    case 'POST agreement': return json(await reviewAgreement(env, db, ws, body));
    case 'POST winplan': return json(await buildWinPlan(env, db, ws, id));
    case 'POST market': return json(await marketIntel(env, db, ws, id));
    case 'POST outreach': return json(await outreachDraft(env, db, ws, id, String(body.purpose || '').slice(0, 300)));
    case 'POST subscore': return json(await scoreSubs(env, db, ws, Array.isArray(body.ids) ? body.ids.map(String).slice(0, 100) : undefined));
    case 'POST subnet': return json(await scanSubnet(env, db, ws, Math.min(12, Math.max(1, Number(body.pages) || 12))));
    case 'POST primes': return json(await buildPrimes(env, db, ws));
    case 'GET bidwork': {
      const [[rq], [dr]] = await Promise.all([
        db.select('requirements', `select=opportunity_id,overview,tabs,extracted_at&${f}&opportunity_id=eq.${enc(id)}`),
        db.select('drafts', `select=opportunity_id,fields,answers,drafted_at,packaged_at,review,win_plan,red_team&${f}&opportunity_id=eq.${enc(id)}`),
      ]);
      return json({ requirements: rq || null, draft: dr || null });
    }
    case 'GET maintenance': return json({ last: await lastMaintenance(env, ws), capability: await capabilityScout(db, ws) });
    case 'POST maintenance': return json(await runMaintenance(env, db, ws, { fix: true }));
    case 'GET subready': return json(await readyToSub(db, ws));
    case 'PUT subready': return json(await saveSubReady(db, ws, me.email, body || {}));
    case 'POST teaming': return json(await teamingDraft(env, db, ws, String(body.kind || ''), String(body.id || '')));
    case 'PATCH teaming': return json(await setTeaming(db, ws, String(body.kind || ''), id, body));
    case 'POST subfind': return json(await findSubs(env, db, ws, id, body || {}));
    case 'GET bench': return json(await benchState(db, ws));
    case 'POST bench': return json(await addToBench(db, ws, body || {}));
    case 'PATCH bench': return json(await updatePartner(db, ws, id, body || {}));
    case 'DELETE bench': return json(await removePartner(db, ws, id));
    case 'POST benchcheck': return json(await recheckBench(env, db, ws, Array.isArray(body?.ids) ? body.ids.map(String).slice(0, 50) : undefined));
    case 'POST assign': return json(await assign(db, ws, body || {}));
    case 'DELETE assign': return json(await unassign(db, ws, id, String(url.searchParams.get('opp') || '')));
    case 'PATCH team': return json(await setLosType(db, ws, id, String(body?.losType || '')));
    case 'GET firstwin': return json(await firstWinState(db, ws, Math.min(3, Math.max(0.25, Number(url.searchParams.get('capacity')) || 1))));
    case 'POST firstwin': {
      const a = String(body.action || 'all');
      if (a === 'playbook') return json(await buildPlaybook(env, db, ws));
      if (a === 'runbook') return json(await buildRunbook(env, db, ws, String(body.id || '')));
      if (a === 'runbooks') return json(await buildAllRunbooks(env, db, ws, body.onlyMissing !== false));
      return json(await buildAll(env, db, ws, !!body.onlyMissing));
    }
    case 'PATCH firstwin': return json(await setStep(db, ws, id, String(body.step || ''), !!body.done));
    case 'POST firstwintasks': return json(await runbookToTasks(db, ws, String(body.id || ''), me.email));
    case 'GET vault': return json(await vaultState(db, ws));
    case 'PATCH vault': return json(await setDates(db, ws, id, body));
    case 'GET bundle': return bundle(env, db, ws, id);
    case 'GET packagedocs': { const [o] = await db.select<Opportunity>('opportunities', `select=*&${f}&id=eq.${enc(id)}`); if (!o) throw new HttpError(404, 'Bid not found.'); return json(await packageDocs(db, ws, o)); }
    case 'GET rates': return json(await laborRates(String(url.searchParams.get('q') || ''), { small: url.searchParams.get('small') === '1', minYears: Number(url.searchParams.get('years')) || 0 }));
    case 'GET contacts': return json(await contacts(db, ws));
    case 'GET apex': return json(await apexState(db, ws));
    case 'PUT apex': return json(await saveRelationship(db, ws, me.email, body));
    case 'POST apex': return json(await logEngagement(db, ws, me.email, body));
    case 'PATCH apex': return json(await updateEngagement(db, ws, id, body));
    case 'DELETE apex': return json(await deleteEngagement(db, ws, id));
    case 'GET apexbrief': return counselorBrief(db, ws);
    case 'GET apexreport': return awardReport(db, ws);
    case 'GET apexmetrics': return metricsRecord(db, ws);
    case 'GET capability': return capabilityStatement(env, db, ws, String(url.searchParams.get('agency') || '').slice(0, 120));
    case 'POST apexevents': { const [r] = await db.select('apex_relationship', `select=data&${f}`); return json(await refreshEvents(db, ws, r?.data || {}, true)); }
    case 'POST apexreported': return json(await markReported(db, ws, me.email));
    case 'GET watch': return json(await listWatch(db, ws));
    case 'POST watch': return json(await addWatch(db, ws, me.email, body));
    case 'DELETE watch': return json(await removeWatch(db, ws, id));
    case 'POST watchread': { const [p] = await db.select('watch_pages', `select=*&${f}&id=eq.${Number(id)}`); if (!p) throw new HttpError(404, 'Not found.'); return json(await readWatch(env, db, ws, p)); }
    case 'GET plan': return json({ ...(await planInfo(env, ws)), role: pick.role, prices: priceList() });
    case 'POST subscription': {
      if (pick.role !== 'owner') throw new HttpError(403, 'Only an owner can choose the plan.');
      return json(await requestPlan(env, ws, me.email, body));
    }
    case 'POST checkout': {
      if (pick.role !== 'owner') throw new HttpError(403, 'Only an owner can choose the plan.');
      return json(await startCheckout(env, ws, me.email, body, url.origin));
    }
    case 'POST billingportal': {
      if (pick.role !== 'owner') throw new HttpError(403, 'Only an owner can manage billing.');
      return json(await openPortal(env, ws, me.email, url.origin));
    }
    case 'GET quote': return json(quote(String(url.searchParams.get('plan') || ''), url.searchParams.get('billing') === 'monthly' ? 'monthly' : 'annual', url.searchParams.get('apex') === '1'));
    case 'PUT secret': {
      if (pick.role !== 'owner') throw new HttpError(403, 'Only an owner can change keys.');
      const name = String(body.name || ''); const value = String(body.value || '').trim();
      if (name === GS_KEY) {
        if (!gsAllowed(env, (env as TenantEnv).__kind)) throw new HttpError(400, 'GovSpend is parked until it is approved.');
        if (value.length < 16) throw new HttpError(400, 'That does not look like a GovSpend API key.');
        await setSecret(env, ws, name, value, me.email); return json({ ok: true });
      }
      if (name !== 'sam_api_key') throw new HttpError(400, 'Unknown key.');
      if (value.length < 20) throw new HttpError(400, 'That does not look like a SAM.gov API key.');
      if ((env as TenantEnv).__kind === 'internal') throw new HttpError(400, "The operator's own key is set in the Worker settings.");
      await setSecret(env, ws, name, value, me.email); return json({ ok: true });
    }
    case 'POST keyrotated': {
      // The operator's own SAM.gov key lives in Worker secrets; record when it was last replaced.
      if (pick.role !== 'owner' || (env as TenantEnv).__kind !== 'internal') throw new HttpError(403, 'Operator owner only.');
      await new Db(env, 'service').upsert('workspace_secrets', { workspace_id: ws, name: 'sam_api_key', value_enc: 'held-in-worker-secrets', last4: String(body.last4 || '').slice(-4) || null, set_at: new Date().toISOString(), set_by: me.email }, 'workspace_id,name');
      await db.audit(ws, 'secret', `operator SAM.gov key rotation recorded by ${me.email}`);
      return json({ ok: true });
    }
    case 'GET govspend': {
      const info = (await secretInfo(env, ws))[GS_KEY];
      const prof = (await db.select('capture_profiles', `select=data&${f}`))[0]?.data || {};
      return json({ gate: gsGate(env), allowed: gsAllowed(env, (env as TenantEnv).__kind), key: info ? { last4: info.last4, setAt: info.setAt } : null, settings: gsSettings(prof), owner: pick.role === 'owner' });
    }
    case 'PUT govspend': {
      if (pick.role !== 'owner') throw new HttpError(403, 'Only an owner can change the GovSpend search.');
      if (!gsAllowed(env, (env as TenantEnv).__kind)) throw new HttpError(400, 'GovSpend is parked until it is approved.');
      return json(await gsSave(db, ws, body, me.email));
    }
    case 'POST govspendtest': {
      if (!gsAllowed(env, (env as TenantEnv).__kind)) throw new HttpError(400, 'GovSpend is parked until it is approved.');
      const key = await getSecret(env, ws, GS_KEY); if (!key) throw new HttpError(400, 'Save your GovSpend API key first.');
      const r = await gsTest(key); await db.audit(ws, 'govspend', `${me.email} tested the GovSpend key: OK, ${r.fields} bid fields, no records used`); return json(r);
    }
    case 'DELETE govspendkey': {
      if (pick.role !== 'owner') throw new HttpError(403, 'Only an owner can remove keys.');
      await new Db(env, 'service').call(`/workspace_secrets?workspace_id=eq.${ws}&name=eq.${GS_KEY}`, { method: 'DELETE' });
      await db.audit(ws, 'secret', `GovSpend API key removed by ${me.email}`); return json({ ok: true });
    }
    case 'GET members': return json(await listMembers(env, ws));
    case 'POST members': { if (pick.role !== 'owner') throw new HttpError(403, 'Only an owner can add people.'); return json(await addMember(env, ws, me.email, body)); }
    case 'DELETE members': { if (pick.role !== 'owner') throw new HttpError(403, 'Only an owner can remove people.'); return json(await removeMember(env, ws, me.email, id)); }
    case 'POST reconcile': return json(await reconcileProfile(env, db, ws, body.apply !== false));
    case 'GET campaign': return json(await campaignState(db, ws));
    case 'PUT campaign': return json(await saveSettings(db, ws, body, me.email, planOf((env as TenantEnv).__plan).campaignMax));
    case 'POST campaign': {
      const a = String(body.action || '');
      if (a === 'run') { const plan = await planDay(db, ws, true, planOf((env as TenantEnv).__plan).campaignMax); const work = await workQueue(env, db, ws, Math.min(6, Math.max(1, Number(body.max) || 3))); return json({ plan, work }); }
      if (a === 'work') return json(await workQueue(env, db, ws, Math.min(6, Math.max(1, Number(body.max) || 3))));
      const oid = String(body.id || '');
      if (a === 'evaluate') return json(await evaluate(db, ws, oid));
      if (a === 'approve') return json(await approve(db, ws, oid, me.email, body));
      if (a === 'reject') return json(await reject(db, ws, oid, me.email, String(body.reason || '')));
      if (a === 'submitted') return json(await recordSubmitted(db, ws, oid, me.email, String(body.confirmation || ''), body.selfSubmitted === true));
      if (a === 'rebuild') return json(await rebuild(db, ws, oid, me.email));
      if (a === 'answers') return json(await answerAndRedraft(env, db, ws, oid, body.answers || {}));
      throw new HttpError(400, 'Unknown campaign action.');
    }
    case 'GET recompetes': return json(await recompeteList(db, ws));
    case 'POST recompetes': return json({ id: await trackRecompete(env, db, ws, body || {}) });
    case 'POST tasks': {
      const title = String(body.title || '').trim().slice(0, 300);
      if (!title) throw new HttpError(400, 'Give the task a title.');
      const [t] = await db.insert('tasks', { workspace_id: ws, opportunity_id: body.opportunity_id || null, title, due: /^\d{4}-\d{2}-\d{2}$/.test(body.due || '') ? body.due : null, owner_email: String(body.owner_email || me.email).slice(0, 200), kind: 'task' });
      return json(t);
    }
    case 'PATCH tasks': {
      const p: any = {};
      if (typeof body.done === 'boolean') p.done = body.done;
      if (typeof body.title === 'string') p.title = body.title.slice(0, 300);
      if (body.due !== undefined) p.due = /^\d{4}-\d{2}-\d{2}$/.test(body.due || '') ? body.due : null;
      if (typeof body.owner_email === 'string') p.owner_email = body.owner_email.slice(0, 200);
      await db.update('tasks', `${f}&id=eq.${Number(id)}`, p);
      return json({ ok: true });
    }
    case 'DELETE tasks': { await db.call(`/tasks?${f}&id=eq.${Number(id)}`, { method: 'DELETE' }); return json({ ok: true }); }
    case 'DELETE notes': { await db.call(`/notes?${f}&id=eq.${Number(id)}`, { method: 'DELETE' }); await db.audit(ws, 'note', `deleted by ${me.email}`); return json({ ok: true }); }
    case 'POST notes': {
      const text = String(body.body || '').trim().slice(0, 4000);
      if (!text) throw new HttpError(400, 'Write a note first.');
      await db.insert('notes', { workspace_id: ws, opportunity_id: id, author_email: me.email, body: text });
      await db.update('opportunities', `${f}&id=eq.${enc(id)}`, { stale: false });
      return json({ ok: true });
    }
    case 'GET docs': return downloadDoc(env, db, ws, id);
    case 'DELETE docs': { await deleteDoc(env, db, ws, id); return json({ ok: true }); }
    case 'GET export': {
      const [o] = await db.select<Opportunity>('opportunities', `select=*&${f}&id=eq.${enc(id)}`);
      if (!o) throw new HttpError(404, 'Opportunity not found.');
      const [rq] = await db.select('requirements', `select=overview,tabs&${f}&opportunity_id=eq.${enc(id)}`);
      const [d] = await db.select('drafts', `select=fields&${f}&opportunity_id=eq.${enc(id)}`);
      const kind = url.searchParams.get('format');
      if (kind === 'xlsx') {
        const rows: (string | number)[][] = [['Area', 'Requirement', 'Mandatory', 'Reference', 'Status', 'Response section']];
        const secFor = (t: string) => (d?.fields || []).find((x: any) => t && x.value && x.label && t.toLowerCase().includes(String(x.label).toLowerCase().slice(0, 20)))?.label || '';
        for (const [k, v] of Object.entries<any[]>(rq?.tabs || {})) for (const x of v) rows.push([k, x.text, x.mandatory ? 'Yes' : 'No', x.ref, ({ met: 'Met', gap: 'Gap', open: 'Confirm' } as any)[x.status] || x.status, secFor(x.text)]);
        await db.audit(ws, 'export', `${id} compliance matrix .xlsx`);
        return file(xlsx('Compliance matrix', rows), safeName(o.number || o.title) + '-compliance-matrix.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      }
      if (kind === 'brief') {
        await db.audit(ws, 'export', `${id} briefing .docx`);
        return file(docx(`Briefing: ${o.title}`, String(o.brief || 'No briefing yet.').split(/\n{2,}/).map(t => t.startsWith('#') ? { h: 2 as const, text: t.replace(/^#+\s*/, '') } : { text: t.replace(/\*\*/g, '') })), safeName(o.number || o.title) + '-briefing.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
      }
      const fields: any[] = d?.fields || [];
      if (!fields.length) throw new HttpError(409, 'Have Claude fill the application first.');
      const blocks: { h?: 1 | 2 | 3; text: string }[] = [{ text: `${o.number || ''} · ${o.agency || ''} · Due ${o.due || ''}` }, { text: `Submitted by ${(await db.select('capture_profiles', `select=data&${f}`))[0]?.data?.legalName || 'CloudOneSoftware LLC'} as prime contractor.` }];
      for (const s of [...new Set(fields.map(x => x.section))]) { blocks.push({ h: 2, text: s }); for (const x of fields.filter(y => y.section === s)) { blocks.push({ h: 3, text: x.label }, { text: x.value }); } }
      await db.audit(ws, 'export', `${id} response .docx`);
      return file(docx(o.title, blocks), safeName(o.number || o.title) + '-response.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    }
    case 'GET ledger.csv': {
      const rows = await db.select('audit_ledger', `select=id,at,actor,action,detail,prev_hash,hash&${f}&order=id.asc&limit=10000`);
      const q = (v: unknown) => '"' + String(v ?? '').replace(/"/g, '""') + '"';
      const csv = ['id,at,actor,action,detail,prev_hash,hash', ...rows.map((r: any) => [r.id, r.at, r.actor, r.action, r.detail, r.prev_hash, r.hash].map(q).join(','))].join('\r\n');
      return file(csv, 'cloudgovsi-audit-ledger.csv', 'text/csv; charset=utf-8');
    }
    case 'PUT settings': {
      const hook = (u: any) => (typeof u === 'string' && /^https:\/\//.test(u) ? u.slice(0, 500) : null);
      const p = {
        workspace_id: ws,
        alert_email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.alert_email || '') ? body.alert_email : null,
        digest_enabled: body.digest_enabled !== false,
        reminder_days: (Array.isArray(body.reminder_days) ? body.reminder_days : [7, 3, 1]).map(Number).filter((n: number) => n > 0 && n < 61).slice(0, 5),
        stale_days: Math.min(90, Math.max(3, Number(body.stale_days) || 14)),
        slack_webhook: hook(body.slack_webhook), teams_webhook: hook(body.teams_webhook), webhook_url: hook(body.webhook_url),
        updated_at: new Date().toISOString(),
      };
      await db.upsert('workspace_settings', p, 'workspace_id');
      await db.audit(ws, 'settings', `alerts and integrations updated by ${me.email}`);
      return json({ ok: true });
    }
    case 'POST testalert': {
      await notify(env, await settingsOf(db, ws), 'test', 'CloudGovSI test alert', ['If you can read this, alerts reach this channel.', `Sent by ${me.email}`]);
      return json({ ok: true });
    }
    case 'POST keys': return json({ key: await createKey(db, ws, String(body.name || 'API key'), me.email) });
    case 'DELETE keys': {
      await db.update('api_keys', `${f}&id=eq.${enc(id)}`, { revoked_at: new Date().toISOString() });
      await db.audit(ws, 'api-key', `revoked ${id} by ${me.email}`);
      return json({ ok: true });
    }
    case 'POST requirements': { await extractRequirements(env, db, ws, id); return json({ ok: true }); }
    case 'PUT requirements': {
      await db.update('requirements', `${f}&opportunity_id=eq.${enc(id)}`, { tabs: body.tabs || {} });
      return json({ ok: true });
    }
    case 'POST draft': { await draft(env, db, ws, id, body.answers || {}); return json({ ok: true }); }
    case 'PUT draft': {
      const patch: any = {};
      if (Array.isArray(body.fields)) patch.fields = body.fields;
      if (body.answers && typeof body.answers === 'object') patch.answers = body.answers;
      if (body.packaged) patch.packaged_at = new Date().toISOString();
      await db.update('drafts', `${f}&opportunity_id=eq.${enc(id)}`, patch);
      if (body.packaged) {
        await db.update('opportunities', `${f}&id=eq.${enc(id)}&stage=eq.write`, { stage: 'ready' });
        await db.audit(ws, 'package', id);
      }
      return json({ ok: true });
    }
    case 'GET verify': {
      const [r] = await db.rpc<any[]>('audit_verify', { ws });
      return json(r);
    }
  }
  throw new HttpError(404, 'No such endpoint.');
}

/** The 10-minute cron: each workspace runs with its own key, plan and meter; one failing never stops the rest. */
async function tick(env: Env, db: Db) {
  const live = await db.select('campaigns', 'select=workspace_id&enabled=is.true');
  for (const c of live) {
    const t = await tenantEnv(env, c.workspace_id).catch(() => null);
    if (!t || t.__blocked) continue;
    try { await workQueue(t, db, c.workspace_id, live.length > 3 ? 1 : 3); } catch (e) { console.error('campaign', c.workspace_id, e); } finally { await flushUsage(env, t); }
  }
  for (const w of await dueForDaily(env, 1)) {
    const t = await tenantEnv(env, w.id);
    await markDaily(env, w.id);
    if (t.__blocked) continue;
    try { await daily(t, db, w.id); } catch (e) { console.error('daily', w.id, e); }
    try { await runMaintenance(t, db, w.id); } catch (e) { console.error('maintenance', w.id, e); } finally { await flushUsage(env, t); }
  }
}

/** Liveness and dependency check for monitoring: no secrets, no tenant data. */
async function health(env: Env) {
  const t0 = Date.now();
  const check = async (fn: () => Promise<unknown>) => { const s = Date.now(); try { await fn(); return { ok: true, ms: Date.now() - s }; } catch (e: any) { console.error(JSON.stringify({ at: 'health', error: String(e?.message || e).slice(0, 200) })); return { ok: false, ms: Date.now() - s }; } };
  const [database, storage] = await Promise.all([
    check(() => new Db(env, 'service').select('workspaces', 'select=id&limit=1')),
    check(() => env.DOCS.list({ limit: 1 })),
  ]);
  const config = { supabase: !!env.SUPABASE_URL, ai: !!env.ANTHROPIC_API_KEY, sam: !!env.SAM_API_KEY, mail: !!(env as any).MAILER, browser: !!(env as any).BROWSER };
  const ok = database.ok && storage.ok && config.supabase && config.ai;
  return new Response(JSON.stringify({ ok, version: '1.1.0', checks: { database, storage, config }, ms: Date.now() - t0 }), { status: ok ? 200 : 503, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
}

/** GET routes that run AI work. */
const AI_GETS = new Set(['capability']);
/** Writes a read-only seat may still make. */
const VIEWER_WRITES = new Set(['POST notes']);

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const t0 = Date.now();
    const res = await this.handle(req, env);
    const t = (req as any).__tenant as TenantEnv | undefined;
    if (t) ctx.waitUntil(flushUsage(env, t));
    ctx.waitUntil(flushTruncations(env));
    const path = new URL(req.url).pathname;
    if (!path.startsWith('/api/')) return res;
    const rid = req.headers.get('cf-ray') || '';
    // One structured line per API call: what, how long, which workspace, AI calls made. No bodies, no tokens.
    console.log(JSON.stringify({ at: 'req', rid, m: req.method, p: path.split('/').slice(0, 3).join('/'), s: res.status, ms: Date.now() - t0, ws: t?.__ws, ai: t?.__calls?.n }));
    // API responses: no sniffing, no framing, never cached; HTML reports (briefs, capability statements) run no scripts.
    const h = new Headers(res.headers);
    h.set('x-content-type-options', 'nosniff');
    if (rid) h.set('x-request-id', rid);
    h.set('referrer-policy', 'strict-origin-when-cross-origin');
    h.set('strict-transport-security', 'max-age=31536000; includeSubDomains');
    if (!h.has('cache-control')) h.set('cache-control', 'no-store');
    if (/text\/html/.test(h.get('content-type') || '')) h.set('content-security-policy', "default-src 'none'; style-src 'unsafe-inline'; img-src data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
    return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
  },

  async handle(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === '/mcp') {
      try {
        const k = await workspaceForKey(env, req);
        if (!k) return json({ error: 'Send a CloudGovSI API key as a Bearer token.' }, 401);
        const t = await tenantEnv(env, k.ws);
        try { return await mcp(req, t, k); } finally { await flushUsage(env, t); }
      } catch (e: any) { return json({ error: e?.message || 'Server error' }, e instanceof HttpError ? e.status : 500); }
    }
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(req);
    if (url.pathname === '/api/health') return health(env);
    // Request size limit (uploads go through /api/docs with their own 20 MB cap).
    const len = Number(req.headers.get('content-length') || 0);
    if (len > 1_000_000 && url.pathname !== '/api/docs') return json({ error: 'That request is too large (limit 1 MB).' }, 413);
    try {
      return await api(req, env, url);
    } catch (e: any) {
      if (e instanceof HttpError && e.message === 'no_workspace') return json({ error: 'no_workspace' }, 409);
      if (e instanceof HttpError) return json({ error: e.message }, e.status);
      // Unexpected: log it with the request id; show people a reference, not internals.
      const rid = req.headers.get('cf-ray') || crypto.randomUUID().slice(0, 8);
      console.error(JSON.stringify({ at: 'api', rid, method: req.method, path: url.pathname, error: String(e?.stack || e).slice(0, 1500) }));
      return json({ error: `Something went wrong. Reference ${rid}.` }, 500);
    }
  },

  /**
   * Bid-notice emails (Public Purchase, IonWave, BidNet Direct, Bonfire, DemandStar, OpenGov, GSA eBuy, NASA SEWP), delivered by Cloudflare Email Routing to this Worker.
   * Only those senders or the owner's own addresses are accepted. Nothing is ever sent back.
   */
  async email(message: ForwardableEmailMessage, env: Env, _ctx: ExecutionContext) {
    const check = checkSender(env, message.from, message.headers, message.rawSize);
    if (!check.ok) { message.setReject(check.reason || 'Not accepted'); return; }
    const { subject, snap, detected } = await emailSnapshot(message.raw);
    const source = check.source || detected;
    if (!source) { message.setReject('Only bid notices from Public Purchase, IonWave, BidNet Direct, Bonfire, DemandStar, OpenGov, GSA eBuy or NASA SEWP are accepted'); return; }
    const db = new Db(env, 'service');
    // bids+<token>@ reaches that workspace; plain bids@ is the operator's own.
    const ws = await workspaceForInbound(env, message.to);
    if (!ws) { message.setReject('Unknown CloudGovSI inbox'); return; }
    // Sign-up confirmations (newsletters, APEX, BidNet) need a person to click: pass them to the workspace owner, or the operator.
    if (/confirm|verify|activate|subscription|welcome|double opt|opt-in|account/i.test(subject)) {
      const to = await ownerEmail(env, ws).catch(() => '');
      if (to) { try { await message.forward(to); } catch (e) { console.error('forward', e); } }
    }
    const t = await tenantEnv(env, ws);
    try { if (source === 'News') await ingestNewsEmail(t, db, ws, subject, snap); else await ingestEmail(t, db, ws, source, subject, snap); }
    catch (e) { console.error('email ingest', e); }
    finally { await flushUsage(env, t); }
  },

  /** Morning run: scans, amendment watch, stale and lapsed pursuits, reminders and the digest. */
  async scheduled(ev: ScheduledEvent, env: Env, ctx: ExecutionContext) {
    const db = new Db(env, 'service');
    // Every 10 minutes: prepare the next campaign packages. Once a day: the full morning run.
    // Every 10 minutes: campaign packages for every workspace with a campaign on, then one customer's morning run.
    if (ev.cron === '*/10 * * * *') { ctx.waitUntil(tick(env, db).catch(e => console.error('tick', e)).finally(() => flushTruncations(env))); return; }
    ctx.waitUntil(collectGarbage(env, false).then(r => console.log(JSON.stringify({ at: 'gc', report: r.report }))).catch(e => console.error('gc', e)));
    ctx.waitUntil((async () => { const t = await tenantEnv(env, env.DEFAULT_WORKSPACE_ID); try { await daily(t, db, env.DEFAULT_WORKSPACE_ID); } catch (e) { console.error('daily', e); } try { await runMaintenance(t, db, env.DEFAULT_WORKSPACE_ID); } finally { await flushUsage(env, t); await flushTruncations(env); } })().catch(e => console.error('daily', e)));
  },
};
