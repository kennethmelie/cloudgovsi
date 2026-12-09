import { Db, enc } from './db';
import { addOne } from './pipeline';
import { Env, SOURCES } from './types';

/**
 * MCP server (Streamable HTTP, JSON responses) at /mcp, authenticated with a
 * workspace API key. Lets Claude or any MCP client read the pursuit board and
 * add a solicitation. It cannot submit, change status or send anything.
 */
const TOOLS = [
  { name: 'search_opportunities', description: 'List scored opportunities on the CloudGovSI board, best pWin first.', inputSchema: { type: 'object', properties: { min_pwin: { type: 'number', description: '0-100, default 85' }, source: { type: 'string', enum: SOURCES }, stage: { type: 'string' }, prime_only: { type: 'boolean', description: 'Exclude ones needing subcontractors. Default true.' }, limit: { type: 'number' } } } },
  { name: 'get_opportunity', description: 'One opportunity with its requirements, go/no-go, market intel, tasks and amendments.', inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] } },
  { name: 'list_deadlines', description: 'Upcoming response deadlines and open tasks for the next N days.', inputSchema: { type: 'object', properties: { days: { type: 'number', description: 'default 30' } } } },
  { name: 'add_solicitation', description: 'Add a solicitation from pasted text or an https link; it is read and scored as prime.', inputSchema: { type: 'object', properties: { source: { type: 'string', enum: SOURCES }, url: { type: 'string' }, text: { type: 'string' } } } },
];

const rpc = (id: unknown, result: unknown) => new Response(JSON.stringify({ jsonrpc: '2.0', id, result }), { headers: { 'content-type': 'application/json' } });
const rpcErr = (id: unknown, code: number, message: string) => new Response(JSON.stringify({ jsonrpc: '2.0', id, error: { code, message } }), { headers: { 'content-type': 'application/json' } });
const text = (v: unknown) => ({ content: [{ type: 'text', text: typeof v === 'string' ? v : JSON.stringify(v, null, 2) }] });
const ymd = (d: Date) => d.toISOString().slice(0, 10);

async function callTool(env: Env, db: Db, ws: string, name: string, a: any) {
  const f = `workspace_id=eq.${ws}`;
  if (name === 'search_opportunities') {
    const min = Number.isFinite(+a.min_pwin) ? +a.min_pwin : 85;
    let q = `select=id,source,title,number,agency,due,pwin,stage,requires_subcontracting,go_decision,url&${f}&pwin=gte.${min}&order=pwin.desc&limit=${Math.min(+a.limit || 25, 100)}`;
    if (a.source) q += `&source=eq.${enc(a.source)}`;
    if (a.stage) q += `&stage=eq.${enc(a.stage)}`;
    if (a.prime_only !== false) q += `&requires_subcontracting=is.false`;
    return text(await db.select('opportunities', q));
  }
  if (name === 'get_opportunity') {
    const id = enc(String(a.id || ''));
    const [o] = await db.select('opportunities', `select=id,source,title,number,agency,due,url,summary,set_aside,type,stage,pwin,requires_subcontracting,reasons,gaps,go_decision,go_score,go_detail,brief,market,contacts,amended_at&${f}&id=eq.${id}`);
    if (!o) return { ...text('Not found.'), isError: true };
    const [req, tasks, amend] = await Promise.all([
      db.select('requirements', `select=overview,tabs&${f}&opportunity_id=eq.${id}`),
      db.select('tasks', `select=title,due,done,kind&${f}&opportunity_id=eq.${id}&order=due.asc.nullslast`),
      db.select('amendments', `select=detected_at,summary,impact&${f}&opportunity_id=eq.${id}&order=id.desc&limit=10`),
    ]);
    return text({ ...o, requirements: req[0] || null, tasks, amendments: amend });
  }
  if (name === 'list_deadlines') {
    const until = ymd(new Date(Date.now() + (Math.min(+a.days || 30, 365)) * 864e5)), now = ymd(new Date());
    const [opps, tasks] = await Promise.all([
      db.select('opportunities', `select=id,title,due,stage,pwin&${f}&due=gte.${now}&due=lte.${until}&stage=not.in.(nobid,lost,won,submitted)&order=due.asc`),
      db.select('tasks', `select=opportunity_id,title,due,owner_email&${f}&done=is.false&due=gte.${now}&due=lte.${until}&order=due.asc`),
    ]);
    return text({ deadlines: opps, tasks });
  }
  if (name === 'add_solicitation') {
    const source = SOURCES.includes(a.source) ? a.source : 'SAM.gov';
    const ids = await addOne(env, db, ws, source, String(a.url || ''), String(a.text || '').slice(0, 200000));
    await db.audit(ws, 'mcp', `add_solicitation → ${ids.join(', ')}`);
    return text({ added: ids });
  }
  return { ...text('Unknown tool.'), isError: true };
}

export async function mcp(req: Request, env: Env, auth: { ws: string; db: Db }) {
  if (req.method === 'GET') return new Response('Use POST for MCP requests.', { status: 405, headers: { allow: 'POST' } });
  const msg: any = await req.json().catch(() => null);
  if (!msg || msg.jsonrpc !== '2.0') return rpcErr(null, -32700, 'Parse error');
  if (msg.id === undefined) return new Response(null, { status: 202 }); // notification
  switch (msg.method) {
    case 'initialize':
      return rpc(msg.id, { protocolVersion: msg.params?.protocolVersion || '2025-06-18', capabilities: { tools: { listChanged: false } }, serverInfo: { name: 'cloudgovsi', version: '1.1.0' }, instructions: 'CloudGovSI capture board for CloudOneSoftware: opportunities scored for pWin as prime with no subcontractors.' });
    case 'ping': return rpc(msg.id, {});
    case 'tools/list': return rpc(msg.id, { tools: TOOLS });
    case 'tools/call':
      try { return rpc(msg.id, await callTool(env, auth.db, auth.ws, String(msg.params?.name || ''), msg.params?.arguments || {})); }
      catch (e: any) { return rpc(msg.id, { ...text(String(e?.message || e)), isError: true }); }
  }
  return rpcErr(msg.id, -32601, 'Method not found');
}
