/**
 * From compliant to compelling. A compliant proposal meets the requirements; a compelling one makes it easy for
 * the evaluator to document strengths. The win plan:
 *  1. shreds the instructions (Section L or equivalent) and evaluation criteria (Section M or equivalent) into an
 *     outline that mirrors how evaluators read and score, with every requirement placed under the factor it earns;
 *  2. turns features into mission benefits backed by proof an evaluator can credit (only proof the company has);
 *  3. sets evidence-based win themes and discriminators and says where each one appears (section intros, graphics,
 *     callouts), so themes run through the whole volume, not only the executive summary.
 * The draft follows the plan, and the evaluator review scores the draft factor by factor.
 */
import { claudeJSON } from './claude';
import { Db, enc } from './db';
import { libraryFor } from './docs';
import { profileOf } from './pipeline';
import { Env, HttpError } from './types';

export function winPlanPrompt(o: any, overview: any, reqs: any[], profile: unknown, library: { kind: string; name: string; text: string }[]) {
  return `You are a capture and proposal manager. Build the win plan for this bid so the response scores, not only complies. The company bids as prime with no subcontractors.
OPPORTUNITY: ${JSON.stringify({ title: o.title, number: o.number, agency: o.agency, due: o.due, source: o.source, setAside: o.set_aside, type: o.type })}
OVERVIEW (scope, statement of work, evaluation, page limits): ${JSON.stringify(overview || {}).slice(0, 20000)}
REQUIREMENTS (each with tab, text, ref): ${JSON.stringify(reqs).slice(0, 40000)}
PROFILE: ${JSON.stringify(profile)}
COMPANY DOCUMENT LIBRARY (the only place proof can come from besides the profile): ${JSON.stringify(library).slice(0, 40000)}

Do this:
1. Shred the instructions and the evaluation criteria. Make the outline mirror the evaluation: one section per factor and subfactor in the order and with the headings and numbering the instructions require, each with the requirements it must answer (cite ref), its page budget (split the page limit by importance), and what an evaluator would write down as a strength there. If the notice has no formal Section L/M, use its stated criteria or, for an RFI or quote, what the buyer said matters.
2. Read the criteria for what earns a strength (exceeds a requirement in a way that benefits the government), what is a weakness (a flaw that increases risk), and what reads as risk. Name the agency's mission and hot buttons from the statement of work.
3. Features to benefits to proof: for each relevant capability, say what it means for THIS agency's mission and back it with proof from the profile or library only (a metric, a past result, a certification, a named document). Where no proof exists, write "[NEEDED: …]" and say what evidence would earn credit. Never invent numbers, contracts, customers or people.
4. Win themes: 2 to 4 themes, each = customer benefit + discriminator (why us, not the others) + proof. Say where each theme must appear: the section intros, a graphic, a callout box. Name likely competitors' weaknesses only as things to emphasize in our approach (ghosting), never by name.
5. Framing rules for the writer: lead each section with the benefit to the evaluator's mission, not "we are" or company history; answer in the evaluator's words from the criteria; put the requirement reference next to each answer; one proof point per claim.
Return JSON: {"mission":"the agency's mission and what this buy must achieve","hotButtons":[""],"evaluation":{"basis":"best value tradeoff|LPTA|other|unknown","factors":[{"id":"M.1","name":"","importance":"most|equal|less|unknown","whatEarnsStrength":"","risks":""}]},
"outline":[{"id":"1.0","heading":"exact heading the instructions want","factor":"M factor id","pages":"budget or empty","requirements":["requirement text (ref)"],"theme":"theme id","strengthToEarn":"what the evaluator should be able to write down","graphic":"one graphic that proves the point, or empty"}],
"themes":[{"id":"T1","theme":"one sentence: benefit to the mission + why us","discriminator":"","proof":"from profile or library, or [NEEDED: …]","appearsIn":["outline ids"]}],
"fbp":[{"feature":"","benefit":"to this agency's mission","proof":"or [NEEDED: …]","source":"profile|document name|needed"}],
"ghosting":["what to stress because typical competitors fall short, no names"],
"gaps":["proof or facts the company must supply to score higher"]}`;
}

