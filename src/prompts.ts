import { Opportunity } from './types';
import type { Snapshot } from './sources/browser';

export const today = () => new Date().toISOString().slice(0, 10);

export function scorePrompt(profile: unknown, list: Opportunity[]) {
  return `You are the CloudGovSI capture scorer for one company. Today is ${today()}.
COMPANY PROFILE (JSON): ${JSON.stringify(profile)}
OPPORTUNITIES (JSON): ${JSON.stringify(list.map(o => ({ id: o.id, source: o.source, title: o.title, number: o.number, agency: o.agency, due: o.due, naics: o.naics, setAside: o.set_aside, type: o.type, summary: String(o.summary || '').slice(0, 1500) })))}
Score each opportunity's pWin: the probability (0-100) that this company wins it AS THE PRIME CONTRACTOR performing all of the work itself, with NO subcontractors, teaming partners or joint venture.
- requiresSubcontracting = true when the work needs capabilities the company lacks (construction, manufacturing, hardware resale at scale, licensed trades, facilities, bonding, on-site staffing it does not have), or the solicitation mandates subcontracting goals to outside firms that the company cannot meet by self-performing. If true, pWin must be at most 40.
- setAsideOk = false when a set-aside or certification is required that the profile does not show. Unknown status counts as a gap, lowering pWin.
- Past-due or closed opportunities get pWin 0. Sources-sought/RFI notices: score the likely follow-on. Grants: score low unless for-profit organizations are eligible and the program fits; recompete forecasts: score the likely follow-on against the incumbent.
- Weigh NAICS match, scope fit to capabilities, past performance relevance, competition and incumbency signals, size and value, location, and time left. Be conservative; never inflate.
Return a JSON array: [{"id":"...","pwin":0,"requiresSubcontracting":false,"setAsideOk":true,"reasons":["up to 3 short fit reasons"],"gaps":["up to 3 short gaps or risks"]}]`;
}

export function listingsPrompt(snap: Snapshot, source: string) {
  return `Below is text read from the public ${source} website, then the links found on the page. List every open procurement opportunity that actually appears in the text. Never invent one; skip navigation, ads and closed items.
For "url", copy the exact link from LINKS whose text matches that listing (its title or number). Leave it empty if no link matches; never build a link yourself.
Return a JSON array: [{"title":"","number":"solicitation or notice number","agency":"","due":"YYYY-MM-DD or empty","url":"","summary":"one or two sentences from the text","naics":"","setAside":"","type":"RFP/RFQ/IFB/Sources Sought/etc"}]. Empty array if none.
TEXT:
${snap.text.slice(0, 70000)}
LINKS (text → url):
${snap.links.map(l => l.t + ' → ' + l.h).join('\n').slice(0, 30000)}`;
}

export function requirementsPrompt(o: Opportunity, detail: string, profile: unknown) {
  return `You are a proposal manager. Build the requirement set for this solicitation for the company below, bidding as prime with no subcontractors. Use only what the text states; where the text is silent on something every ${o.source} response normally needs (for example NJ forms for NJSTART, SAM registration and reps & certs for federal), add it with "ref":"Standard for ${o.source}; confirm in solicitation".
OPPORTUNITY: ${JSON.stringify({ title: o.title, number: o.number, agency: o.agency, due: o.due, source: o.source, url: o.url, summary: o.summary, setAside: o.set_aside })}
SOLICITATION TEXT: ${detail.slice(0, 90000) || '(not available; build from the summary and standard requirements, mark each as confirm)'}
PROFILE: ${JSON.stringify(profile)}
Return JSON: {"overview":{"scope":"","value":"","period":"","place":"","contact":"","questionsDue":"","due":"","method":"how and where to submit","portalUrl":"https link or empty"},
"contacts":[{"name":"","title":"","email":"","phone":"","role":"Contracting Officer|Contract Specialist|Program contact|Questions contact"}],
"eligibility":[ITEM],"technical":[ITEM],"forms":[ITEM],"pricing":[ITEM],"pastPerformance":[ITEM],"personnel":[ITEM],"submission":[ITEM]}
where ITEM = {"text":"the requirement","mandatory":true,"ref":"section or page, or Standard…","met":"yes|no|unknown judged against the profile"}`;
}

export function draftPrompt(o: Opportunity, overview: unknown, reqs: unknown[], profile: unknown, answers: unknown, existing: unknown[], library: { kind: string; name: string; text: string }[] = []) {
  const rfi = /sources? sought|rfi|request for information|market research/i.test(`${o.type || ''} ${o.title || ''}`);
  return `Fill out the response package for this solicitation as the company below, prime contractor, no subcontractors.
OPPORTUNITY: ${JSON.stringify({ title: o.title, number: o.number, agency: o.agency, due: o.due, source: o.source })}
OVERVIEW: ${JSON.stringify(overview)}
REQUIREMENTS: ${JSON.stringify(reqs).slice(0, 50000)}
PROFILE: ${JSON.stringify(profile)}
ANSWERS THE COMPANY ALREADY GAVE: ${JSON.stringify(answers || {})}
EXISTING DRAFT FIELDS: ${JSON.stringify(existing).slice(0, 30000)}
${rfi ? 'This is a Sources Sought / RFI. Produce the response the notice asks for: company information block (UEI, CAGE, size status, NAICS), answers to each question asked, a capability statement tied to the stated need, relevant past performance, and any recommendation the notice invites. Keep it within any page limit given.' : 'Produce one field per item the response must contain: cover letter, each technical section, each form (with every value you can fill), pricing items, past performance entries, key personnel, certifications, and the submission checklist.'} Write in a plain, direct voice, short sentences.
COMPANY DOCUMENT LIBRARY (prior proposals, past performance, resumes, capability statements; use facts from here, cite the document name in brackets when you rely on it): ${JSON.stringify(library).slice(0, 60000)}
Never invent facts, prices, people, references, contract numbers, dates, insurance, or certifications that are not in the profile or answers. Where a value is missing, leave the gap marked [NEEDED: …] in the value, set needsInput true and write one specific question for the company.
Keep ids stable when an existing field matches.
Return JSON: {"fields":[{"id":"short-slug","section":"Cover|Technical|Forms|Pricing|Past performance|Personnel|Certifications|Checklist","label":"","value":"","needsInput":false,"question":""}]}`;
}
