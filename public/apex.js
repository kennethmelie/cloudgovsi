/* APEX Accelerator: the company's relationship with its DoD-funded counseling center, a readiness check
   against the program's goals, the engagement log, the counselor brief and the award report. */
(() => {
const C = window.CGS; const { S, $, esc } = C;
const U = { d: null, msg: '', err: '', edit: false };
const MARK = { pass: '✓', warn: '!', fail: '✗' };
const KIND = { counseling: 'Counseling session', proposal_review: 'Proposal review', bid_match: 'Bid match', registration: 'Registration help', training: 'Training', event: 'Event or matchmaking', sblo_referral: 'Referral to a prime\'s Small Business Liaison Officer (SBLO)', award_report: 'Award reported', other: 'Other' };
const STATUS = { not_registered: 'Not signed up yet', signed_up: 'Signed up, waiting for a counselor', assigned: 'Counselor assigned', active: 'Working with a counselor' };
const v = (o, k) => esc(o?.[k] ?? '');

const download = (path, name) => C.download(path, name);

function view() {
  const el = $('#apex'); if (!el) return;
  if (!U.d) { el.innerHTML = '<div class="empty">Loading…</div>'; C.api('apex').then(d => { U.d = d; view(); }).catch(e => { el.innerHTML = `<div class="banner">${esc(e.message)}</div>`; }); return; }
  const D = U.d, R = D.relationship || {}, A = D.readiness, P = D.program;
  const signed = R.status && R.status !== 'not_registered';
  el.innerHTML = `${U.err ? `<div class="banner">${esc(U.err)}</div>` : ''}${U.msg ? `<div class="banner ok">${esc(U.msg)}</div>` : ''}
  <div class="cgcard apx-head">
    <div class="apx-ring" style="--p:${A.score}"><b>${A.score}%</b></div>
    <div style="flex:1;min-width:220px"><h4 style="margin:0 0 4px">${esc(R.center || 'Find your APEX Accelerator')} <small class="muted">· ${esc(STATUS[R.status || 'not_registered'])}</small></h4>
      <p class="muted" style="margin:0 0 8px">APEX Accelerators are free, DoD-funded counseling centers for companies selling to government. From April 2024 to March 2025, the ${P.centers} centers took on ${P.newClients.toLocaleString()} new clients and helped clients win ${P.contracts.toLocaleString()} contracts and subcontracts worth ${esc(P.contractValue)}. <a href="${esc(P.source)}" target="_blank" rel="noopener">DoD Office of Small Business Programs</a></p>
      <div class="bar" style="margin:0">${!signed ? `<a class="btn pri" href="${esc(R.signupUrl || P.locator)}" target="_blank" rel="noopener">${R.signupUrl ? 'Sign up with ' + esc(R.center) + ' (free)' : 'Find your center'}</a>` : ''}
        <button class="${signed ? 'pri' : 'ghost'}" id="axBrief">Counselor brief</button><button class="ghost" id="axReport">Award report (CSV)</button><button class="ghost" id="axMetrics">Goals &amp; Metrics record (CSV)</button>${R.contactsUrl ? `<a class="btn ghost" href="${esc(R.contactsUrl)}" target="_blank" rel="noopener">Center contacts</a>` : ''}<button class="ghost" id="axEdit">${U.edit ? 'Close details' : 'Edit details'}</button></div></div>
  </div>
  ${U.edit ? editForm(D) : ''}
  <div class="apx-grid">
    <div class="cgcard"><h4>Readiness against DoD's ${esc(P.version)} <small class="muted">${A.checks.filter(c => c.status === 'pass').length} of ${A.checks.length} done · <b>${esc(A.category)}</b></small></h4>
      <ul class="apx-checks">${A.checks.map(c => `<li><span class="m ${c.status}" aria-label="${c.status}">${MARK[c.status]}</span><div><b>${esc(c.name)}</b>${c.metric ? ` <span class="apx-metric" title="${esc(c.goal)}">${esc(c.metric)}</span>` : ''}<small>${esc(c.detail)}</small>${c.fix ? `<small>→ ${esc(c.fix)}${c.link ? ` <a href="${esc(c.link)}" target="_blank" rel="noopener">Open</a>` : ''}</small>` : ''}</div></li>`).join('')}</ul></div>
    <div>
      <div class="cgcard"><h4>Ask your counselor</h4>${D.asks.length ? `<ol class="fwul">${D.asks.map(a => `<li>${esc(a)}</li>`).join('')}</ol>` : '<p class="muted">Nothing open. Bring your next bid for a proposal review.</p>'}<p class="muted">These are on the counselor brief. Invite your counselor as a free adviser seat under Workspace &amp; team so they can read your packages.</p></div>
      <div class="cgcard"><h4>Results to report <small class="muted">centers ask clients to report every award</small></h4>
        <div class="cgrow"><div class="cgk"><b>${D.results.submitted}</b><span>submitted</span></div><div class="cgk"><b>${D.results.won}</b><span>won</span></div><div class="cgk"><b>$${Number(D.results.value).toLocaleString()}</b><span>award value</span></div><div class="cgk"><b>${D.results.sessions}</b><span>sessions</span></div><div class="cgk"><b>${D.results.reviews}</b><span>proposal reviews</span></div></div>
        ${A.checks.find(c => c.id === 'awards')?.status === 'fail' ? '<button class="ghost" id="axReported">I sent the award report: mark awards reported</button>' : ''}</div>
      ${D.upcoming.length ? `<div class="cgcard"><h4>Coming up</h4><ul class="fwul">${D.upcoming.map(u => `<li><b>${esc(u.next_date)}</b> ${esc(u.next_step || u.topic)}</li>`).join('')}</ul></div>` : ''}
    </div>
  </div>
  ${awardsCard(D)}
  ${eventsCard(D)}
  ${certCard(D)}
  ${capCard()}
  ${finCard(D.financing)}
  <div class="cgcard"><h4>Log a session or request</h4>
    <div class="bar"><select id="axKind" style="width:auto">${Object.entries(KIND).filter(([k]) => k !== 'award_report').map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select><input id="axDay" type="date" value="${new Date().toLocaleDateString('en-CA')}" style="width:auto"><input id="axTopic" placeholder="What it was about" style="flex:2"></div>
    <div class="bar"><input id="axNext" placeholder="Next step (optional)" style="flex:2"><input id="axNextDate" type="date" style="width:auto" aria-label="Next step date"><select id="axOpp" style="flex:1"><option value="">Not about one bid</option>${Object.values(S.opps || {}).filter(o => ['qualify', 'write', 'ready', 'submitted'].includes(o.stage)).slice(0, 80).map(o => `<option value="${esc(o.id)}">${esc(String(o.title).slice(0, 60))}</option>`).join('')}</select><button class="pri" id="axLog">Log it</button></div>
    <p class="muted" style="margin:8px 0 4px">What it covered (centers count these for DoD's Goals and Metrics)</p>
    <div class="apx-tags">${Object.entries(D.topics || {}).map(([k, t]) => `<label title="${esc(t.metric)}"><input type="checkbox" class="axTp" value="${k}">${esc(t.label)}</label>`).join('')}</div>
    <textarea id="axNotes" rows="2" placeholder="Notes (optional)" style="margin-top:8px"></textarea></div>
  <div class="cgcard"><h4>History <small class="muted">${D.engagements.length}</small></h4>
    ${D.engagements.length ? `<div class="scroll"><table class="stack"><thead><tr><th>Date</th><th>Kind</th><th>Topic</th><th>Next</th><th></th></tr></thead><tbody>${D.engagements.map(e => `<tr><td data-l="Date" class="nowrap">${esc(e.day)}</td><td data-l="Kind">${esc(KIND[e.kind] || e.kind)}</td><td data-l="Topic" class="nm">${esc(e.topic)}${(e.topics || []).length ? `<small>${e.topics.map(k => esc(D.topics?.[k]?.label || k)).join(' · ')}</small>` : ''}${e.notes ? `<small>${esc(e.notes)}</small>` : ''}</td><td data-l="Next">${e.next_step ? `${esc(e.next_step)}${e.next_date ? ` <small class="muted">${esc(e.next_date)}</small>` : ''}${e.done ? ' ✓' : ''}` : '—'}</td><td class="nowrap">${e.next_step && !e.done ? `<button class="ghost" data-axdone="${e.id}">Done</button> ` : ''}<button class="ghost" data-axdel="${e.id}">Delete</button></td></tr>`).join('')}</tbody></table></div>` : '<p class="muted">Nothing logged yet. Log each counseling session, proposal review and event; it keeps your history in one place and feeds the counselor brief.</p>'}</div>
  <p class="muted">What centers do: ${P.services.map(esc).join(' · ')}. What they ask of clients: ${P.clientDuties.map(esc).join(' · ')}. APEX bid-match emails sent to your workspace bid inbox are read onto the board automatically.</p>`;
}

const LEVEL = { dod: 'Federal, DoD (DIB)', federal: 'Federal, non-DoD (GIB(F))', state: 'State (GIB(S/L))', local: 'Local (GIB(S/L))' };
function awardsCard(D) {
  const aw = D.awards || [];
  if (!aw.length) return '';
  const done = a => a.awardedOn && a.contractNumber && a.contribution;
  const cur = aw.find(a => a.id === U.aw);
  return `<div class="cgcard"><h4>Award details for the report <small class="muted">${aw.filter(done).length} of ${aw.length} complete · what DoD's Goals and Metrics and the center's success stories ask for</small></h4>
  <div class="scroll"><table class="stack"><thead><tr><th>Award</th><th>Level</th><th>Prime or sub</th><th>Award date</th><th>Contract number</th><th></th></tr></thead><tbody>${aw.map(a => `<tr><td data-l="Award" class="nm">${esc(a.title)}<small>${esc(a.agency || '')}${a.amount ? ' · $' + Number(a.amount).toLocaleString() : ''}</small></td><td data-l="Level">${esc(LEVEL[a.level] || '')}</td><td data-l="Prime or sub">${a.role === 'sub' ? 'Subcontract' + (a.prime ? ' to ' + esc(a.prime) : '') : 'Prime'}</td><td data-l="Award date" class="nowrap">${esc(a.awardedOn || '—')}</td><td data-l="Contract">${esc(a.contractNumber || '—')}</td><td class="nowrap"><button class="ghost" data-axaw="${esc(a.id)}">${done(a) ? 'Edit' : 'Complete'}</button></td></tr>`).join('')}</tbody></table></div>
  ${cur ? `<div class="apx-grid" style="margin-top:10px">
    <label>Prime or subcontract<select id="awRole"><option value="prime">Prime contract</option><option value="sub" ${cur.role === 'sub' ? 'selected' : ''}>Subcontract</option></select></label>
    <label>Prime contractor (if subcontract)<input id="awPrime" value="${v(cur, 'prime')}"></label>
    <label>Buyer level<select id="awLevel">${Object.entries(LEVEL).map(([k, l]) => `<option value="${k}" ${cur.level === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
    <label>Award date<input id="awDate" type="date" value="${v(cur, 'awardedOn')}"></label>
    <label>Contract or award number<input id="awNum" value="${v(cur, 'contractNumber')}"></label>
    <label>Contracting agency point of contact<input id="awCo" value="${v(cur, 'coName')}"></label>
    <label>Point of contact phone<input id="awCoP" value="${v(cur, 'coPhone')}"></label>
    <label>Jobs created or retained<input id="awJobs" type="number" min="0" value="${v(cur, 'jobs')}"></label>
  </div>
  <label style="display:block;margin-top:8px">The issue: what the company needed<textarea id="awIssue" rows="2">${v(cur, 'issue')}</textarea></label>
  <label style="display:block;margin-top:8px">The center's contribution and the tangible result<textarea id="awHelp" rows="2">${v(cur, 'contribution')}</textarea></label>
  <div class="bar" style="margin-top:8px"><button class="pri" id="awSave" data-id="${esc(cur.id)}">Save award details</button><button class="ghost" data-axaw="">Close</button></div>` : ''}
  <p class="muted">These fill the award report (CSV). Centers count awards to 8(a), HUBZone, SDVOSB and WOSB clients (items 2.1-2.4) and keep success stories with the buyer's contact, contract number, value and what the center did.</p></div>`;
}

function eventsCard(D) {
  const ev = D.events || [];
  return `<div class="cgcard"><h4>Upcoming training at ${esc(D.relationship?.center || 'your center')} <small class="muted">free; read from the center's event calendar each day</small></h4>
  ${ev.length ? `<div class="scroll"><table class="stack"><thead><tr><th>Date</th><th>Session</th><th>Register by</th><th></th></tr></thead><tbody>${ev.map(e => `<tr><td data-l="Date" class="nowrap">${esc(e.date)}<small class="muted"> ${esc(e.time || '')}</small></td><td data-l="Session" class="nm">${esc(e.title)}<small>${esc(e.topics || '')}</small></td><td data-l="Register by" class="nowrap">${esc(e.deadline || '')}</td><td class="nowrap"><a class="btn ghost" href="${esc(e.url)}" target="_blank" rel="noopener">Sign up</a> <button class="ghost" data-axplan="${esc(e.id)}">Add to my log</button></td></tr>`).join('')}</tbody></table></div>` : '<p class="muted">No upcoming events found yet.</p>'}
  <div class="bar"><button class="ghost" id="axEvents">Check the calendar now</button></div></div>`;
}

function certCard(D) {
  const C2 = D.certifications, N = D.nj; if (!C2 || !N) return '';
  return `<div class="apx-grid"><div class="cgcard"><h4>SBA certifications (MySBA Certifications) <small class="muted">${C2.smallBusinessSetAsides} small business set-asides open to you now</small></h4>
    <div class="scroll"><table class="stack"><thead><tr><th>Certification</th><th>Bids on your board it opens</th><th>Who qualifies</th></tr></thead><tbody>${C2.certs.map(c => `<tr><td data-l="Certification" class="nm"><a href="${esc(c.link)}" target="_blank" rel="noopener">${esc(c.name)}</a>${c.held ? ' ✓' : ''}<small>${esc(c.gives)}</small></td><td data-l="Bids"><b>${c.bids}</b></td><td data-l="Who qualifies"><small>${esc(c.who)}</small></td></tr>`).join('')}</tbody></table></div>
    <p class="muted">Eligibility is decided by SBA on certify.sba.gov; ask your counselor which ones fit before applying.</p></div>
  <div class="cgcard"><h4>New Jersey state contracting <small class="muted">${N.done} of ${N.steps.length} ready · ${N.njBids} NJSTART bids tracked</small></h4>
    <ul class="apx-checks">${N.steps.map(x => `<li><span class="m ${x.done ? 'pass' : 'warn'}">${x.done ? '✓' : '!'}</span><div><a href="${esc(x.link)}" target="_blank" rel="noopener">${esc(x.name)}</a></div></li>`).join('')}</ul></div></div>`;
}

function capCard() {
  return `<div class="cgcard"><h4>Capability statement <small class="muted">one page, written from your profile and documents</small></h4>
  <div class="bar"><input id="axCapAgency" placeholder="Tailor to an agency (optional), e.g. Department of Veterans Affairs" style="flex:2"><button class="pri" id="axCap">Draft capability statement</button></div>
  <p class="muted">Opens a printable page: save it as PDF, then upload it to the vault's capability statement slot. Anything missing (past performance, proof for a differentiator) is listed on the draft, not invented.</p></div>`;
}

function finCard(F) {
  if (!F) return '';
  const usd = n => '$' + Number(n).toLocaleString();
  return `<div class="cgcard"><h4>Money to perform an award <small class="muted">government pays 30 or more days after an accepted invoice</small></h4>
  ${F.bids.length ? `<div class="scroll"><table class="stack"><thead><tr><th>Bid</th><th>Value</th><th>Cash to start (about 15%)</th><th>Starting point</th></tr></thead><tbody>${F.bids.map(b => `<tr><td data-l="Bid" class="nm">${esc(b.title)}<small>${esc(b.stage)}</small></td><td data-l="Value">${usd(b.value)}</td><td data-l="Cash to start">${usd(b.plan.need)}</td><td data-l="Starting point"><a href="${esc(b.plan.product.url)}" target="_blank" rel="noopener">${esc(b.plan.product.lender + ' ' + b.plan.product.name)}</a></td></tr>`).join('')}</tbody></table></div>` : '<p class="muted">Bids that are ready, submitted or won with a dollar value show here with the cash they would need up front.</p>'}
  <div class="scroll"><table class="stack"><thead><tr><th>Lender and product</th><th>Amount</th><th>Terms</th><th>Good for</th></tr></thead><tbody>${F.products.map(p => `<tr><td data-l="Product" class="nm"><a href="${esc(p.url)}" target="_blank" rel="noopener">${esc(p.lender + ' ' + p.name)}</a></td><td data-l="Amount">${esc(p.amount)}</td><td data-l="Terms">${esc(p.terms)}</td><td data-l="Good for">${esc(p.fit)}</td></tr>`).join('')}</tbody></table></div>
  <div class="bar" style="margin-top:8px"><a class="btn pri" href="${esc(F.links.prequal)}" target="_blank" rel="noopener">UCEDC pre-qualification</a><a class="btn ghost" href="${esc(F.links.checklist)}" target="_blank" rel="noopener">Loan checklist</a><a class="btn ghost" href="${esc(F.links.calculator)}" target="_blank" rel="noopener">Payment calculator</a></div>
  <p class="muted">Above about $500K up front, an SBA CAPLines contract line through your bank fits better. UCEDC is a nonprofit lender for New Jersey, New York City and parts of New York and Pennsylvania, and runs the APEX Accelerator for Union County. Amounts and rates are from ucedc.com and can change; the lender decides. Keep the last two years of financial statements in the vault (GSA financials slot); the lender will also ask for tax returns.</p></div>`;
}

function editForm(D) {
  const R = D.relationship || {};
  return `<div class="cgcard"><h4>Your center and compliance details</h4>
  <div class="apx-grid">
    <label>Center<input id="axCenter" value="${v(R, 'center')}" placeholder="e.g. NJIT APEX Accelerator"></label>
    <label>Status<select id="axStatus">${D.statuses.map(s => `<option value="${s}" ${R.status === s ? 'selected' : ''}>${STATUS[s]}</option>`).join('')}</select></label>
    <label>Center sign-up link<input id="axSignup" value="${v(R, 'signupUrl')}" placeholder="https://"></label>
    <label>Client ID (from the center)<input id="axClient" value="${v(R, 'clientId')}"></label>
    <label>Counselor name<input id="axCName" value="${v(R, 'counselorName')}"></label>
    <label>Counselor email<input id="axCEmail" type="email" value="${v(R, 'counselorEmail')}"></label>
    <label>Ownership reviewed on (FOCI)<input id="axFoci" type="date" value="${v(R, 'fociAttestedOn')}"></label>
    <label class="chk" style="align-self:end"><input type="checkbox" id="axForeign" ${R.foreignOwnership ? 'checked' : ''}> Any foreign owner, investor, lender or board seat</label>
    <label>NIST SP 800-171 score in SPRS (−203 to 110)<input id="axSprs" type="number" min="-203" max="110" value="${v(R, 'sprsScore')}"></label>
    <label>Score posted on<input id="axSprsDate" type="date" value="${v(R, 'sprsDate')}"></label>
    <label>Mentor-Protégé agreement (DoD or SBA, mentor name)<input id="axMpp" value="${v(R, 'mpp')}" placeholder="None"></label>
    <label>CMMC target<select id="axCmmc">${['', 'Level 1 (self-assessment)', 'Level 2 (self-assessment)', 'Level 2 (C3PAO certification)', 'Level 3'].map(x => `<option ${R.cmmcTarget === x ? 'selected' : ''} value="${esc(x)}">${x || 'Not chosen'}</option>`).join('')}</select></label>
  </div>
  <div class="apx-tags" style="margin-top:10px">
    <label><input type="checkbox" id="axF21" ${R.far52204_21 ? 'checked' : ''}>FAR 52.204-21 basic safeguarding implemented (Goal 4)</label>
  </div>
  <p class="muted" style="margin:12px 0 6px">SBA certifications (Goal 2, items 2.1-2.4): the date each was granted, blank if not certified</p>
  <div class="apx-grid">${(D.certKeys || []).map(c => `<label>${esc(c.name)} certified on<input type="date" class="axCd" data-k="${c.k}" value="${esc(R.certDates?.[c.k] || '')}"></label>`).join('')}</div>
  <p class="muted" style="margin:12px 0 6px">Goal 7 data collection points (${esc(D.program.version)}, Appendix II; * required)</p>
  <div class="apx-grid">
    <label>Meeting date with the center *<input id="axG7" type="date" value="${v(R, 'goal7MeetingOn')}"></label>
    <label>Point of contact name *<input id="axPocN" value="${v(R, 'pocName')}"></label>
    <label>Point of contact email *<input id="axPocE" type="email" value="${v(R, 'pocEmail')}"></label>
    <label>Phone number<input id="axPhone" value="${v(R, 'phone')}"></label>
    <label>Number of employees<input id="axEmp" type="number" min="0" value="${v(R, 'employees')}"></label>
    <label>Website<input id="axWeb" value="${v(R, 'website')}" placeholder="https://"></label>
    <label class="chk" style="align-self:end"><input type="checkbox" id="axIP" ${R.ownIP ? 'checked' : ''}> We own the intellectual property in what we sell</label>
    <label class="chk" style="align-self:end"><input type="checkbox" id="axIPF" ${R.ipForeignLicense ? 'checked' : ''}> We license that technology to a foreign national or entity</label>
    <label>If not ours, who owns the IP<input id="axIPO" value="${v(R, 'ipOwner')}"></label>
    <label class="chk" style="align-self:end"><input type="checkbox" id="axCom" ${R.commercial ? 'checked' : ''}> Commercially available today</label>
    <label>Annual production capacity (if commercial)<input id="axCap2" value="${v(R, 'productionCapacity')}" placeholder="e.g. 50 enterprise deployments a year"></label>
    <label>Technology Readiness Level (if not commercial)<select id="axTrl">${(D.trl || []).map((t, i) => `<option value="${i}" ${Number(R.trl || 0) === i ? 'selected' : ''}>${esc(t || 'Not set')}</option>`).join('')}</select></label>
  </div>
  <p class="muted" style="margin:12px 0 6px">Key technology areas of critical and emerging technologies your work supports (Appendix III) *</p>
  <div class="apx-tags">${D.criticalTech.map(t => `<label><input type="checkbox" class="axCt" value="${esc(t)}" ${(R.criticalTech || []).includes(t) ? 'checked' : ''}>${esc(t)}</label>`).join('')}</div>
  <div class="bar" style="margin-top:10px"><button class="pri" id="axSave">Save</button></div></div>`;
}

async function click(e) {
  const t = e.target;
  const act = async (fn, ok) => { try { await fn(); U.msg = ok; U.err = ''; } catch (err) { U.err = err.message; U.msg = ''; } U.d = null; view(); };
  if (t.id === 'axCap') { t.disabled = true; t.textContent = 'Drafting…'; download('capability?agency=' + encodeURIComponent($('#axCapAgency').value || ''), 'capability-statement.html').catch(err => { U.err = err.message; view(); }).finally(() => { t.disabled = false; t.textContent = 'Draft capability statement'; }); return true; }
  if (t.id === 'axEvents') { t.disabled = true; await act(() => C.api('apexevents', 'POST'), 'Calendar checked.'); return true; }
  const pl = t.closest('[data-axplan]'); if (pl) { const e = (U.d.events || []).find(x => x.id === pl.dataset.axplan); if (e) await act(() => C.api('apex', 'POST', { kind: 'training', topic: e.title, next_step: 'Attend (signed up on the center calendar)', next_date: e.date, notes: [e.time, e.url].filter(Boolean).join(' · ') }), 'Added to your log with the date.'); return true; }
  if (t.id === 'axEdit') { U.edit = !U.edit; view(); return true; }
  const aw = t.closest('[data-axaw]'); if (aw) { U.aw = aw.dataset.axaw || null; view(); return true; }
  if (t.id === 'awSave') { t.disabled = true; const id = t.dataset.id; await act(() => C.api('apex', 'PUT', { award: { id, role: $('#awRole').value, prime: $('#awPrime').value, level: $('#awLevel').value, awardedOn: $('#awDate').value, contractNumber: $('#awNum').value, coName: $('#awCo').value, coPhone: $('#awCoP').value, jobs: $('#awJobs').value, issue: $('#awIssue').value, contribution: $('#awHelp').value } }), 'Award details saved.'); U.aw = null; view(); return true; }
  if (t.id === 'axBrief') { download('apexbrief', 'apex-brief.html').catch(err => { U.err = err.message; view(); }); return true; }
  if (t.id === 'axMetrics') { download('apexmetrics', 'apex-goals-metrics-record.csv').catch(err => { U.err = err.message; view(); }); return true; }
  if (t.id === 'axReport') { download('apexreport', 'apex-award-report.csv').catch(err => { U.err = err.message; view(); }); return true; }
  if (t.id === 'axSave') {
    t.disabled = true;
    await act(() => C.api('apex', 'PUT', { center: $('#axCenter').value, status: $('#axStatus').value, signupUrl: $('#axSignup').value, clientId: $('#axClient').value, counselorName: $('#axCName').value, counselorEmail: $('#axCEmail').value, fociAttestedOn: $('#axFoci').value, foreignOwnership: $('#axForeign').checked, sprsScore: $('#axSprs').value, sprsDate: $('#axSprsDate').value, cmmcTarget: $('#axCmmc').value, mpp: $('#axMpp').value, far52204_21: $('#axF21').checked, goal7MeetingOn: $('#axG7').value, pocName: $('#axPocN').value, pocEmail: $('#axPocE').value, phone: $('#axPhone').value, certDates: Object.fromEntries([...document.querySelectorAll('.axCd')].map(x => [x.dataset.k, x.value])), employees: $('#axEmp').value, website: $('#axWeb').value, ownIP: $('#axIP').checked, ipForeignLicense: $('#axIPF').checked, ipOwner: $('#axIPO').value, commercial: $('#axCom').checked, productionCapacity: $('#axCap2').value, trl: $('#axTrl').value, criticalTech: [...document.querySelectorAll('.axCt:checked')].map(x => x.value) }), 'Saved.');
    U.edit = false; view(); return true;
  }
  if (t.id === 'axLog') { t.disabled = true; await act(() => C.api('apex', 'POST', { kind: $('#axKind').value, day: $('#axDay').value, topic: $('#axTopic').value, next_step: $('#axNext').value, next_date: $('#axNextDate').value, opportunity_id: $('#axOpp').value, notes: $('#axNotes').value, topics: [...document.querySelectorAll('.axTp:checked')].map(x => x.value) }), 'Logged.'); return true; }
  if (t.id === 'axReported') { t.disabled = true; await act(async () => { const r = await C.api('apexreported', 'POST'); U.msg = `${r.reported} award${r.reported === 1 ? '' : 's'} marked reported.`; }, ''); if (!U.msg) U.msg = 'Done.'; return true; }
  const dn = t.closest('[data-axdone]'); if (dn) { await act(() => C.api('apex/' + dn.dataset.axdone, 'PATCH', { done: true }), 'Marked done.'); return true; }
  const dl = t.closest('[data-axdel]'); if (dl) { if (dl.dataset.sure !== '1') { dl.dataset.sure = '1'; dl.textContent = 'Click again'; return true; } await act(() => C.api('apex/' + dl.dataset.axdel, 'DELETE'), 'Deleted.'); return true; }
  return false;
}

const X = window.CGSX || {};
window.CGSX = {
  ...X,
  titles: { ...(X.titles || {}), apex: ['APEX Accelerator', 'Your free DoD-funded counseling center: readiness, sessions, counselor brief and award reporting.'] },
  render(w) { X.render?.(w); if (w === 'apex') { U.d = null; view(); } },
  async click(e) { if (S.view === 'apex' && await click(e)) return true; return X.click ? X.click(e) : false; },
};
})();
