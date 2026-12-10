import { unzipSync } from 'fflate';
import { Db, enc } from './db';
import { docxText } from './export';
import { Env, HttpError } from './types';

const KINDS = ['past_performance', 'resume', 'proposal', 'capability', 'certification', 'other', 'compliance'];
import { SLOTS } from './vault';
const MAX = 20 * 1024 * 1024;

function b64(bytes: Uint8Array) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Text from a PDF, read by Claude (PDF document input). */
async function pdfText(env: Env, bytes: Uint8Array): Promise<string> {
  if (!env.ANTHROPIC_API_KEY || (env as any).__blocked) return '';
  if ((env as any).__calls) (env as any).__calls.n++;
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({
      model: env.CLAUDE_MODEL_FAST, max_tokens: 16000,
      messages: [{ role: 'user', content: [
        { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: b64(bytes) } },
        { type: 'text', text: 'Transcribe the full text of this document as plain text. Keep headings, lists and table rows. No commentary.' },
      ] }],
    }),
  });
  if (!r.ok) return '';
  const d: any = await r.json();
  return (d.content || []).filter((c: any) => c.type === 'text').map((c: any) => c.text).join('');
}

/** Stores an uploaded file in R2 and keeps its text in Supabase for drafting. */
export async function uploadDoc(env: Env, db: Db, ws: string, who: string, form: FormData) {
  const file = form.get('file') as any;
  const kind = String(form.get('kind') || 'other');
  if (!file || typeof file === 'string' || typeof file.arrayBuffer !== 'function') throw new HttpError(400, 'Choose a file.');
  if (!KINDS.includes(kind)) throw new HttpError(400, 'Unknown document type.');
  if (file.size > MAX) throw new HttpError(413, 'Files up to 20 MB.');
  const name = file.name.replace(/[^\w .()-]/g, '_').slice(0, 160) || 'document';
  const bytes = new Uint8Array(await file.arrayBuffer());
  const lower = name.toLowerCase();
  const slot = kind === 'compliance' ? String(form.get('slot') || '') : '';
  if (kind === 'compliance' && !SLOTS.some(s => s.id === slot)) throw new HttpError(400, 'Pick which vault document this is.');
  const date = (k: string) => { const v = String(form.get(k) || ''); return /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null; };
  let text = '';
  // Vault files (W-9, certificates, state forms) are stored as they are and never sent to Claude.
  if (kind === 'compliance') { if (!/\.(pdf|docx|png|jpe?g|xlsx)$/.test(lower)) throw new HttpError(415, 'Use PDF, Word, Excel or an image (PNG/JPG).'); }
  else if (lower.endsWith('.pdf')) text = await pdfText(env, bytes);
  else if (lower.endsWith('.docx')) text = docxText(bytes, unzipSync);
  else if (/\.(txt|md|csv)$/.test(lower)) text = new TextDecoder().decode(bytes);
  else throw new HttpError(415, 'Use PDF, Word (.docx), text, Markdown or CSV.');
  const id = crypto.randomUUID();
  const key = `${ws}/${id}/${name}`;
  await env.DOCS.put(key, bytes, { httpMetadata: { contentType: file.type || 'application/octet-stream' } });
  await db.insert('documents', { id, workspace_id: ws, kind, name, r2_key: key, content_type: file.type || null, size_bytes: file.size, text: text.slice(0, 200000), uploaded_by: who, ...(kind === 'compliance' ? { slot, issued: date('issued'), expires: date('expires') } : {}) });
  await db.audit(ws, 'document', `uploaded ${kind}${slot ? ' (' + slot + ')' : ''}: ${name}`);
  return { id, chars: text.length };
}

export async function downloadDoc(env: Env, db: Db, ws: string, id: string) {
  const [d] = await db.select('documents', `select=r2_key,name,content_type&workspace_id=eq.${ws}&id=eq.${enc(id)}`);
  if (!d || !String(d.r2_key).startsWith(ws + '/')) throw new HttpError(404, 'Not found.');
  const obj = await env.DOCS.get(d.r2_key);
  if (!obj) throw new HttpError(404, 'File missing from storage.');
  return new Response(obj.body, { headers: { 'content-type': d.content_type || 'application/octet-stream', 'content-disposition': `attachment; filename="${d.name.replace(/"/g, '')}"` } });
}

export async function deleteDoc(env: Env, db: Db, ws: string, id: string) {
  const [d] = await db.select('documents', `select=r2_key,name&workspace_id=eq.${ws}&id=eq.${enc(id)}`);
  if (!d) throw new HttpError(404, 'Not found.');
  if (String(d.r2_key).startsWith(ws + '/')) await env.DOCS.delete(d.r2_key);
  await db.call('/documents?workspace_id=eq.' + ws + '&id=eq.' + enc(id), { method: 'DELETE' });
  await db.audit(ws, 'document', `deleted ${d.name}`);
}

/** The document library text Claude may draw on, capped so prompts stay a sensible size. */
export async function libraryFor(db: Db, ws: string, cap = 60000) {
  const docs = await db.select('documents', `select=kind,name,text&workspace_id=eq.${ws}&kind=neq.compliance&order=created_at.desc&limit=40`);
  const order = ['past_performance', 'capability', 'resume', 'proposal', 'certification', 'other'];
  docs.sort((a: any, b: any) => order.indexOf(a.kind) - order.indexOf(b.kind));
  const out: { kind: string; name: string; text: string }[] = [];
  let used = 0;
  for (const d of docs) {
    if (!d.text) continue;
    const room = cap - used; if (room < 500) break;
    const t = String(d.text).slice(0, Math.min(room, 12000));
    out.push({ kind: d.kind, name: d.name, text: t }); used += t.length;
  }
  return out;
}
