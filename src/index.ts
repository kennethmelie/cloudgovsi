import { requireUser } from './auth';
import { Db, enc } from './db';
import { addOne, draft, extractRequirements, ingestEmail, scan, scoreAndSave } from './pipeline';
import { checkSender, emailSnapshot } from './sources/email';
import { Env, HttpError, Opportunity, Source, SOURCES } from './types';

const STAGES = ['new', 'qualify', 'write', 'ready', 'submitted', 'nobid', 'won', 'lost'];
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

async function api(req: Request, env: Env, url: URL): Promise<Response> {
  if (url.pathname === '/api/config') return json({ supabaseUrl: env.SUPABASE_URL, supabaseKey: env.SUPABASE_PUBLISHABLE_KEY, inbound: env.INBOUND_ADDRESS || '' });

  const me = await requireUser(req, env);
  const db = new Db(env, me);
  const ws = await db.workspaceFor(me.userId);
  const parts = url.pathname.split('/').filter(Boolean).slice(1); // after "api"
  const body: any = req.method === 'GET' ? {} : await req.json().catch(() => ({}));
  const id = parts[1] ? decodeURIComponent(parts[1]) : '';
  const f = `workspace_id=eq.${ws}`;

  switch (`${req.method} ${parts[0]}`) {
    case 'GET state': {
      const [w, profile, opportunities, requirements, drafts, ledger, runs] = await Promise.all([
        db.select('workspaces', `select=id,name&id=eq.${ws}`),
        db.select('capture_profiles', `select=data&${f}`),
        db.select('opportunities', `select=id,source,title,number,agency,due,url,summary,naics,set_aside,type,stage,pwin,requires_subcontracting,set_aside_ok,reasons,gaps,scored_at,found_at,confirmation,submitted_at&${f}&order=pwin.desc.nullslast&limit=1000`),
        db.select('requirements', `select=opportunity_id,overview,tabs,extracted_at&${f}`),
        db.select('drafts', `select=opportunity_id,fields,answers,drafted_at,packaged_at&${f}`),
        db.select('audit_ledger', `select=id,at,action,detail,hash&${f}&order=id.desc&limit=200`),
        db.select('scan_runs', `select=source,started_at,finished_at,found,new_count,status,note&${f}&order=id.desc&limit=15`),
      ]);
      return json({ workspace: w[0], profile: profile[0]?.data || null, opportunities, requirements, drafts, ledger, runs, email: me.email });
    }
    case 'PUT profile': {
      const data = body && typeof body === 'object' ? body : {};
      await db.upsert('capture_profiles', { workspace_id: ws, data: { ...data, updatedAt: new Date().toISOString() }, updated_at: new Date().toISOString() }, 'workspace_id');
      await db.audit(ws, 'profile', 'updated by ' + me.email);
      return json({ ok: true });
    }
    case 'POST scan': {
      const sources = (Array.isArray(body.sources) ? body.sources : SOURCES).filter((s: string) => SOURCES.includes(s as Source));
      const naics = (Array.isArray(body.naics) ? body.naics : []).map(String).filter((n: string) => /^\d{6}$/.test(n));
      return json({ report: await scan(env, db, ws, sources, naics, String(body.keywords || '').slice(0, 100)) });
    }
    case 'POST add': {
      const source = SOURCES.includes(body.source) ? body.source : 'SAM.gov';
      return json({ ids: await addOne(env, db, ws, source, String(body.url || ''), String(body.text || '').slice(0, 200000)) });
    }
    case 'POST score': {
      const want: string[] = Array.isArray(body.ids) ? body.ids.map(String) : [];
      const q = want.length ? `&id=in.(${want.map(x => enc(`"${x}"`)).join(',')})` : `&stage=not.in.(submitted,won,lost)`;
      const opps = await db.select<Opportunity>('opportunities', `select=*&${f}${q}&limit=500`);
      await scoreAndSave(env, db, ws, opps);
      return json({ scored: opps.length });
    }
    case 'PATCH opps': {
      if (!STAGES.includes(body.stage)) throw new HttpError(400, 'Unknown status.');
      // Human approval gate: "submitted" is recorded only after the person attests they pressed submit on the portal.
      if (body.stage === 'submitted' && body.attest !== true) throw new HttpError(400, 'Confirm you submitted it on the portal yourself.');
      const patch: any = { stage: body.stage };
      if (body.stage === 'submitted') { patch.submitted_at = new Date().toISOString(); patch.confirmation = String(body.confirmation || '').slice(0, 120); }
      await db.update('opportunities', `${f}&id=eq.${enc(id)}`, patch);
      await db.audit(ws, body.stage === 'submitted' ? 'submitted' : 'stage', `${id} → ${body.stage}${patch.confirmation ? ' conf ' + patch.confirmation : ''} (${me.email})`);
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

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(req);
    try {
      return await api(req, env, url);
    } catch (e: any) {
      const status = e instanceof HttpError ? e.status : 500;
      if (status === 500) console.error(e);
      return json({ error: e?.message || 'Server error' }, status);
    }
  },

  /**
   * Bid-notice emails (Public Purchase, IonWave), delivered by Cloudflare Email Routing to this Worker.
   * Only those senders or the owner's own addresses are accepted. Nothing is ever sent back.
   */
  async email(message: ForwardableEmailMessage, env: Env, _ctx: ExecutionContext) {
    const check = checkSender(env, message.from, message.headers, message.rawSize);
    if (!check.ok) { message.setReject(check.reason || 'Not accepted'); return; }
    const { subject, snap, detected } = await emailSnapshot(message.raw);
    const source = check.source || detected;
    if (!source) { message.setReject('Only Public Purchase or IonWave bid notices are accepted'); return; }
    const db = new Db(env, 'service');
    try { await ingestEmail(env, db, env.DEFAULT_WORKSPACE_ID, source, subject, snap); }
    catch (e) { console.error('email ingest', e); }
  },

  /** Daily scan of SAM.gov and NJSTART for the CloudOneSoftware workspace. */
  async scheduled(_ev: ScheduledEvent, env: Env, ctx: ExecutionContext) {
    const db = new Db(env, 'service');
    const ws = env.DEFAULT_WORKSPACE_ID;
    ctx.waitUntil((async () => {
      const [p] = await db.select('capture_profiles', `select=data&workspace_id=eq.${ws}`);
      const naics: string[] = Array.isArray(p?.data?.naics) ? p.data.naics : [];
      await scan(env, db, ws, ['SAM.gov', 'NJSTART'], naics, '');
    })());
  },
};
