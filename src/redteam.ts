/**
 * Red team review: four evaluator agents score the same draft at the same time, each from one seat on a
 * government evaluation board, then a chair agent merges them into one ranked fix list.
 * Five AI actions per run, counted against the plan. Pro, Agency, trial and operator workspaces only.
 * The agents judge only what is in the draft: they never add facts, past performance or prices.
 */
import { claudeJSON } from './claude';
import { Db, enc } from './db';
import { profileOf } from './pipeline';
import { HttpError, Env } from './types';

export const RED_TEAM_PLANS = ['pro', 'enterprise', 'internal', 'trial'];

const SEATS = [
  {
    role: 'technical', name: 'Technical evaluator',
    brief: `You are the technical evaluator. Score the technical and management approach against each technical evaluation factor.
A strength must exceed a requirement in a way that benefits the government. Flag requirements that are only restated, claims with no "how", missing staffing or schedule detail, and anything an evaluator could not document as a strength.`,
  },
  {
    role: 'contracting', name: 'Contracting officer',
    brief: `You are the contracting officer checking compliance and responsiveness before the board scores anything.
Check every "shall" and "must", page and format limits, required forms (SF 1449 or SF 33, reps and certs, pricing sheet), amendment acknowledgments, set-aside and size eligibility, SAM.gov registration, submission method and deadline.
A deficiency is anything that would make the offer non-responsive or ineligible: list those first.`,
  },
  {
    role: 'price', name: 'Price analyst',
    brief: `You are the price and cost analyst. Judge price realism and reasonableness, consistency between the price and the staffing, hours and schedule described in the narrative, missing line items, unstated assumptions and unbalanced pricing.
If the draft has no price information, say exactly what the solicitation needs and rate it Unacceptable for price.`,
  },
  {
    role: 'pastperf', name: 'Past performance and risk evaluator',
    brief: `You are the past performance and risk evaluator. Judge relevance (size, scope, complexity), recency, references, key personnel commitment, transition and execution risk, and any claim that is vague or not backed up.
For a small firm with little federal past performance, say what would lower the risk: relevant commercial work, a teaming partner's record, or named key personnel. Never invent past performance.`,
  },
] as const;

function seatPrompt(seat: typeof SEATS[number], ctx: string) {
  return `${seat.brief}
Judge only what is written. Do not invent facts, past performance, prices or certifications. Cite the draft field id for every point you can.
${ctx}
Return JSON: {"rating":"Outstanding|Good|Acceptable|Marginal|Unacceptable","score":0-100 (chance this part of the offer survives your review),"summary":"two plain sentences",
"strengths":[{"text":"","fieldId":""}],"weaknesses":[{"text":"","fieldId":"","severity":"high|medium|low","fix":""}],"deficiencies":[{"text":"","fieldId":"","fix":""}],"questions":["what you would ask in discussions"]}
Keep each list to the 6 most important items.`;
}

function chairPrompt(o: any, reports: any[]) {
  return `You chair a government source selection evaluation board. Four evaluators scored the same draft independently. Merge their reports.
Rank fixes by how much they change the award decision: deficiencies (non-responsive, ineligible) first, then high-severity weaknesses raised by more than one evaluator, then the rest. Merge duplicates and list everyone who raised each one.
Note where evaluators disagree. Do not add new findings that no evaluator raised.
OPPORTUNITY: ${JSON.stringify(o)}
REPORTS: ${JSON.stringify(reports).slice(0, 60000)}
Return JSON: {"consensus":"Outstanding|Good|Acceptable|Marginal|Unacceptable","winChance":0-100,"outcome":"one plain sentence on the likely result as written","verdict":"two plain sentences",
"fixes":[{"fix":"","fieldId":"","severity":"deficiency|high|medium|low","raisedBy":["technical|contracting|price|pastperf"]}],
"disagreements":[{"topic":"","views":""}]}
At most 12 fixes.`;
}

export async function redTeam(env: Env, db: Db, ws: string, id: string) {
  const plan = (env as any).__plan || 'trial';
  if (!RED_TEAM_PLANS.includes(plan)) throw new HttpError(402, 'Red team review is part of the Pro and Agency plans. Upgrade under Workspace & team → Plan.');
  const [[o], [r], [d], profile] = await Promise.all([
    db.select('opportunities', `select=title,number,agency,due,source,type,set_aside,naics,summary,price,value_estimate&workspace_id=eq.${ws}&id=eq.${enc(id)}`),
    db.select('requirements', `select=overview,tabs&workspace_id=eq.${ws}&opportunity_id=eq.${enc(id)}`),
    db.select('drafts', `select=fields,win_plan&workspace_id=eq.${ws}&opportunity_id=eq.${enc(id)}`),
    profileOf(db, ws),
  ]) as any;
  if (!o) throw new HttpError(404, 'Opportunity not found.');
  if (!d?.fields?.length) throw new HttpError(409, 'Have Claude fill the application first.');
  const p: any = profile || {};
  const ctx = `OPPORTUNITY: ${JSON.stringify(o)}
REQUIREMENTS: ${JSON.stringify(r?.tabs || {}).slice(0, 25000)}
OVERVIEW: ${JSON.stringify(r?.overview || {}).slice(0, 6000)}
EVALUATION CRITERIA: ${JSON.stringify(d.win_plan ? { evaluation: d.win_plan.evaluation, outline: d.win_plan.outline } : 'none: take them from the requirements overview').slice(0, 12000)}
OFFEROR FACTS ON FILE (for eligibility checks only): ${JSON.stringify({ sizeStatus: p.sizeStatus, naics: p.naics, certifications: p.certifications, uei: p.uei ? 'on file' : 'missing', cage: p.cage ? 'on file' : 'missing' })}
DRAFT: ${JSON.stringify(d.fields.map((f: any) => ({ id: f.id, section: f.section, label: f.label, value: String(f.value || '').slice(0, 8000), needsInput: f.needsInput }))).slice(0, 90000)}`;

  // The four seats run at the same time; one failing does not stop the others.
  const settled = await Promise.allSettled(SEATS.map(s => claudeJSON<any>(env, env.CLAUDE_MODEL_DEEP, seatPrompt(s, ctx), 6000)));
  const seats = SEATS.map((s, i) => settled[i].status === 'fulfilled'
    ? { role: s.role, name: s.name, ...(settled[i] as PromiseFulfilledResult<any>).value }
    : { role: s.role, name: s.name, error: 'This evaluator could not finish. Run the review again.' });
  const ok = seats.filter((s: any) => !s.error);
  if (!ok.length) throw new HttpError(502, 'The evaluators could not finish. Try again in a minute.');
  const chair = await claudeJSON<any>(env, env.CLAUDE_MODEL_DEEP, chairPrompt(o, ok), 6000);
  const result = { ...chair, seats, at: new Date().toISOString() };
  await db.update('drafts', `workspace_id=eq.${ws}&opportunity_id=eq.${enc(id)}`, { red_team: result });
  await db.audit(ws, 'red-team', `${id}: ${chair.consensus || '?'}, win chance ${chair.winChance ?? '?'}%, ${ok.length}/4 evaluators`);
  return result;
}
