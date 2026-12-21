/* Golden State APEX: the APEX Accelerator for Kern, San Luis Obispo, Santa Barbara and Ventura counties.
   Each of its four services is shown next to what CloudGovSI prepares for it, so a client walks into
   counseling with the work ready. Nothing here signs up or sends anything for the client. */
(() => {
const C = window.CGS; const { S, $, esc } = C;
const GS = {
  center: 'Golden State APEX', centerUrl: 'https://goldenstateapex.com/', signupUrl: 'https://goldenstateapex.ecenterdirect.com/signup',
  contactsUrl: 'https://goldenstateapex.com/small-business-government-contracting-services/',
  events: 'https://goldenstateapex.com/free-events-for-contractors/', calendar: 'https://goldenstateapex.com/calendar/',
  area: 'https://goldenstateapex.com/ptac-service-area/', become: 'https://goldenstateapex.com/become-a-government-contractor/',
  resources: 'https://goldenstateapex.com/resources/', newsletter: 'https://lp.constantcontactpages.com/su/oivnIM4',
  phone: '(661) 241-8188', email: 'info@goldenstateapex.com', address: '4130 Ardmore Ave. Ste 100, Bakersfield, California 93309',
  counties: ['Kern', 'San Luis Obispo', 'Santa Barbara', 'Ventura'], locator: 'https://www.apexaccelerators.us/',
};
const U = { apex: null, plan: null, msg: '', err: '' };
// Golden State APEX's resources page, each paired with what CloudGovSI already does with it.
const RES = [
  ['Registrations', [
    ['SAM.gov', 'https://sam.gov/content/home', 'Scanned every morning; your registration status is checked in readiness.', 'discover'],
    ['Login.gov', 'https://www.login.gov/', 'Sign-in for SAM.gov and SBA sites. CloudGovSI never signs in for you.'],
    ['NAICS', 'https://www.census.gov/naics/', 'Your codes in the capture profile drive scoring and scans.', 'profile'],
    ['SBA Small Business Size Standard', 'https://www.sba.gov/document/support-table-size-standards', 'Size under each NAICS code is checked when a bid is scored.'],
    ['UNSPSC', 'https://www.unspsc.org/', 'California classifies buys by UNSPSC; add your codes to the capture profile notes for Cal eProcure.', 'profile'],
  ]],
  ['Certifications', [
    ['8(a) Program', 'https://www.sba.gov/federal-contracting/contracting-assistance-programs/8a-business-development-program', 'The APEX tab counts the 8(a) bids on your board it would open.', 'apex'],
    ['HUB Zone', 'https://www.sba.gov/federal-contracting/contracting-assistance-programs/hubzone-program', 'Counted the same way on the APEX tab.', 'apex'],
    ['WOSB', 'https://www.sba.gov/federal-contracting/contracting-assistance-programs/women-owned-small-business-federal-contract-program', 'Counted the same way on the APEX tab.', 'apex'],
    ['Vetcert', 'https://veterans.certify.sba.gov/', 'VOSB and SDVOSB set-asides counted on the APEX tab.', 'apex'],
    ['Caltrans', 'https://dot.ca.gov/work-with-caltrans', 'Caltrans bids and DBE certification. Add a Caltrans bid by link on Discover.', 'discover'],
  ]],
  ['Finding work', [
    ['CaleProcure', 'https://caleprocure.ca.gov/pages/index.aspx', 'California state bids. Add one by link on Discover and it is scored like any other.', 'discover'],
    ['Acquisition Gateway', 'https://acquisitiongateway.gov/', 'Federal forecasts. Add the Acquisition Gateway forecast page to Forecasts, local bids &amp; news to have it read each morning.', 'watch'],
    ['USASpending', 'https://www.usaspending.gov/', 'Read for recompetes, price ranges and subcontractor search.', 'recompetes'],
    ['SBA DSBS', 'https://dsbs.sba.gov/search/dsp_dsbs.cfm', 'Keep your DSBS profile current; primes search it. Find subcontractors uses SAM.gov and award data.', 'subfind'],
    ['GSA Schedules', 'https://www.gsa.gov/buy-through-us/purchasing-programs/multiple-award-schedule', 'Labor-rate benchmarks come from GSA schedule contracts; GSA eBuy RFQs arrive by email.', 'rates'],
    ['California High Speed Rail', 'https://hsr.ca.gov/business-opportunities/', 'Add a rail opportunity by link on Discover.', 'discover'],
  ]],
  ['Cybersecurity', [
    ['CMMC', 'https://dodcio.defense.gov/CMMC/FAQ/', 'Your CMMC target and SPRS score are tracked on the APEX tab.', 'apex'],
    ['Project Spectrum', 'https://www.projectspectrum.io/#/', 'Free DoD cybersecurity readiness tools; log what you complete as a session.'],
  ]],
  ['More free help', [
    ['SBA', 'https://www.sba.gov/', 'Small Business Administration.'],
    ['Central California SBDC Network', 'https://centralcasbdc.com/central-california-sbdc-network-central-california-sbdc', 'Free business advising (finance, planning) alongside APEX counseling.'],
    ['Northern California SBDC Network', 'https://www.norcalsbdc.org/find-your-sbdc/', 'The same for Northern California.'],
  ]],
];
function resCard() {
  return `<div class="cgcard"><h4>Golden State APEX resources <small class="muted">${RES.reduce((n, [, l]) => n + l.length, 0)} links from their resources page, with what CloudGovSI does with each</small></h4>
  <div class="apx-grid">${RES.map(([h, list]) => `<div><b>${esc(h)}</b><ul class="fwul">${list.map(([n, u, what, go]) => `<li><a href="${esc(u)}" target="_blank" rel="noopener">${esc(n)}</a><small class="muted" style="display:block">${esc(what)}${go ? ` <button class="ghost" data-go="${go}" style="padding:0 6px;font-size:12px">Open</button>` : ''}</small></li>`).join('')}</ul></div>`).join('')}</div>
  <p class="muted">From <a href="https://goldenstateapex.com/resources/" target="_blank" rel="noopener">goldenstateapex.com/resources</a>.</p></div>`;
}

const ext = (href, label, cls = 'ghost') => `<a class="btn ${cls}" href="${esc(href)}" target="_blank" rel="noopener">${label}</a>`;
const matches = () => Object.values(S.opps || {}).filter(o => o.scored_at && o.pwin >= C.threshold && !o.requires_subcontracting && (!o.due || o.due >= new Date().toLocaleDateString('en-CA'))).sort((a, b) => b.pwin - a.pwin);
const inArea = () => { const p = S.profile || {}; const t = `${p.address || ''} ${p.county || ''} ${p.state || ''}`; return GS.counties.some(c => new RegExp(`\\b${c}\\b`, 'i').test(t)) ? true : /\b(CA|California)\b/.test(t) ? null : false; };

function csv(rows) {
  const q = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
  return ['Title,Number,Agency,Source,Due,pWin %,Link', ...rows.map(o => [o.title, o.number, o.agency, o.source, o.due, o.pwin, o.url].map(q).join(','))].join('\r\n');
}

function view() {
  const el = $('#gsapex'); if (!el) return;
  if (!U.apex) { el.innerHTML = '<div class="empty">Loading…</div>'; Promise.all([C.api('apex'), C.api('plan').catch(() => ({}))]).then(([a, p]) => { U.apex = a; U.plan = p; view(); }).catch(e => { el.innerHTML = `<div class="banner">${esc(e.message)}</div>`; }); return; }
  const R = U.apex.relationship || {}, A = U.apex.readiness || { score: 0, checks: [] };
  const mine = R.center === GS.center, area = inArea(), m = matches(), inbound = U.plan?.inbound || '';
  const owner = (S.role || '') !== 'viewer';
  el.innerHTML = `${U.err ? `<div class="banner">${esc(U.err)}</div>` : ''}${U.msg ? `<div class="banner ok">${esc(U.msg)}</div>` : ''}
  <div class="cgcard apx-head">
    <div class="apx-ring" style="--p:${A.score}"><b>${A.score}%</b></div>
    <div style="flex:1;min-width:240px"><h4 style="margin:0 0 4px">Golden State APEX <small class="muted">· ${mine ? 'your center' : 'not set as your center yet'}</small></h4>
      <p class="muted" style="margin:0 0 8px">Free, DoD-funded counseling for businesses of every industry in ${GS.counties.slice(0, 3).join(', ')} and ${GS.counties[3]} counties, California. ${esc(GS.address)} · ${esc(GS.phone)} · ${esc(GS.email)}</p>
      <div class="bar" style="margin:0">${ext(GS.signupUrl, mine && R.status && R.status !== 'not_registered' ? 'Schedule a one-on-one' : 'Sign up (free)', 'pri')}${!mine && owner ? '<button class="ghost" id="gsMine">Make Golden State APEX my center</button>' : ''}${ext(GS.events, 'Free events')}${ext(GS.newsletter, 'Newsletter')}<button class="ghost" data-go="apex">Full APEX record</button></div></div>
  </div>
  ${area === false ? `<div class="banner">Your capture profile address isn't in ${GS.counties.slice(0, 3).join(', ')} or ${GS.counties[3]} County. Golden State APEX serves those counties only; use the ${`<a href="${GS.locator}" target="_blank" rel="noopener">APEX Accelerators locator</a>`} to find yours.</div>` : area === null ? `<p class="muted">Golden State APEX serves ${GS.counties.join(', ')} counties. Add your county to the capture profile address to confirm. <a href="${GS.area}" target="_blank" rel="noopener">Service area</a></p>` : ''}
  <div class="apx-grid">
    <div class="cgcard"><h4>One-on-one counseling <small class="muted">action plan, certifications, RFP/RFQ review, post-award</small></h4>
      <p>Take the counselor brief to every session: your profile, readiness, open bids and questions on one page. For an RFP or RFQ review, open the bid in Requirements first so the counselor sees every requirement and the compliance matrix.</p>
      <ul class="apx-checks">${A.checks.slice(0, 6).map(c => `<li><span class="m ${c.status}">${c.status === 'pass' ? '✓' : c.status === 'warn' ? '!' : '✗'}</span><div><b>${esc(c.name)}</b><small>${esc(c.fix || c.detail)}</small></div></li>`).join('')}</ul>
      <div class="bar"><button class="pri" id="gsBrief">Counselor brief</button><button class="ghost" data-go="contract">Requirements</button>${ext(GS.signupUrl, 'Book a session')}</div></div>
    <div class="cgcard"><h4>Custom bid matching <small class="muted">daily notices, free to clients</small></h4>
      <p>Ask your specialist to send the daily bid-match notices to your CloudGovSI bid address. Each notice is read onto the board and scored for winning as prime, next to SAM.gov, NJSTART and Grants.gov.</p>
      ${inbound ? `<div class="st">Bid address: <b>${esc(inbound)}</b> <button class="ghost copy" data-copytext="${esc(inbound)}">Copy</button></div>` : ''}
      <p class="muted">${m.length} current match${m.length === 1 ? '' : 'es'} at ${C.threshold}%+ as prime. Share them so your specialist can tune your profile. California bids from Cal eProcure can be added one at a time by link on Discover.</p>
      <div class="bar"><button class="ghost" id="gsCsv" ${m.length ? '' : 'disabled'}>Download my matches (CSV)</button><button class="ghost" data-go="discover">Discover</button></div></div>
    <div class="cgcard"><h4>Group training &amp; outreach events <small class="muted">free webinars and matchmaking</small></h4>
      <p>Federal Contracting 101, How to do Business with California, and networking with prime contractors, agency small business liaisons and procurement officers. Log each one you attend so it shows in your history and the counselor brief.</p>
      <div class="bar">${ext(GS.events, 'Upcoming events', 'pri')}${ext(GS.calendar, 'Calendar')}${ext(GS.become, 'Become a government contractor')}${ext(GS.resources, 'Resources')}</div></div>
    <div class="cgcard"><h4>Marketing support <small class="muted">capability statement, web, social and print</small></h4>
      <p>Draft a one-page capability statement from your profile, then ask your specialist to review it. Tailor it to the agency you're targeting; anything missing is listed on the draft, not invented.</p>
      <input id="gsCapAgency" placeholder="Tailor to an agency (optional), e.g. Naval Base Ventura County" style="width:100%;margin-bottom:8px"><div class="bar"><button class="pri" id="gsCap">Draft capability statement</button></div></div>
  </div>
  ${resCard()}
  <div class="cgcard"><h4>Log a Golden State APEX session or event</h4>
    <div class="bar"><select id="gsKind" style="width:auto"><option value="counseling">Counseling session</option><option value="proposal_review">Proposal review</option><option value="bid_match">Bid match</option><option value="registration">Registration help</option><option value="training">Training</option><option value="event">Event or matchmaking</option></select><input id="gsDay" type="date" value="${new Date().toLocaleDateString('en-CA')}" style="width:auto"><input id="gsTopic" placeholder="What it was about" style="flex:2"><button class="pri" id="gsLog">Log it</button></div>
    <p class="muted">Entries go to the same history as the APEX Accelerator tab.</p></div>
  <p class="muted">Details from <a href="${GS.contactsUrl}" target="_blank" rel="noopener">goldenstateapex.com</a>. CloudGovSI doesn't sign you up or contact the center for you.</p>`;
}

async function click(e) {
  const t = e.target, act = async (fn, msg) => { U.err = ''; U.msg = ''; try { await fn(); U.msg = msg; U.apex = null; } catch (err) { U.err = err.message; } view(); };
  if (t.id === 'gsMine') { await act(() => C.api('apex', 'PUT', { center: GS.center, centerUrl: GS.centerUrl, signupUrl: GS.signupUrl, contactsUrl: GS.contactsUrl }), 'Golden State APEX is now your center.'); return true; }
  if (t.id === 'gsBrief') { C.download('apexbrief', 'golden-state-apex-brief.html').catch(err => { U.err = err.message; view(); }); return true; }
  if (t.id === 'gsCap') { t.disabled = true; C.download('capability?agency=' + encodeURIComponent($('#gsCapAgency').value || ''), 'capability-statement.html').catch(err => { U.err = err.message; view(); }).finally(() => { t.disabled = false; }); return true; }
  if (t.id === 'gsCsv') { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv(matches())], { type: 'text/csv' })); a.download = 'cloudgovsi-matches-for-golden-state-apex.csv'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); return true; }
  if (t.id === 'gsLog') { const topic = $('#gsTopic').value.trim(); if (!topic) { U.err = 'Say what the session was about.'; view(); return true; } await act(() => C.api('apex', 'POST', { kind: $('#gsKind').value, day: $('#gsDay').value, topic: 'Golden State APEX: ' + topic }), 'Logged.'); return true; }
  return false;
}

const X = window.CGSX || {};
window.CGSX = {
  ...X,
  titles: { ...(X.titles || {}), gsapex: ['Golden State APEX', 'Free government contracting help for Kern, San Luis Obispo, Santa Barbara and Ventura counties, with CloudGovSI ready for each service.'] },
  render(w) { X.render?.(w); if (w === 'gsapex') { U.apex = null; view(); } },
  async click(e) { if (S.view === 'gsapex' && await click(e)) return true; return X.click ? X.click(e) : false; },
};
})();
