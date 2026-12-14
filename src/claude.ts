import { Env, HttpError } from './types';

/** Calls the Claude Messages API and returns the reply parsed as JSON. */
export type PdfDoc = { name: string; data: string };

export async function claudeJSON<T = unknown>(env: Env, model: string, prompt: string, maxTokens = 8000, docs: PdfDoc[] = []): Promise<T> {
  try { return await claudeOnce<T>(env, model, prompt, maxTokens, docs); }
  catch (e: any) {
    // A long answer can be cut off or malformed. Ask once more for the same JSON, kept shorter, with more room.
    if (!(e instanceof HttpError) || !/unreadable|cut off/.test(e.message)) throw e;
    return claudeOnce<T>(env, model, prompt + '\n\nYour last answer was cut off or was not valid JSON. Answer again with valid JSON only: keep every string short and drop optional detail so it fits.', Math.min(32000, Math.round(maxTokens * 1.6)), docs);
  }
}

async function claudeOnce<T>(env: Env, model: string, prompt: string, maxTokens: number, docs: PdfDoc[] = []): Promise<T> {
  // Per-workspace plan limits and metering (see tenancy.ts).
  const t = env as any;
  if (t.__blocked) throw new HttpError(402, t.__blocked);
  if (t.__calls) t.__calls.n++;
  if (!env.ANTHROPIC_API_KEY) throw new HttpError(500, 'ANTHROPIC_API_KEY is not set.');
  const init: RequestInit = {
    method: 'POST',
    headers: {
      'x-api-key': env.ANTHROPIC_API_KEY,
      'anthropic-version': '2023-06-01',
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      model,
      max_tokens: maxTokens,
      messages: [{ role: 'user', content: [
        // The last PDF is a cache breakpoint: the same solicitation is read again for requirements, the win plan and any retry, and a cache hit costs a fraction of a fresh read.
        ...docs.map((d, i) => ({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: d.data }, title: d.name.slice(0, 200), ...(i === docs.length - 1 ? { cache_control: { type: 'ephemeral', ttl: '1h' } } : {}) })),
        { type: 'text', text: prompt + '\n\nReply with the JSON only, no prose and no code fence.' },
      ] }],
    }),
  };
  // Transient failures (rate limit, overload, network) are retried twice with backoff; each try is capped at 4 minutes.
  let r: Response | null = null, last = '';
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      r = await fetch('https://api.anthropic.com/v1/messages', { ...init, signal: AbortSignal.timeout(240000) });
      if (r.ok || ![408, 409, 429, 500, 502, 503, 504, 529].includes(r.status)) break;
      last = `status ${r.status}`;
    } catch (e: any) { last = String(e?.name || e); r = null; if (e?.name === 'TimeoutError') break; }
    if (attempt < 2) await new Promise(res => setTimeout(res, (attempt + 1) * 4000));
  }
  if (!r) throw new HttpError(503, 'The AI service did not answer in time. Try again in a minute.');
  if (!r.ok) {
    console.error(JSON.stringify({ at: 'claude', status: r.status, last, body: (await r.text()).slice(0, 300) }));
    throw new HttpError(r.status === 429 || r.status === 529 ? 503 : 502, r.status === 429 || r.status === 529 ? 'The AI service is busy. Try again in a minute.' : 'The AI service returned an error. Try again.');
  }
  const data: any = await r.json();
  const text: string = (data.content || []).filter((c: any) => c.type === 'text').map((c: any) => c.text).join('');
  try { return parseLoose<T>(text); }
  catch { throw new HttpError(502, data.stop_reason === 'max_tokens' ? 'Claude answer was cut off.' : 'Claude returned something unreadable. Try again.'); }
}

export function parseLoose<T>(text: string): T {
  const t = text.trim();
  try { return JSON.parse(t); } catch { /* fall through */ }
  const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fence) { try { return JSON.parse(fence[1]); } catch { /* fall through */ } }
  const a = Math.min(...['{', '['].map(c => t.indexOf(c)).filter(i => i >= 0));
  const b = Math.max(t.lastIndexOf('}'), t.lastIndexOf(']'));
  if (Number.isFinite(a) && b > a) return JSON.parse(t.slice(a, b + 1));
  throw new HttpError(502, 'Claude returned something unreadable. Try again.');
}
