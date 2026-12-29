import { Opportunity } from './types';
import type { Snapshot } from './sources/browser';
import { fit } from './guard';

export const today = () => new Date().toISOString().slice(0, 10);

export function scorePrompt(profile: unknown, list: Opportunity[]) {
  return `You are the CloudGovSI capture scorer for one company. Today is ${today()}.
COMPANY PROFILE (JSON): ${JSON.stringify(profile)}
OPPORTUNITIES (JSON): ${JSON.stringify(list.map(o => ({ id: o.id, source: o.source, title: o.title, number: o.number, agency: o.agency, due: o.due, naics: o.naics, setAside: o.set_aside, type: o.type, summary: String(o.summary || '').slice(0, 1500) })))}
Score each opportunity's pWin: the probability (0-100) that this company wins it AS THE PRIME CONTRACTOR performing all of the work itself, with NO subcontractors, teaming partners or joint venture.
Build pWin from these points, then apply the caps. Use the full range so better fits clearly rank above worse ones:
- Scope fit, 0-35: how much of the work the company's stated capabilities cover itself.
- NAICS match, 0-10: exact code 10, related code 5, none 0.
- Eligibility, 0-15: full and open, or a set-aside the profile shows it holds, 15; profile silent on size or certifications, 8; requires a status or certification the profile clearly lacks, 0 and setAsideOk false.
- Past performance, 0-15: similar work in the profile 10-15; profile past performance empty or not similar, 4. An empty profile field is unknown, not a failure; name it as a gap.
- Competition and incumbency, 0-10: new requirement or no strong incumbent 7-10; entrenched incumbent or brand-name/OEM product 0-3.
- Size and value, 0-10: within reach of a small firm 8-10; very large or multi-award enterprise vehicle 0-4.
- Time to respond, 0-5: 3+ weeks 5, 1-3 weeks 3, under a week 1.
Caps: requiresSubcontracting = true when the work needs capabilities the company lacks (construction, manufacturing, hardware resale at scale, licensed trades, facilities, bonding, on-site staffing it does not have) or mandatory outside subcontracting it can't meet by self-performing; then pWin at most 40. Past-due or closed: 0. Grants: at most 15 unless for-profit organizations are eligible and the program fits. Sources sought / RFI: score the likely follow-on. Forecast (a planned future buy): score the expected solicitation. Recompete forecasts: score the follow-on against the incumbent.
FAR overhaul (Revolutionary FAR Overhaul class deviations, in force at most agencies in 2026): set-asides on orders under multiple-award contracts are at the contracting officer's discretion; small business size is fixed at base contract award; commercial simplified procedures reach $9M; phased acquisitions let small firms compete in early phases without a full proposal. Credit phased or commercial simplified buys accordingly, and don't assume an order under a multiple-award vehicle is set aside unless the notice says so.
Reasons and gaps must be specific to the opportunity, not generic.
Return a JSON array: [{"id":"...","pwin":0,"requiresSubcontracting":false,"setAsideOk":true,"reasons":["up to 3 short fit reasons"],"gaps":["up to 3 short gaps or risks"]}]`;
}

export function listingsPrompt(snap: Snapshot, source: string) {
  return `Below is text read from the public ${source} website, then the links found on the page. List every open procurement opportunity that actually appears in the text. Never invent one; skip navigation, ads and closed items.
For "url", copy the exact link from LINKS whose text matches that listing (its title or number). Leave it empty if no link matches; never build a link yourself.
Return a JSON array: [{"title":"","number":"solicitation or notice number","agency":"","due":"YYYY-MM-DD or empty","url":"","summary":"one or two sentences from the text","naics":"","setAside":"","type":"RFP/RFQ/IFB/Sources Sought/etc"}]. Empty array if none.
TEXT:
${fit('prompts:text', snap.text, 140000)}
LINKS (text → url):
${snap.links.map(l => l.t + ' → ' + l.h).join('\n').slice(0, 30000)}`;
}