export async function buildWinPlan(env: Env, db: Db, ws: string, id: string) {
  const [[o], [req]] = await Promise.all([
    db.select('opportunities', `select=*&workspace_id=eq.${ws}&id=eq.${enc(id)}`),
    db.select('requirements', `select=*&workspace_id=eq.${ws}&opportunity_id=eq.${enc(id)}`),
  ]);
  if (!o) throw new HttpError(404, 'Bid not found.');
  if (!req) throw new HttpError(409, 'Extract the requirements first.');
  const reqs = Object.entries(req.tabs || {}).flatMap(([k, v]: [string, any]) => (v || []).map((x: any) => ({ tab: k, text: x.text, ref: x.ref, mandatory: x.mandatory })));
  const plan: any = await claudeJSON(env, env.CLAUDE_MODEL_DEEP, winPlanPrompt(o, req.overview, reqs, await profileOf(db, ws), await libraryFor(db, ws)), 12000);
  const win = { ...plan, at: new Date().toISOString() };
  await db.upsert('drafts', { workspace_id: ws, opportunity_id: id, win_plan: win }, 'workspace_id,opportunity_id');
  await db.audit(ws, 'win-plan', `${id}: ${(plan.outline || []).length} sections, ${(plan.themes || []).length} themes, ${(plan.gaps || []).length} proof gaps`);
  return win;
}

/** The writer's brief added to the draft prompt when a win plan exists. */
export function draftGuidance(win: any) {
  if (!win || !(win.outline || []).length) return '';
  return `WIN PLAN (follow it): ${JSON.stringify({ mission: win.mission, hotButtons: win.hotButtons, outline: win.outline, themes: win.themes, fbp: win.fbp, ghosting: win.ghosting }).slice(0, 30000)}
Write to score, not only to comply:
- Technical fields follow the outline: same ids, headings and order, one field per outline section, labelled "<id> <heading>".
- Open every technical section with its theme stated as a benefit to the agency's mission, in the evaluator's own words from the criteria.
- For each claim give feature, then benefit to the mission, then proof (from the plan or library). No proof: keep [NEEDED: …].
- Put the requirement reference in parentheses next to each answer so the evaluator can check compliance fast.
- End each section with a short callout starting "Strength:" naming what the evaluator can credit, and add "[GRAPHIC: …]" where the plan calls for a graphic.
- Never open with company history or "we are"; never leave a theme only in the cover letter or executive summary.`;
}

/** The evaluator review prompt: score each factor the way an evaluation board would, and flag framing that costs points. */
export function evaluatorPrompt(o: any, tabs: any, win: any, fields: any[]) {
  return `Act as a government source selection evaluation board member scoring this draft. First check compliance, then score.
OPPORTUNITY: ${JSON.stringify(o)}
REQUIREMENTS: ${JSON.stringify(tabs || {}).slice(0, 25000)}
EVALUATION CRITERIA AND WIN PLAN: ${JSON.stringify(win ? { evaluation: win.evaluation, outline: win.outline, themes: win.themes } : 'none: take the criteria from the requirements overview').slice(0, 15000)}
DRAFT: ${JSON.stringify(fields).slice(0, 100000)}
For each evaluation factor give the adjectival rating you would assign (Outstanding, Good, Acceptable, Marginal, Unacceptable), the strengths you could document (each must exceed a requirement in a way that benefits the government, with the field id where it is), weaknesses and risks. Flag framing mistakes that cost points: capability-centric writing ("we are", company history first), features without mission benefit, claims without proof, themes that appear only in the summary, answers out of the order the instructions require, requirement not traceable, generic boilerplate, wrong page or format. For each, give the fix.
Return JSON: {"riskScore":0-100 (100 = high risk of losing or being non-responsive),"verdict":"one sentence","factors":[{"factor":"","rating":"Outstanding|Good|Acceptable|Marginal|Unacceptable","strengths":[{"text":"","fieldId":""}],"weaknesses":[""],"risks":[""],"toRaise":"the single change that would raise this rating"}],
"framing":[{"mistake":"","fieldId":"","fix":""}],
"findings":[{"severity":"high|medium|low","fieldId":"draft field id or empty","issue":"","fix":""}],"missingRequirements":["requirement text not answered"]}`;
}
