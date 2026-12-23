/* Best practices: what experienced small contractors do at each stage, each paired with the CloudGovSI
   screen that does it, plus a pre-submit checklist per bid. Ticks are kept in this browser only. */
(() => {
const C = window.CGS; const { S, $, esc } = C;
const STAGES = [
  ['Pick your bids', [
    ['Bid where you can win as prime', 'Match your NAICS codes, skip work that needs a clearance or a set-aside you do not hold, and skip bids due in under 5 days. A few strong bids beat many weak ones.', 'discover', 'Discover (pWin score)'],
    ['Start small', 'Micro-purchases, simplified acquisitions and small business set-asides are the usual first wins. They become the past performance you need for bigger bids.', 'firstwin', 'First Win'],
    ['Answer Sources Sought and RFIs', 'They cost little, put your name in front of the contracting officer early, and can help decide whether a contract is set aside for small business.', 'discover', 'Discover'],
  ]],
  ['Before the solicitation drops', [
    ['Build relationships early', 'Talk to agency small business specialists (OSDBU) and your APEX Accelerator counselor months before an RFP. Once it is out, you can only ask questions in writing.', 'apex', 'APEX Accelerator'],
    ['Watch forecasts and recompetes', 'Acquisition Gateway forecasts and expiring contracts show what is coming 6 to 18 months ahead.', 'recompetes', 'Recompetes'],
    ['Know who you will team with', 'Line up subcontractors or teaming partners before the RFP, not during the response window.', 'subfind', 'Find subcontractors'],
  ]],
  ['Writing the response', [
    ['Build the compliance matrix first', 'List every "shall", page limit, font, format and evaluation factor before you write. Many bids are thrown out for missing one requirement.', 'contract', 'Requirements'],
    ['Follow the evaluation criteria', 'Answer in the government\'s own words and order so the evaluator can score you easily.', 'submit', 'Submission'],
    ['Never claim what you cannot prove', 'Past performance, staff, certifications and clearances must be real. Commercial work and teaching can count as relevant experience when described honestly.', 'profile', 'Capture profile'],
    ['Price to the scope', 'Check what similar contracts sold for on USAspending or FPDS and against GSA labor rates, so your price is not a guess.', 'rates', 'Labor rates'],
    ['Submit at least a day early', 'Portals fail near deadlines.', 'calendar', 'Calendar & tasks'],
  ]],
  ['After you submit', [
    ['Always ask for a debriefing', 'Win or lose, ask in writing right after the award notice. It is the cheapest lesson you will get, and the request window is short.', null, null],
    ['Keep SAM.gov current', 'Renew every year. A lapsed registration means you cannot be awarded.', 'apex', 'Readiness on APEX tab'],
    ['Deliver well on the first award', 'A good CPARS rating opens the next door.', null, null],
  ]],
  ['Subcontracting and teaming', [
    ['Choose partners you can trust', 'Look for honesty, quick plain communication, people who fix problems instead of blaming, and real business systems. Check references before you name a partner on a bid.', 'subbench', 'Sub availability (vetting)'],
    ['Show primes you are ready', 'Primes pick subs who can pass an audit and protect data: accounting that tracks costs by contract, cyber safeguards, an SPRS score, insurance.', 'subcontract', 'Subcontractor → Ready to sub'],
    ['Know which arrangement you are in', 'A teaming agreement comes before award; a subcontract comes after. Joint ventures, GSA team arrangements and mentor-protégé deals each work differently.', 'subcontract', 'Agreement review'],
    ['List the flow-down clauses', 'Mandatory clauses do not pass to a sub by themselves; the prime must write them into the subcontract. Each side should know which ones apply.', 'subcontract', 'Agreement review'],
    ['Refuse vague catch-alls', 'Do not sign "the sub takes on all of the prime\'s obligations". Ask to see the prime contract, or ask for the exact clauses.', 'subcontract', 'Agreement review'],
    ['Cover everything in writing', 'Scope, price, payment, notices, delays, suspensions, termination, changes, disputes, labor, ethics and IP. The sub\'s notice deadlines should be shorter than the prime\'s.', 'subcontract', 'Agreement review'],
    ['Plan for disputes and terminations', 'A sub cannot sue the government, so agree how the prime will carry a sub\'s claim and keep paying. A sub should be terminated for convenience only when the government ends the prime contract.', 'subcontract', 'Agreement review'],
  ]],
];
const CHECK = [
  'Due date and time confirmed (time zone too)',
  'Every "shall" and format rule is in the compliance matrix',
  'All mandatory requirements met (registrations, certifications, insurance)',
  'Response follows the evaluation criteria in order',
  'Every claim of past performance, staff or certification is true and provable',
  'Price checked against similar awards and labor rates',
  'Amendments acknowledged',
  'Required forms signed (SF 1449, reps and certs, pricing sheet)',
  'File names, page limits and file types match the instructions',
  'Submitted at least one day early and receipt confirmed',
  'Calendar reminder set to request a debriefing after award',
];
const RULES = [
  ['Revolutionary FAR Overhaul (Acquisition.gov)', 'https://www.acquisition.gov/far-overhaul'],
  ['SBA Office of Advocacy: proposed FAR rules', 'https://advocacy.sba.gov/2026/06/25/newly-released-federal-acquisition-regulation-proposed-rules/'],
  ['SAM.gov entity registration', 'https://sam.gov/content/entity-registration'],
  ['USAspending award search', 'https://www.usaspending.gov/search'],
];
const key = id => `cgs-bp-${id}`;
const load = id => { try { return JSON.parse(localStorage.getItem(key(id)) || '[]'); } catch { return []; } };
const save = (id, v) => { try { localStorage.setItem(key(id), JSON.stringify(v)); } catch {} };
const U = { opp: '' };
const subTab = t => { window.CGS_SUBTAB = t; };
const today = () => new Date().toLocaleDateString('en-CA');
const open = () => Object.values(S.opps || {}).filter(o => !['nobid', 'lost', 'won', 'submitted'].includes(o.stage) && (!o.due || o.due >= today()) && (o.stage !== 'new' || (o.pwin ?? 0) >= C.threshold)).sort((a, b) => (a.due || '9') < (b.due || '9') ? -1 : 1);

function view() {
  const list = open(); if (U.opp && !S.opps?.[U.opp]) U.opp = '';
  if (!U.opp && list[0]) U.opp = list[0].id;
  const o = S.opps?.[U.opp]; const done = o ? load(o.id) : [];
  const stages = STAGES.map(([h, items], i) => `<div class="cgcard"><h4><span class="muted">${i + 1}.</span> ${esc(h)}</h4><ul class="fwul" style="list-style:none;padding-left:0">${items.map(([t, d, go, lbl]) => `<li style="margin:10px 0"><b>${esc(t)}</b><span class="muted" style="display:block">${esc(d)}</span>${go ? `<button class="ghost" data-go="${go}" style="padding:2px 8px;font-size:12px;margin-top:4px">Open ${esc(lbl)}</button>` : ''}</li>`).join('')}</ul></div>`).join('');
  const check = `<div class="cgcard"><h4>Pre-submit checklist <small class="muted">${o ? `${done.length} of ${CHECK.length} done` : ''}</small></h4>
    ${list.length ? `<label style="display:grid;gap:4px;font-size:13px;color:var(--mute)">Bid<select id="bpOpp">${list.map(x => `<option value="${esc(x.id)}" ${x.id === U.opp ? 'selected' : ''}>${esc((x.due ? x.due + ' · ' : '') + (x.title || 'Untitled'))}</option>`).join('')}</select></label>
    <div style="margin-top:10px">${CHECK.map((c, i) => `<label style="display:flex;gap:8px;align-items:flex-start;justify-content:flex-start;margin:6px 0;font-size:14px;text-align:left"><input type="checkbox" data-bp="${i}" ${done.includes(i) ? 'checked' : ''} style="width:auto;flex:none;margin:3px 0 0"> <span style="text-align:left;flex:1;color:var(--ink,inherit)">${esc(c)}</span></label>`).join('')}</div>
    <div class="bar"><button class="ghost" data-go="contract">Requirements</button><button class="ghost" data-go="submit">Submission</button><button class="ghost" id="bpReset">Clear ticks</button></div>
    <p class="muted" style="font-size:12px">Ticks are saved in this browser only.</p>` : '<div class="empty">No open bids on your board yet. Add one from Discover.<br><br><button class="pri" data-go="discover">Open Discover</button></div>'}</div>`;
  const rules = `<div class="cgcard"><h4>The rules are changing</h4><p class="muted">The FAR is being rewritten in plain language (the Revolutionary FAR Overhaul). Changes started February 1, 2026 and more parts are still being proposed. The small business Rule of Two stays. Read each solicitation's own clauses instead of reusing old templates.</p><ul class="fwul">${RULES.map(([n, u]) => `<li><a href="${esc(u)}" target="_blank" rel="noopener">${esc(n)}</a></li>`).join('')}</ul></div>`;
  $('#practices').innerHTML = `<div class="apx-grid" style="align-items:start"><div style="display:grid;gap:12px;min-width:0">${stages}</div><div style="display:grid;gap:12px;min-width:0">${check}${rules}</div></div>`;
}
async function click(e) {
  const t = e.target;
  const g = t.closest?.('[data-go="subcontract"]'); if (g) subTab(/Ready to sub/.test(g.textContent) ? 'ready' : 'agree');
  if (t.dataset?.bp != null && S.opps?.[U.opp]) { const v = new Set(load(U.opp)); const i = +t.dataset.bp; t.checked ? v.add(i) : v.delete(i); save(U.opp, [...v]); view(); return true; }
  if (t.id === 'bpReset' && U.opp) { save(U.opp, []); view(); return true; }
  return false;
}
document.addEventListener('change', e => { if (e.target.id === 'bpOpp') { U.opp = e.target.value; view(); } });
const X = window.CGSX || {};
window.CGSX = {
  ...X,
  titles: { ...(X.titles || {}), practices: ['Best practices', 'What winning small contractors do at each stage, with the CloudGovSI screen for each, and a pre-submit checklist per bid.'] },
  render(w) { X.render?.(w); if (w === 'practices') view(); },
  async click(e) { if (S.view === 'practices' && await click(e)) return true; return X.click ? X.click(e) : false; },
};
})();
