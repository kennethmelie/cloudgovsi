/**
 * Small agent-to-agent helpers. A coordinator hands work to many agents at once; each agent has its
 * own time limit, so one slow source can't hold up the rest.
 */

export class AgentTimeout extends Error {
  constructor(public agent: string, public ms: number) { super(`${agent} took longer than ${Math.round(ms / 1000)}s and was stopped`); }
}

export function withTimeout<T>(agent: string, ms: number, p: Promise<T>): Promise<T> {
  let t: any;
  return Promise.race([p, new Promise<T>((_, rej) => { t = setTimeout(() => rej(new AgentTimeout(agent, ms)), ms); })]).finally(() => clearTimeout(t));
}

/** Runs fn over items with at most `n` agents working at once; keeps input order. */
export async function pool<I, O>(items: I[], n: number, fn: (item: I, i: number) => Promise<O>): Promise<PromiseSettledResult<O>[]> {
  const out: PromiseSettledResult<O>[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      try { out[i] = { status: 'fulfilled', value: await fn(items[i], i) }; }
      catch (reason) { out[i] = { status: 'rejected', reason }; }
    }
  };
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker));
  return out;
}
