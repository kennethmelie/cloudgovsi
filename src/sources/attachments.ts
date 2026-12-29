/**
 * Solicitation attachments (statement of work, PWS, RFQ instructions, pricing sheets) are where the
 * real requirements live. SAM.gov lists them as resourceLinks on the notice. We fetch them with the
 * API key, send PDFs to Claude as documents, and turn .docx/.xlsx into text by reading the zip directly.
 */
import { Env } from '../types';

export type Attachment = { name: string; kind: 'pdf' | 'text'; bytes?: number; data?: string; text?: string };

/**
 * Controlled Unclassified Information, distribution-limited and export-controlled material must not
 * be stored here or sent to an AI service. Files carrying those markings are skipped and flagged.
 */
const MARKS: [RegExp, string][] = [
  [/\bCUI\s*\/\/\s*[A-Z]/, 'CUI banner'],
  [/CONTROLLED BY:[\s\S]{0,200}CUI CATEGOR(Y|IES):/, 'CUI designation indicator'],
  [/^\s*CUI\s*$/m, 'CUI banner'],
  [/DISTRIBUTION STATEMENT [B-F]\.?\s+DISTRIBUTION (IS )?AUTHORIZED TO/, 'distribution statement'],
  [/TECHNICAL DATA WHOSE EXPORT IS RESTRICTED/, 'export-control warning'],
  [/\bNOFORN\b/, 'NOFORN'],
  [/^\s*FOR OFFICIAL USE ONLY\s*$/m, 'FOUO banner'],
  [/\bLAW ENFORCEMENT SENSITIVE\b/, 'LES marking'],
];
/** Real document markings only. A clause that merely mentions CUI or ITAR (for example DFARS 252.204-7012) is not a marking. */
export function markingIn(text: string): string | null {
  const t = String(text || '').toUpperCase();
  for (const [re, label] of MARKS) if (re.test(t)) return label;
  return null;
}

/** Best-effort marking search inside a PDF: the raw bytes plus every Flate-compressed content stream. */
export async function pdfMarking(buf: ArrayBuffer): Promise<string | null> {
  const u8 = new Uint8Array(buf);
  const raw = new TextDecoder('latin1').decode(u8);
  const direct = markingIn(raw); if (direct) return direct;
  let pos = 0, n = 0;
  while (n < 400) {
    const a = raw.indexOf('stream', pos); if (a < 0) break;
    let start = a + 6; if (raw[start] === '\r') start++; if (raw[start] === '\n') start++;
    const b = raw.indexOf('endstream', start); if (b < 0) break;
    pos = b + 9; n++;
    let end = b; while (end > start && (raw[end - 1] === '\n' || raw[end - 1] === '\r')) end--;
    try {
      const out = await new Response(new Blob([u8.subarray(start, end)]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer();
      const t = new TextDecoder('latin1').decode(out);
      // Text-showing operators keep words in parentheses: join them so a marking split over runs is still found.
      const words = (t.match(/\(((?:\\.|[^\\)])*)\)/g) || []).map(x => x.slice(1, -1)).join('');
      const hit = markingIn(t) || markingIn(words); if (hit) return hit;
    } catch { /* not a Flate stream */ }
  }
  return null;
}

const PRIORITY = /\b(sow|pws|soo|statement of (work|objectives)|performance work|rfq|rfp|solicitation|instructions?|evaluation|section [lm]|pricing|price|questions?|q&a|amendment|combined)\b/i;
const MAX_PDF = 9 * 1024 * 1024;       // per file
const MAX_TOTAL = 18 * 1024 * 1024;    // all files

export function noticeIdFrom(url?: string | null): string | null {
  const m = String(url || '').match(/sam\.gov\/(?:opp|workspace\/contract\/opp)\/([0-9a-f]{32})/i);
  return m ? m[1] : null;
}

/** Minimal zip reader for Office files: returns the text of the entries whose names match. */
export async function zipText(buf: ArrayBuffer, want: RegExp): Promise<string> {
  const u8 = new Uint8Array(buf); const dv = new DataView(buf);
  let eocd = -1;
  for (let i = u8.length - 22; i >= Math.max(0, u8.length - 65557); i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) return '';
  const count = dv.getUint16(eocd + 10, true); let p = dv.getUint32(eocd + 16, true);
  const out: string[] = [];
  for (let k = 0; k < count && p + 46 <= u8.length; k++) {
    if (dv.getUint32(p, true) !== 0x02014b50) break;
    const method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true);
    const nlen = dv.getUint16(p + 28, true), xlen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true), lho = dv.getUint32(p + 42, true);
    const name = new TextDecoder().decode(u8.subarray(p + 46, p + 46 + nlen));
    p += 46 + nlen + xlen + clen;
    if (!want.test(name)) continue;
    const lnlen = dv.getUint16(lho + 26, true), lxlen = dv.getUint16(lho + 28, true);
    const start = lho + 30 + lnlen + lxlen; const raw = u8.subarray(start, start + csize);
    let data: Uint8Array;
    if (method === 0) data = raw;
    else if (method === 8) data = new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
    else continue;
    out.push(new TextDecoder().decode(data));
  }
  return out.join('\n');
}

const xmlText = (x: string) => x.replace(/<\/w:p>|<\/a:p>|<\/row>/g, '\n').replace(/<w:tab\/>|<\/c>/g, '\t').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();