export function requirementsPrompt(o: Opportunity, detail: string, profile: unknown, attached: string[] = []) {
  return `You are a proposal manager. Build the requirement set for this solicitation for the company below, bidding as prime with no subcontractors. Use only what the text states; where the text is silent on something every ${o.source} response normally needs (for example NJ forms for NJSTART, SAM registration and reps & certs for federal), add it with "ref":"Standard for ${o.source}; confirm in solicitation".
OPPORTUNITY: ${JSON.stringify({ title: o.title, number: o.number, agency: o.agency, due: o.due, source: o.source, url: o.url, summary: o.summary, setAside: o.set_aside })}
SOLICITATION TEXT: ${fit('prompts:text', detail, 180000) || '(not available; build from the summary and standard requirements, mark each as confirm)'}
${attached.length ? `ATTACHMENTS READ (PDFs are attached as documents above; Word and Excel files are included in the text): ${attached.join('; ')}. The attachments are the controlling source: take requirements, page limits, evaluation factors, CLINs and forms from them and cite the file and section in "ref".` : ''}
PROFILE: ${JSON.stringify(profile)}
Return JSON: {"overview":{"scope":"","value":"","period":"","place":"","contact":"","questionsDue":"","due":"","method":"how and where to submit","portalUrl":"https link or empty","sow":"the statement of work or objectives in detail: tasks, deliverables, technical environment, standards, staffing, period and CLINs (up to 5000 characters; empty if no statement of work is available)","evaluation":"evaluation factors and their order of importance, or empty","basis":"best value tradeoff|LPTA|other|unknown","instructions":"Section L (or equivalent) proposal structure: volumes, required sections in order, headings and numbering, page limits per volume, font and format rules; empty if none","factors":[{"id":"M.1 or as numbered","name":"","subfactors":[""],"importance":"most|equal|less|unknown","method":"how it is rated, e.g. adjectival, pass/fail, confidence"}],"pageLimits":"page and format limits, or empty","deviations":"any FAR overhaul (RFO) class deviation, renumbered clause or agency deviation the solicitation cites, or empty","phased":"true if the buy is phased (an early phase without a full proposal), else false"},
"contacts":[{"name":"","title":"","email":"","phone":"","role":"Contracting Officer|Contract Specialist|Program contact|Questions contact"}],
"eligibility":[ITEM],"technical":[ITEM],"forms":[ITEM],"pricing":[ITEM],"pastPerformance":[ITEM],"personnel":[ITEM],"submission":[ITEM]}
where ITEM = {"text":"the requirement","mandatory":true,"ref":"section or page, or Standard…","met":"yes|no|unknown judged against the profile"}`;
}

export function draftPrompt(o: Opportunity, overview: unknown, reqs: unknown[], profile: unknown, answers: unknown, existing: unknown[], library: { kind: string; name: string; text: string }[] = []) {
  const rfi = /sources? sought|rfi|request for information|market research/i.test(`${o.type || ''} ${o.title || ''}`);
  return `Fill out the response package for this solicitation as the company below, prime contractor, no subcontractors.
OPPORTUNITY: ${JSON.stringify({ title: o.title, number: o.number, agency: o.agency, due: o.due, source: o.source })}
OVERVIEW: ${JSON.stringify(overview)}
REQUIREMENTS: ${fit('prompts', reqs, 100000)}
PROFILE: ${JSON.stringify(profile)}
ANSWERS THE COMPANY ALREADY GAVE: ${JSON.stringify(answers || {})}
EXISTING DRAFT FIELDS: ${fit('prompts', existing, 60000)}
${rfi ? 'This is a Sources Sought / RFI. Produce the response the notice asks for: company information block (UEI, CAGE, size status, NAICS), answers to each question asked, a capability statement tied to the stated need, relevant past performance, and any recommendation the notice invites. Keep it within any page limit given.' : 'Produce one field per item the response must contain: cover letter, each technical section, each form (with every value you can fill), pricing items, past performance entries, key personnel, certifications, and the submission checklist.'} Write in a plain, direct voice, short sentences.
COMPANY DOCUMENT LIBRARY (prior proposals, past performance, resumes, capability statements; use facts from here, cite the document name in brackets when you rely on it): ${fit('prompts', library, 120000)}
Never invent facts, prices, people, references, contract numbers, dates, insurance, or certifications that are not in the profile or answers. Where a value is missing, leave the gap marked [NEEDED: …] in the value, set needsInput true and write one specific question for the company.
Keep ids stable when an existing field matches.
Return JSON: {"fields":[{"id":"short-slug","section":"Cover|Technical|Forms|Pricing|Past performance|Personnel|Certifications|Checklist","label":"","value":"","needsInput":false,"question":""}]}`;
}
