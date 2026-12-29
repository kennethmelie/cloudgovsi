/**
 * Teaming agreement and subcontract review, from either side of the table.
 * Checks the text against what a complete federal subcontract covers (flow-downs; term, scope and options; price;
 * payment; notices; delays; suspensions; termination and default, including termination for convenience passed
 * through only when the government terminates the prime; changes; disputes, including sponsored claims since a
 * sub has no privity with the government; labor; ethics; IP; other compliance), flags vague catch-all flow-downs
 * ("the subcontractor assumes all obligations the contractor has to the owner"), mismatched notice periods, and
 * whether it is a teaming agreement (pre-award) or a subcontract (post-award), a JV, a GSA CTA or a mentor-protégé
 * agreement. It is a checklist for a person and their lawyer, not legal advice.
 */
import { claudeJSON } from './claude';
import { Db } from './db';
import { profileOf } from './pipeline';
import { Env, HttpError } from './types';
import { fit } from './guard';

export const CHECKLIST = ['Mandatory flow-down clauses (listed, not by blanket reference)', 'Term, scope and options', 'Costs and pricing', 'Payment (timing, pay-when-paid or pay-if-paid)', 'Notices (changes, differing conditions) with periods shorter than the prime\'s', 'Delays', 'Suspensions', 'Termination and default (convenience only when the government terminates the prime)', 'Changes (prosecution of work during disputes)', 'Disputes and sponsored claims against the government', 'Labor and employment', 'Ethics, False Claims Act and certifications', 'Intellectual property and data rights', 'Other compliance (cybersecurity DFARS 252.204-7012 / FAR 52.204-21, Section 889, small business)'];

export async function reviewAgreement(env: Env, db: Db, ws: string, b: any) {
  const text = String(b.text || '').trim();
  if (text.length < 400) throw new HttpError(400, 'Paste the full agreement text (at least a few paragraphs).');
  if (text.length > 200000) throw new HttpError(413, 'That agreement is too long to review at once (limit 200,000 characters). Paste the main body and the clauses section.');
  const role = b.role === 'prime' ? 'prime' : 'sub';
  const profile = await profileOf(db, ws);
  const r: any = await claudeJSON(env, env.CLAUDE_MODEL_DEEP, `Review this agreement for a company that is the ${role === 'prime' ? 'PRIME contractor issuing it' : 'SUBCONTRACTOR signing it'} on a US federal contract. Be specific and cite the clause or section number from the text for every point. This is a checklist for the company and its lawyer, not legal advice.
Check:
1. What it is: teaming agreement (pre-award, cooperation on a bid), subcontract (post-award), joint venture, GSA Contractor Team Arrangement, or mentor-protégé agreement; and whether that matches how it is written (for example a teaming agreement that never commits to a subcontract on award).
2. Coverage of each item: ${JSON.stringify(CHECKLIST)}. For each, present (cite) or missing.
3. Vague catch-alls: blanket flow-down by reference ("assumes all obligations the contractor has to the government/owner"), undefined "applicable clauses", references to prime contract documents the sub has not seen. Ask for the specific clause list instead.
4. Risk shifting that is not mandatory or not relevant to this work; flow-downs that should be there for this kind of work (for IT: FAR 52.204-21, DFARS 252.204-7012/7019/7020, 52.204-23/25, 52.222-35/37/50, 52.219-8/9 as applicable).
5. Notice periods: the sub's notice deadlines must be shorter than the prime's to the government (for example 7 to 10 days when the prime has 14).
6. Termination for convenience: the sub should be terminable for convenience only when the government terminates the prime, with settlement costs recoverable.
7. Disputes: since the sub cannot sue the government, is there a sponsored-claim (pass-through) clause, cooperation duties, payment during disputes, False Claims Act and certification allocation.
8. Payment terms and whether pay-if-paid shifts government nonpayment to the sub.
COMPANY PROFILE: ${fit('agreements', profile, 8000)}
AGREEMENT TEXT: ${fit('agreements:text', text, 160000)}
Return JSON: {"kind":"teaming|subcontract|jv|cta|mentor-protege|other","summary":"two sentences","coverage":[{"item":"","status":"present|partial|missing","where":"clause ref or empty","note":""}],"issues":[{"severity":"high|medium|low","clause":"ref","issue":"","ask":"the specific change to request"}],"flowdowns":{"present":["clause numbers"],"missingForThisWork":[""],"catchalls":["quoted vague language with ref"]},"questions":["questions to ask the other party before signing"]}`, 9000);
  await db.audit(ws, 'agreement-review', `${role} review: ${r.kind || '?'}, ${(r.issues || []).filter((i: any) => i.severity === 'high').length} high issues`);
  return { ...r, role, at: new Date().toISOString() };
}