function b64(buf: ArrayBuffer) {
  const u8 = new Uint8Array(buf); let s = '';
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Looks up the notice's attachment links (one SAM.gov API call). */
export async function samResourceLinks(env: Env, noticeId: string): Promise<string[]> {
  if (!env.SAM_API_KEY) return [];
  const to = new Date(); const from = new Date(to.getTime() - 364 * 864e5);
  const f = (d: Date) => `${String(d.getUTCMonth() + 1).padStart(2, '0')}/${String(d.getUTCDate()).padStart(2, '0')}/${d.getUTCFullYear()}`;
  const q = new URLSearchParams({ api_key: env.SAM_API_KEY, noticeid: noticeId, postedFrom: f(from), postedTo: f(to), limit: '1' });
  const r = await fetch('https://api.sam.gov/opportunities/v2/search?' + q, { signal: AbortSignal.timeout(30000) });
  if (!r.ok) return [];
  const j: any = await r.json().catch(() => ({}));
  return ((j.opportunitiesData || [])[0]?.resourceLinks || []).filter((u: string) => /^https:\/\/(api\.)?sam\.gov\//.test(u));
}

/** Downloads and prepares up to `max` attachments, most useful first. */
export async function samAttachments(env: Env, url: string | null | undefined, max = 5): Promise<{ files: Attachment[]; skipped: string[]; controlled: string[] }> {
  const id = noticeIdFrom(url); if (!id) return { files: [], skipped: [], controlled: [] };
  const links = await samResourceLinks(env, id).catch(() => []);
  const got: { name: string; type: string; buf: ArrayBuffer }[] = [];
  await Promise.all(links.slice(0, 12).map(async link => {
    try {
      const u = new URL(link); u.searchParams.set('api_key', env.SAM_API_KEY || '');
      const r = await fetch(u.toString(), { signal: AbortSignal.timeout(40000), redirect: 'follow' });
      if (!r.ok) return;
      const cd = r.headers.get('content-disposition') || '';
      const name = decodeURIComponent((cd.match(/filename\*?=(?:UTF-8'')?"?([^";]+)/i) || [, ''])[1] || u.pathname.split('/').slice(-2, -1)[0] || 'attachment');
      got.push({ name, type: r.headers.get('content-type') || '', buf: await r.arrayBuffer() });
    } catch { /* skip one bad file */ }
  }));
  got.sort((a, b) => Number(PRIORITY.test(b.name)) - Number(PRIORITY.test(a.name)) || a.buf.byteLength - b.buf.byteLength);
  const files: Attachment[] = []; const skipped: string[] = []; const controlled: string[] = []; let total = 0;
  for (const g of got) {
    if (files.length >= max) { skipped.push(g.name); continue; }
    const nameMark = markingIn(g.name);
    if (nameMark) { controlled.push(`${g.name} (${nameMark})`); continue; }
    const isPdf = /pdf/i.test(g.type) || /\.pdf$/i.test(g.name) || new TextDecoder().decode(new Uint8Array(g.buf.slice(0, 5))) === '%PDF-';
    const isZip = new Uint8Array(g.buf.slice(0, 2)).join() === '80,75';
    try {
      if (isPdf) {
        const mk = await pdfMarking(g.buf); if (mk) { controlled.push(`${g.name} (${mk})`); continue; }
        if (g.buf.byteLength > MAX_PDF || total + g.buf.byteLength > MAX_TOTAL) { skipped.push(g.name + ' (too large)'); continue; }
        total += g.buf.byteLength; files.push({ name: g.name, kind: 'pdf', bytes: g.buf.byteLength, data: b64(g.buf) });
      } else if (isZip) {
        const x = /\.xlsx$/i.test(g.name) ? await zipText(g.buf, /^xl\/(sharedStrings|worksheets\/sheet\d+)\.xml$/) : await zipText(g.buf, /^(word\/(document|header\d*|footer\d*)\.xml|ppt\/slides\/slide\d+\.xml)$/);
        const text = xmlText(x).slice(0, 200000);
        const mk = markingIn(text); if (mk) { controlled.push(`${g.name} (${mk})`); continue; }
        if (text) files.push({ name: g.name, kind: 'text', text }); else skipped.push(g.name + ' (unreadable)');
      } else if (/text|csv|html/i.test(g.type)) {
        const text = new TextDecoder().decode(g.buf).replace(/<[^>]+>/g, ' ').slice(0, 200000);
        const mk = markingIn(text); if (mk) { controlled.push(`${g.name} (${mk})`); continue; }
        files.push({ name: g.name, kind: 'text', text });
      } else skipped.push(g.name + ' (format not supported)');
    } catch { skipped.push(g.name + ' (failed)'); }
  }
  return { files, skipped, controlled };
}

/** A solicitation published as a single PDF (NJSTART notices, agency pages). */
export async function pdfFromUrl(url: string): Promise<{ files: Attachment[]; skipped: string[]; controlled: string[] }> {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(40000), headers: { 'user-agent': 'Mozilla/5.0 (compatible; CloudGovSI/1.0; +https://cloudgovsi.com)' } });
    if (!r.ok) return { files: [], skipped: [url.split('/').pop() + ' (HTTP ' + r.status + ')'], controlled: [] };
    const buf = await r.arrayBuffer(); const name = decodeURIComponent(url.split('/').pop()!.split('?')[0]);
    const mk = await pdfMarking(buf); if (mk) return { files: [], skipped: [], controlled: [`${name} (${mk})`] };
    if (buf.byteLength > MAX_PDF) return { files: [], skipped: [name + ' (too large)'], controlled: [] };
    return { files: [{ name, kind: 'pdf', bytes: buf.byteLength, data: b64(buf) }], skipped: [], controlled: [] };
  } catch { return { files: [], skipped: [url.split('/').pop() + ' (failed)'], controlled: [] }; }
}
