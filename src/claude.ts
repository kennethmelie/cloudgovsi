import { Env, HttpError } from './types';

/** Calls the Claude Messages API and returns the reply parsed as JSON. */
export async function claudeJSON<T = unknown>(env: Env, model: string, prompt: string, maxTokens = 8000): Promise<T> {
  if (!env.ANTHROPIC_API_KEY) throw new HttpError(500, 'ANTHROPIC_API_KEY is not set.');
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'x-api-key': env.ANTHROPIC_API_KEY,
      'anthropic-version': '2023-06-01',
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      model,
      max_tokens: maxTokens,
      messages: [{ role: 'user', content: prompt + '\n\nReply with the JSON only, no prose and no code fence.' }],
    }),
  });
  if (!r.ok) throw new HttpError(502, 'Claude: ' + (await r.text()).slice(0, 300));
  const data: any = await r.json();
  const text: string = (data.content || []).filter((c: any) => c.type === 'text').map((c: any) => c.text).join('');
  return parseLoose<T>(text);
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
