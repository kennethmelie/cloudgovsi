(() => {
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const STAGES = [['new','New match','#579bfc'],['qualify','Qualifying','#a25ddc'],['write','Writing','#fdab3d'],['ready','Ready to submit','#00c875'],['submitted','Submitted','#037f4c'],['nobid','No bid','#c4c4c4'],['won','Won','#00c875'],['lost','Lost','#df2f4a']];
const SRC = { 'SAM.gov': { c: '#0073ea', desc: 'Federal notices from the public sam.gov search, active only. No login.' }, 'NJSTART': { c: '#00c875', desc: 'New Jersey open bids from the public NJSTART search. No login.' }, 'Public Purchase': { c: '#a25ddc', desc: 'State and local bids from Public Purchase\'s daily bid emails. CloudGovSI never signs in.' }, 'Grants.gov': { c: '#037f4c', desc: 'Federal grants from the public Grants.gov API, forecasted and posted. No login.' }, 'Recompete': { c: '#784bd1', desc: 'Contracts in your NAICS codes ending in 3 to 18 months, from USAspending.gov.' }, 'IonWave': { c: '#ff642e', desc: 'Bid notices from agencies on IonWave, such as University of Kansas eBids. CloudGovSI never signs in.' }, 'BidNet Direct': { c: '#225091', desc: 'State and local bid alerts from BidNet Direct. Point your BidNet alert email at the address below.' }, 'Bonfire': { c: '#e2445c', desc: 'Bid alerts from agencies on Bonfire (Euna Procurement). Add the address below as your Bonfire notification email.' }, 'DemandStar': { c: '#00a9ff', desc: 'Bid alerts from DemandStar agencies. Send your DemandStar notifications to the address below.' }, 'OpenGov': { c: '#5559df', desc: 'Bid alerts from agencies on OpenGov Procurement. Follow the agencies there and route the emails here.' }, 'GSA eBuy': { c: '#112e51', desc: 'RFQ notices for your GSA Schedule. Forward eBuy emails to the address below; CloudGovSI never signs in to eBuy.' }, 'NASA SEWP': { c: '#0b3d91', desc: 'SEWP RFQ notices for contract holders and their resellers. Forward them to the address below.' }, 'GovSpend': { c: '#1f6f8b', desc: 'State and local bids from your own GovSpend account, read through the GovSpend API with your key. Each scan uses GovSpend records from your plan, up to the cap you set.' } };
const EMAILED = ['Public Purchase', 'IonWave', 'BidNet Direct', 'Bonfire', 'DemandStar', 'OpenGov', 'GSA eBuy', 'NASA SEWP'];
const TABS = [['overview','Overview'],['eligibility','Eligibility'],['technical','Technical'],['forms','Forms & certifications'],['pricing','Pricing'],['pastPerformance','Past performance'],['personnel','Personnel'],['submission','Submission'],['matrix','Compliance matrix']];
const ST = { met: ['Met','var(--green)'], gap: ['Gap','var(--red)'], open: ['Confirm','var(--orange)'] };
const TITLES = { board: ['Pursuit board','Every opportunity from SAM.gov, NJSTART, Grants.gov, recompetes and the bid alert emails you route here, scored for your company as prime.'], discover: ['Discover','Scan SAM.gov, NJSTART and Grants.gov, route bid alert emails here, or add one solicitation by link or pasted text.'], contract: ['Requirements','Every requirement of the selected contract, by area.'], submit: ['Submission','Claude fills the application and asks you for what only you know.'], profile: ['Capture profile','What Claude knows about the company when it scores and writes.'], ledger: ['Audit ledger','Hash-chained record of every scan, score, draft and submission.'] };

let threshold = 85; try { threshold = +localStorage.getItem('cgsi-pwin') || 85; } catch (e) {}
const S = { opps: {}, req: {}, drafts: {}, profile: null, ledger: [], runs: [], sel: null, view: 'board', tab: 'overview' };
let sb = null, token = '', inbound = '';

async function api(path, method = 'GET', body, again) {
  let wsPick = ''; try { wsPick = localStorage.getItem('cgsi-ws') || ''; } catch (e) {}
  const r = await fetch('/api/' + path, { method, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token, ...(wsPick ? { 'x-workspace': wsPick } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (r.status === 401) { const why = j.error || 'Your session ended.'; await sb.auth.signOut(); showGate(); $('#gateMsg').textContent = why + ' Ask for a new code.'; }
  if (r.status === 403 && j.error === 'not_member' && wsPick && !again) { try { localStorage.removeItem('cgsi-ws'); } catch (e) {} return api(path, method, body, true); }
  if (r.status === 409 && j.error === 'no_workspace') { showOnboard(); throw new Error('Set up your company workspace first.'); }
  if (!r.ok) throw new Error(j.error || 'Request failed');
  return j;
}
function showOnboard() { $('#app').hidden = true; $('#gate').hidden = false; $('#signin').hidden = true; $('#codeForm').hidden = true; $('#onboardForm').hidden = false; }
async function load() {
  const d = await api('state');
  S.opps = {}; d.opportunities.forEach(o => S.opps[o.id] = o);
  S.req = {}; d.requirements.forEach(r => S.req[r.opportunity_id] = { ...r, lazy: true });
  S.drafts = {}; d.drafts.forEach(r => S.drafts[r.opportunity_id] = { ...r, lazy: true });
  S.full = {};
  S.profile = d.profile; S.ledger = d.ledger; S.runs = d.runs;
  Object.assign(S, { tasks: d.tasks || [], notes: d.notes || [], amendments: d.amendments || [], documents: d.documents || [], settings: d.settings || {}, keys: d.keys || [], role: d.role || 'viewer', email: d.email || '', subNotices: d.subNotices || [], primes: d.primes || [] });
  $('#whoEmail').textContent = d.email || '';
  render();
}
async function busy(btn, label, fn) {
  const old = btn.textContent; btn.disabled = true; btn.textContent = label;
  try { await fn(); } catch (e) { note(e.message); } finally { btn.disabled = false; btn.textContent = old; }
}
function note(t) { const n = $('#note'); n.hidden = !t; n.textContent = t || ''; if (t && S.view !== 'board') { const l = $('#scanLog'); if (S.view === 'discover') l.textContent = t; else alertInline(t); } }
function alertInline(t) { const m = $('#reqMsg') || $('#subMsg') || $('#profMsg'); if (m) m.textContent = t; }

const stage = k => STAGES.find(s => s[0] === k) || STAGES[0];
const pcol = p => p >= threshold ? 'var(--green)' : p >= 70 ? 'var(--orange)' : 'var(--red)';
const isMatch = o => o.scored_at && o.pwin >= threshold && !o.requires_subcontracting;
const safeUrl = u => /^https:\/\//.test(u || '') ? u : '';

function renderBoard() {
  if (X().board?.()) return;
  const all = X().filtered ? X().filtered(Object.values(S.opps)) : Object.values(S.opps); const only = $('#onlyMatch').checked;
  const show = all.filter(o => !only || isMatch(o) || ['write','ready','submitted','won'].includes(o.stage));
  $('#ctBoard').textContent = all.filter(isMatch).length || '';
  if (!all.length) { $('#board').innerHTML = '<div class="empty"><b>No opportunities yet.</b><br>Run a scan from Discover, or add a solicitation link.</div>'; return; }
  const row = o => { const s = stage(o.stage); return `<tr class="row" data-id="${esc(o.id)}" style="--gc:${s[2]}"><td data-l="Opportunity" class="nm">${esc(o.title)}<small>${esc(o.number || '')} · ${esc(o.agency || '')}</small></td><td data-l="Source" class="cell"><span class="pill" style="background:${(SRC[o.source] || {}).c || '#c4c4c4'}">${esc(o.source)}</span></td><td data-l="Due" class="nowrap">${esc(o.due || '—')}</td><td data-l="pWin">${o.scored_at ? `<div class="pw"><span><i style="width:${o.pwin}%;background:${pcol(o.pwin)}"></i></span><b>${o.pwin}%</b></div>` : '<span style="color:var(--mute)">Not scored</span>'}</td><td data-l="Prime only" class="cell"><span class="pill" style="background:${!o.scored_at ? '#c4c4c4' : o.requires_subcontracting ? 'var(--red)' : 'var(--green)'}">${!o.scored_at ? '—' : o.requires_subcontracting ? 'Needs subs' : 'Self-perform'}</span></td><td data-l="Status" class="cell"><button class="pill stg" data-id="${esc(o.id)}" style="background:${s[2]}">${s[1]}</button></td></tr>`; };
  let h = '';
  for (const s of STAGES) {
    const g = show.filter(o => (o.stage || 'new') === s[0]).sort((a, b) => (b.pwin || 0) - (a.pwin || 0));
    if (!g.length) continue;
    h += `<div class="group"><h3 class="gh" style="color:${s[2]}">${s[1]}<small>${g.length} item${g.length > 1 ? 's' : ''}</small></h3><div class="scroll"><table class="stack"><thead><tr><th>Opportunity</th><th>Source</th><th>Due</th><th>pWin</th><th>Prime only</th><th>Status</th></tr></thead><tbody>${g.map(row).join('')}</tbody></table></div></div>`;
  }
  const hidden = all.length - show.length;
  $('#board').innerHTML = (h || `<div class="empty"><b>Nothing meets ${threshold}% as prime yet.</b><br>Lower the bar, or scan for more.</div>`) + (hidden ? `<p style="color:var(--mute)">${hidden} more below ${threshold}% or needing subcontractors are hidden.</p>` : '');
}
// GovSpend: parked until the operator switches it on, then each company uses its own key.
function gsCard(s, st) {
  const g = S.gs;
  if (g === undefined) { S.gs = null; api('govspend').then(r => { S.gs = r; renderSources(); }).catch(() => { S.gs = { gate: 'off', allowed: false }; renderSources(); }); }
  const head = `<div class="card" style="--cc:${s.c}"><h3>GovSpend</h3><p>${esc(s.desc)}</p>`;
  if (!g) return head + '<div class="st">Loading…</div></div>';
  if (!g.allowed) return head + '<div class="st"><b>Parked.</b> This source switches on after GovSpend API access is confirmed and the operator approves it.</div></div>';
  const v = g.settings || {};
  const keyLine = g.key ? `Key ending …${esc(g.key.last4 || '')}, saved ${esc(new Date(g.key.setAt).toLocaleDateString())}` : 'No GovSpend API key saved yet';
  const form = !g.owner ? '' : `<label class="st">GovSpend API key<input id="gsKey" type="password" autocomplete="off" placeholder="${g.key ? 'Paste a new key to replace it' : 'Paste your GovSpend API key'}"></label>
    <button class="ghost" id="gsSaveKey">Save key</button>${g.key ? ' <button class="ghost" id="gsTest">Test key</button> <button class="ghost" id="gsDelKey">Remove key</button>' : ''}
    <label class="st">Keywords (comma separated)<input id="gsKw" value="${esc((v.keywords || []).join(', '))}" placeholder="software development, cybersecurity"></label>
    <label class="st">States (two-letter codes, blank for all)<input id="gsStates" value="${esc((v.states || []).join(', '))}" placeholder="NJ, NY, PA"></label>
    <label class="st">Most records per scan<input id="gsMax" type="number" min="10" max="200" value="${esc(v.maxRecords || 50)}"></label>
    <label class="chk"><input id="gsDaily" type="checkbox" ${v.daily !== false ? 'checked' : ''}>Include in the morning scan</label>
    <button class="ghost" id="gsSave">Save search</button>`;
  return head + `<div class="st">${esc(keyLine)}</div><div class="st">${esc(st)}</div>${form}${g.key ? '<button class="ghost scan1" data-s="GovSpend">Scan GovSpend</button>' : ''}</div>`;
}
function renderSources() {
  $('#srcCards').innerHTML = Object.entries(SRC).map(([n, s]) => {
    const r = S.runs.find(x => x.source === n);
    const st = r ? (r.status === 'failed' ? 'Last scan failed: ' + (r.note || '') : r.status === 'running' ? 'Scanning…' : `${r.found ?? 0} read, ${r.new_count ?? 0} new`) + ' · ' + new Date(r.started_at).toLocaleString() : 'Not scanned yet';
    if (n === 'GovSpend') return gsCard(s, st);
    if (n === 'Recompete') return `<div class="card" style="--cc:${s.c}"><h3>Recompetes</h3><p>${esc(s.desc)}</p><button class="ghost" data-go="recompetes">Open recompetes</button></div>`;
    if (EMAILED.includes(n)) {
      const em = r ? (r.status === 'failed' ? 'Last email failed: ' + (r.note || '') : `Last email: ${r.found ?? 0} bids, ${r.new_count ?? 0} new`) + ' · ' + new Date(r.started_at).toLocaleString() : 'No bid email received yet';
      return `<div class="card" style="--cc:${s.c}"><h3>${esc(n)}</h3><p>${esc(s.desc)}</p><div class="st">${esc(em)}</div><div class="st">Bid emails go to <b>${esc(inbound || 'the address in setup')}</b></div>${inbound ? `<button class="ghost copy" data-copytext="${esc(inbound)}">Copy address</button>` : ''}</div>`;
    }
    return `<div class="card" style="--cc:${s.c}"><h3>${esc(n)}</h3><p>${esc(s.desc)}</p><div class="st">${esc(st)}</div><button class="ghost scan1" data-s="${esc(n)}">Scan ${esc(n)}</button></div>`;
  }).join('');
  const codes = (S.profile && S.profile.naics) || ['541511'];
  const box = $('#naicsBox'); if (!box.children.length) box.innerHTML = codes.map(c => `<label class="chk"><input type="checkbox" value="${esc(c)}" checked>${esc(c)}</label>`).join('');
}
const pick = () => '<div class="empty">Pick an opportunity on the board first.</div>';
const pillFor = (x, k) => `<button class="pill rs" data-k="${k}" data-i="${esc(x.id)}" style="background:${ST[x.status][1]}">${ST[x.status][0]}</button>`;
// Requirements and drafts arrive one bid at a time. Returns true while they are still loading.
function needFull(id, el) {
  if (!((S.req[id] || {}).lazy || (S.drafts[id] || {}).lazy)) return false;
  if (el) el.innerHTML = '<div class="empty">Loading…</div>';
  if (!S.full[id]) S.full[id] = api('bidwork/' + encodeURIComponent(id)).then(r => {
    if (r.requirements) S.req[id] = r.requirements; else delete S.req[id];
    if (r.draft) S.drafts[id] = r.draft; else delete S.drafts[id];
    render();
  }).catch(e => { delete S.full[id]; note(e.message); });
  return true;
}
function renderContract() {
  const o = S.opps[S.sel]; if (!o) { $('#contract').innerHTML = pick(); return; }
  if (needFull(o.id, $('#contract'))) return;
  const rq = S.req[o.id] || {}; const ov = rq.overview || {}; const tabs = rq.tabs;
  const verdict = !o.scored_at ? 'Not scored' : o.requires_subcontracting ? 'Needs subcontractors' : o.pwin >= threshold ? 'Bid as prime' : 'Below your bar';
  let h = `<div class="hero"><div><h2>${esc(o.title)}</h2><div class="meta"><span>${esc(o.number || '')}</span><span>${esc(o.agency || '')}</span><span>Due ${esc(o.due || ov.due || '—')}</span><span>${esc(o.source)}</span>${safeUrl(o.url) ? `<a href="${esc(o.url)}" target="_blank" rel="noopener">Open listing</a>` : ''}</div></div><div class="big" style="color:${o.scored_at ? pcol(o.pwin) : 'var(--mute)'}">${o.scored_at ? o.pwin + '%' : '—'}<small>${esc(verdict)}</small></div></div>`;
  h += `<div class="why"><div><h4>Why it fits</h4><ul>${(o.reasons || []).map(r => `<li>${esc(r)}</li>`).join('') || '<li>Score it to see reasons</li>'}</ul></div><div><h4>Gaps and risks</h4><ul>${(o.gaps || []).map(r => `<li>${esc(r)}</li>`).join('') || '<li>None listed</li>'}</ul></div></div>`;
  h += `<div class="bar"><button class="pri" id="exReq">${tabs ? 'Re-read requirements' : 'Extract all requirements'}</button><button class="ghost" data-go="submit">Go to submission</button><span class="grow"></span><span id="reqMsg" style="color:var(--mute)"></span></div>`;
  if (tabs) {
    const cnt = k => k === 'overview' ? '' : k === 'matrix' ? Object.values(tabs).flat().length : (tabs[k] || []).length;
    h += `<div class="tabs" role="tablist">${TABS.map(([k, l]) => `<button class="tab ${S.tab === k ? 'on' : ''}" data-t="${k}" role="tab">${l}<em>${cnt(k)}</em></button>`).join('')}</div>`;
    if (S.tab === 'overview') h += `<div class="grid2">${[['Scope','scope'],['Value','value'],['Period','period'],['Place of performance','place'],['Contact','contact'],['Questions due','questionsDue'],['Response due','due'],['How to submit','method']].map(([l, k]) => `<div class="field"><label>${l}</label><div>${esc(ov[k] || 'Not stated')}</div></div>`).join('')}</div>`;
    else if (S.tab === 'matrix') h += `<div class="scroll"><table class="stack"><thead><tr><th>Requirement</th><th>Area</th><th>Ref</th><th>Mandatory</th><th>Status</th></tr></thead><tbody>${TABS.slice(1, 8).flatMap(([k, l]) => (tabs[k] || []).map(x => `<tr><td data-l="Requirement">${esc(x.text)}</td><td data-l="Area">${l}</td><td data-l="Ref">${esc(x.ref)}</td><td data-l="Mandatory">${x.mandatory ? 'Yes' : 'No'}</td><td data-l="Status" class="cell">${pillFor(x, k)}</td></tr>`)).join('')}</tbody></table></div>`;
    else { const list = tabs[S.tab] || []; h += list.length ? list.map(x => `<div class="req"><div>${esc(x.text)}<small>${x.mandatory ? 'Mandatory · ' : ''}${esc(x.ref)}</small></div>${pillFor(x, S.tab)}</div>`).join('') : '<div class="empty">Nothing listed for this area.</div>'; }
  }
  $('#contract').innerHTML = h;
  X().afterContract?.(o);
}
function renderSubmit() {
  const o = S.opps[S.sel]; if (!o) { $('#submit').innerHTML = pick(); return; }
  if (needFull(o.id, $('#submit'))) return;
  const rq = S.req[o.id]; const d = S.drafts[o.id] || {}; const f = d.fields || []; const need = f.filter(x => x.needsInput);
  const portal = (rq && rq.overview && safeUrl(rq.overview.portalUrl)) || (o.source === 'NJSTART' ? 'https://www.njstart.gov' : o.source === 'Public Purchase' ? 'https://www.publicpurchase.com' : 'https://sam.gov');
  const stepIdx = o.stage === 'submitted' ? 6 : !rq ? 0 : !f.length ? 1 : need.length ? 2 : d.packaged_at ? 5 : 3;
  const names = ['Requirements','Claude drafts','Your input','Review','Package','Portal & submit'];
  let h = `<div class="hero"><div><h2>${esc(o.title)}</h2><div class="meta"><span>${esc(o.number || '')}</span><span>Due ${esc(o.due || '—')}</span><span>${f.length} fields · ${need.length} need you</span></div></div></div>`;
  h += `<div class="steps">${names.map((n, i) => `<div class="step ${i < stepIdx ? 'done' : i === stepIdx ? 'cur' : ''}">${i + 1}. ${n}</div>`).join('')}</div>`;
  if (!rq) { $('#submit').innerHTML = h + '<div class="empty">Extract the requirements first.<br><br><button class="pri" data-go="contract">Open requirements</button></div>'; return; }
  h += `<div class="bar"><button class="pri" id="draft">${f.length ? 'Re-draft with my answers' : 'Have Claude fill the application'}</button><button class="ghost" id="saveDraft" ${f.length ? '' : 'disabled'}>Save edits</button><button class="ghost" id="pkg" ${f.length ? '' : 'disabled'}>Download package</button><span class="grow"></span><span id="subMsg" style="color:var(--mute)"></span></div>`;
  if (need.length) h += `<div class="banner">${need.length} item${need.length > 1 ? 's' : ''} need information only you have. Answer below, then re-draft.</div>`;
  for (const s of [...new Set(f.map(x => x.section))]) {
    h += `<h3 class="gh">${esc(s)}</h3>`;
    for (const x of f.filter(y => y.section === s)) h += `<div class="fld ${x.needsInput ? 'need' : ''}"><h4>${esc(x.label)}${x.needsInput ? '<span class="pill" style="background:var(--orange);min-width:0;height:24px">Needs you</span>' : ''}<button class="ghost copy" data-copy="${esc(x.id)}">Copy</button></h4>${x.needsInput && x.question ? `<div class="q">${esc(x.question)}</div><input class="ans" data-id="${esc(x.id)}" placeholder="Your answer" value="${esc((d.answers || {})[x.id] || '')}" style="margin-bottom:8px">` : ''}<textarea class="val" data-id="${esc(x.id)}">${esc(x.value)}</textarea></div>`;
  }
  h += `<div class="fld"><h4>Final step: you submit</h4><p style="margin:0 0 8px;color:var(--mute)">Open the portal, paste each field with its Copy button, attach the package, and press submit yourself. CloudGovSI never submits for you.</p><div class="bar"><a class="pill" style="background:var(--blue);text-decoration:none" href="${esc(portal)}" target="_blank" rel="noopener">Open the portal</a></div><div class="grid2"><input id="conf" placeholder="Portal confirmation number"><label class="chk"><input type="checkbox" id="iSub"> I pressed submit on the portal myself</label></div><button class="pri" id="markSub" style="margin-top:8px">Record as submitted</button></div>`;
  $('#submit').innerHTML = h;
  X().afterSubmit?.(o);
}
function renderProfile() {
  const p = S.profile || {};
  const F = [['legalName','Legal name'],['dba','Doing business as'],['uei','UEI'],['cage','CAGE code'],['address','Mailing address'],['state','State of formation'],['founded','Year founded'],['contact','Primary contact'],['sizeStatus','SBA size / socioeconomic status'],['njSbe','NJ SBE / M/WBE registration'],['registrations','Registrations'],['partners','Partner statuses'],['certifications','Certifications'],['naics','NAICS codes (comma separated)']];
  const T = [['capabilities','Capabilities statement'],['pastPerformance','Past performance (one per paragraph: client, scope, value, dates, contact)'],['personnel','Key personnel'],['emailSignature','Email signature (drafted emails end with exactly this; leave empty to build one from your contact details)']];
  $('#profile').innerHTML = `<div class="grid2">${F.map(([k, l]) => `<div class="field"><label for="p_${k}">${l}</label><input id="p_${k}" value="${esc(Array.isArray(p[k]) ? p[k].join(', ') : p[k] || '')}"></div>`).join('')}</div>${T.map(([k, l]) => `<div class="field"><label for="p_${k}">${l}</label><textarea id="p_${k}" rows="6">${esc(p[k] || '')}</textarea></div>`).join('')}<button class="pri" id="saveProf">Save profile</button> <button class="ghost" id="samCheck">Check against SAM.gov registration</button> <span id="profMsg" style="color:var(--mute)"></span>${p.samRegistration ? `<div class="banner ${/active/i.test(p.samRegistration.status) ? 'ok' : ''}" style="margin-top:12px">SAM.gov registration <b>${esc(p.samRegistration.status || 'unknown')}</b> until ${esc(p.samRegistration.expires || '?')}. Small business under ${esc((p.samRegistration.smallUnder || []).join(', ') || 'no code')}. Checked ${esc(String(p.samRegistration.checkedAt || '').slice(0, 10))}.</div>` : ''}<div id="samIssues"></div>`;
}
function renderLedger() { $('#ledger').innerHTML = S.ledger.length ? S.ledger.map(e => `<div class="led"><div>${esc(new Date(e.at).toLocaleString())}<br><b>${esc(e.action)}</b></div><div>${esc(e.detail)}<br><code>${esc(e.hash)}</code></div></div>`).join('') : '<div class="empty">No actions recorded yet.</div>'; }
function render() {
  const v = S.view;
  $$('.view').forEach(e => e.hidden = e.id !== 'v-' + v);
  $$('.nav').forEach(b => b.classList.toggle('on', b.dataset.v === v));
  const T = TITLES[v] || X().titles?.[v] || ['', '']; $('#vt').textContent = T[0]; $('#vs').textContent = T[1];
  renderBoard();
  X().render?.(v);
  if (v === 'discover') renderSources();
  if (v === 'contract') renderContract();
  if (v === 'submit') renderSubmit();
  if (v === 'ledger') renderLedger();
}
function go(v) { S.view = v; if (v === 'profile') renderProfile(); render(); document.querySelector('main').scrollTop = 0; }

function collectFields(o) {
  const d = S.drafts[o.id]; if (!d) return null;
  return (d.fields || []).map(f => { const t = document.querySelector(`.val[data-id="${CSS.escape(f.id)}"]`); return t && t.value !== f.value ? { ...f, value: t.value, needsInput: f.needsInput && /\[NEEDED/.test(t.value) } : f; });
}
function collectAnswers(o) { const a = { ...((S.drafts[o.id] || {}).answers || {}) }; $$('.ans').forEach(i => { if (i.value.trim()) a[i.dataset.id] = i.value.trim(); }); return a; }
function openMenu(btn) { closeMenu(); const r = btn.getBoundingClientRect(); const m = document.createElement('div'); m.className = 'menu'; m.style.top = Math.min(r.bottom + 4, innerHeight - 360) + 'px'; m.style.left = Math.max(8, Math.min(r.left, innerWidth - 170)) + 'px'; m.innerHTML = STAGES.filter(s => s[0] !== 'submitted').map(s => `<button class="pill" data-id="${esc(btn.dataset.id)}" data-s="${s[0]}" style="background:${s[2]}">${s[1]}</button>`).join(''); document.body.append(m); }
function closeMenu() { $$('.menu').forEach(m => m.remove()); }

$('#rail').addEventListener('click', e => { const b = e.target.closest('.nav'); if (b) go(b.dataset.v); });
document.addEventListener('click', async e => {
  if (await X().click?.(e)) return;
  const g = e.target.closest('[data-go]'); if (g) { go(g.dataset.go); return; }
  const st = e.target.closest('.stg'); if (st) { e.stopPropagation(); openMenu(st); return; }
  const m = e.target.closest('.menu button'); if (m) { closeMenu(); try { await api('opps/' + encodeURIComponent(m.dataset.id), 'PATCH', { stage: m.dataset.s }); await load(); } catch (err) { note(err.message); } return; }
  if (!e.target.closest('.menu')) closeMenu();
  const r = e.target.closest('tr.row'); if (r) { S.sel = r.dataset.id; S.tab = 'overview'; go('contract'); return; }
  const t = e.target.closest('.tab'); if (t) { S.tab = t.dataset.t; renderContract(); return; }
  const ct = e.target.closest('[data-copytext]'); if (ct) { try { await navigator.clipboard.writeText(ct.dataset.copytext); ct.textContent = 'Copied'; } catch (x) {} return; }
  const cp = e.target.closest('[data-copy]'); if (cp) { const v = document.querySelector(`.val[data-id="${CSS.escape(cp.dataset.copy)}"]`); try { await navigator.clipboard.writeText(v.value); cp.textContent = 'Copied'; } catch (x) { v.select(); } return; }
  const rs = e.target.closest('.rs'); if (rs) {
    const rq = S.req[S.sel]; const tabs = { ...rq.tabs }; tabs[rs.dataset.k] = tabs[rs.dataset.k].map(x => x.id === rs.dataset.i ? { ...x, status: x.status === 'met' ? 'gap' : x.status === 'gap' ? 'open' : 'met' } : x);
    rq.tabs = tabs; renderContract(); api('requirements/' + encodeURIComponent(S.sel), 'PUT', { tabs }).catch(err => note(err.message)); return;
  }
  if (['gsSaveKey', 'gsTest', 'gsDelKey', 'gsSave'].includes(e.target.id)) {
    const b = e.target, done = async m => { S.gs = await api('govspend'); renderSources(); $('#scanLog').textContent = m; };
    if (b.id === 'gsSaveKey') return busy(b, 'Saving…', async () => { const v = $('#gsKey').value.trim(); if (!v) throw new Error('Paste the key first.'); await api('secret', 'PUT', { name: 'govspend_api_key', value: v }); await done('GovSpend key saved. Click Test key to check it; the test uses no records.'); });
    if (b.id === 'gsTest') return busy(b, 'Testing…', async () => { const r = await api('govspendtest', 'POST', {}); $('#scanLog').textContent = `GovSpend accepted the key (${r.fields} bid fields). No records were used.`; });
    if (b.id === 'gsDelKey') return busy(b, 'Removing…', async () => { await api('govspendkey', 'DELETE'); await done('GovSpend key removed.'); });
    return busy(b, 'Saving…', async () => { await api('govspend', 'PUT', { keywords: $('#gsKw').value, states: $('#gsStates').value, maxRecords: Number($('#gsMax').value), daily: $('#gsDaily').checked }); await done('GovSpend search saved.'); });
  }
  const s1 = e.target.closest('.scan1'); if (s1) { busy(s1, 'Scanning…', async () => { const r = await api('scan', 'POST', { sources: [s1.dataset.s], naics: $$('#naicsBox input:checked').map(i => i.value), keywords: $('#kw').value.trim() }); $('#scanLog').textContent = Object.entries(r.report).map(([k, v]) => k + ': ' + v).join('\n'); await load(); }); return; }
  const id = e.target.id; const o = S.opps[S.sel];
  if (id === 'scanAll') busy(e.target, 'Scanning all three…', async () => { $('#scanLog').textContent = 'Source agents are reading SAM.gov, NJSTART and Grants.gov at the same time, and scoring agents are working in parallel. Public Purchase bids arrive by email.'; const r = await api('scan', 'POST', { naics: $$('#naicsBox input:checked').map(i => i.value), keywords: $('#kw').value.trim() }); $('#scanLog').textContent = Object.entries(r.report).map(([k, v]) => k + ': ' + v).join('\n') + `\nMatches at or above ${threshold}% are on the board.`; await load(); });
  if (id === 'addBtn') busy(e.target, 'Reading…', async () => { await api('add', 'POST', { url: $('#addUrl').value.trim(), text: $('#addTxt').value.trim(), source: $('#addSrc').value }); $('#scanLog').textContent = 'Added and scored. It is on the board.'; $('#addUrl').value = ''; $('#addTxt').value = ''; await load(); });
  if (id === 'rescore') busy(e.target, 'Scoring…', async () => { await api('score', 'POST', {}); await load(); });
  if (id === 'exReq' && o) busy(e.target, 'Claude is reading the solicitation…', async () => { await api('requirements/' + encodeURIComponent(o.id), 'POST'); await load(); });
  if (id === 'draft' && o) busy(e.target, 'Claude is filling the application…', async () => { const fields = collectFields(o); if (fields) await api('draft/' + encodeURIComponent(o.id), 'PUT', { fields }); await api('draft/' + encodeURIComponent(o.id), 'POST', { answers: collectAnswers(o) }); await load(); });
  if (id === 'saveDraft' && o) busy(e.target, 'Saving…', async () => { await api('draft/' + encodeURIComponent(o.id), 'PUT', { fields: collectFields(o), answers: collectAnswers(o) }); await load(); });
  if (id === 'pkg' && o) busy(e.target, 'Packaging…', async () => {
    const fields = collectFields(o); const rq = S.req[o.id] || {};
    const md = `# ${o.title}\n${o.number || ''} · ${o.agency || ''} · Due ${o.due || ''}\nPrepared for ${(S.profile || {}).legalName || 'the company'} as prime, no subcontractors\n\n` + [...new Set(fields.map(f => f.section))].map(s => `## ${s}\n\n` + fields.filter(f => f.section === s).map(f => `### ${f.label}\n\n${f.value}\n`).join('\n')).join('\n') + `\n## Compliance matrix\n\n| Requirement | Ref | Status |\n|---|---|---|\n` + Object.values(rq.tabs || {}).flat().map(x => `| ${x.text.replace(/\|/g, '/')} | ${x.ref.replace(/\|/g, '/')} | ${ST[x.status][0]} |`).join('\n');
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([md], { type: 'text/markdown' })); a.download = (o.number || o.title).replace(/[^A-Za-z0-9]+/g, '-').slice(0, 60) + '-response.md'; a.click();
    await api('draft/' + encodeURIComponent(o.id), 'PUT', { fields, packaged: true }); await load();
  });
  if (id === 'markSub' && o) { if (!$('#iSub').checked) { $('#subMsg').textContent = 'Tick the box once you have pressed submit on the portal.'; return; } busy(e.target, 'Recording…', async () => { await api('opps/' + encodeURIComponent(o.id), 'PATCH', { stage: 'submitted', attest: true, confirmation: $('#conf').value.trim() }); await load(); }); }
  if (id === 'samCheck') busy(e.target, 'Checking SAM.gov…', async () => { const r = await api('reconcile', 'POST', {}); await load(); renderProfile(); $('#samIssues').innerHTML = r.issues.length ? `<div class="scroll"><table class="stack"><thead><tr><th>Field</th><th>Profile</th><th>SAM.gov</th><th>What to do</th></tr></thead><tbody>${r.issues.map(i => `<tr><td data-l="Field">${esc(i.field)}</td><td data-l="Profile">${esc(i.profile)}</td><td data-l="SAM.gov">${esc(i.sam)}</td><td data-l="Action">${esc(i.action)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="muted">Profile matches SAM.gov.</p>'; });
  if (id === 'saveProf') busy(e.target, 'Saving…', async () => { const p = { ...(S.profile || {}) }; $$('#profile input,#profile textarea').forEach(i => { const k = i.id.slice(2); p[k] = k === 'naics' ? i.value.split(/[,\s]+/).filter(Boolean) : i.value; }); await api('profile', 'PUT', p); await load(); renderProfile(); $('#profMsg').textContent = 'Saved.'; });
  if (id === 'verify') busy(e.target, 'Checking…', async () => { const r = await api('verify'); $('#ledState').textContent = r.intact ? `Chain intact: ${r.entries} entries verified.` : `Chain broken at entry ${r.first_bad}.`; });
  if (id === 'signout') { await sb.auth.signOut(); showGate(); }
});
$('#pwin').value = threshold; $('#pwinOut').textContent = threshold + '%';
$('#pwin').addEventListener('input', e => { threshold = +e.target.value; $('#pwinOut').textContent = threshold + '%'; try { localStorage.setItem('cgsi-pwin', threshold); } catch (x) {} render(); });
$('#onlyMatch').addEventListener('change', renderBoard);

function showGate() { $('#app').hidden = true; $('#gate').hidden = false; $('#signin').hidden = false; $('#onboardForm').hidden = true; }
function showApp() { $('#gate').hidden = true; $('#app').hidden = false; load().catch(e => note(e.message)); }
const gateMsg = t => { $('#gateMsg').textContent = t; };
function showCode(email, code) {
  $('#codeForm').hidden = false; $('#codeEmail').textContent = email;
  if (code) $('#code').value = code;
  $('#code').focus();
}
$('#signin').addEventListener('submit', async e => {
  e.preventDefault(); const email = $('#email').value.trim().toLowerCase(); if (!email) return;
  const btn = $('#signin button'); btn.disabled = true; gateMsg('Sending…');
  try {
    const r = await fetch('/api/signin', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email }) });
    const d = await r.json().catch(() => ({}));
    if (r.ok && d.sent) { gateMsg(d.message || 'Check your inbox.'); showCode(email); return; }
    if (!r.ok && !d.fallback) { gateMsg(d.error || 'Could not send a code.'); return; }
    // CloudGovSI couldn't send it itself; use Supabase's own mailer.
    const { error } = await sb.auth.signInWithOtp({ email, options: { emailRedirectTo: location.origin + '/app/', shouldCreateUser: true } });
    if (error) gateMsg(error.message); else { gateMsg('Check ' + email + ' for the sign-in email.'); showCode(email); }
  } catch (x) { gateMsg('Could not reach CloudGovSI. Try again.'); }
  finally { btn.disabled = false; }
});
$('#codeForm').addEventListener('submit', async e => {
  e.preventDefault();
  const email = $('#codeEmail').textContent, token = $('#code').value.replace(/\D/g, '');
  if (token.length < 6) { gateMsg('Enter the code from the email.'); return; }
  const b = $('#codeForm button'); b.disabled = true; gateMsg('Signing in…');
  const { error } = await sb.auth.verifyOtp({ email, token, type: 'email' });
  b.disabled = false;
  if (error) gateMsg(/expired|invalid/i.test(error.message) ? 'That code has expired or was already used. Ask for a new one.' : error.message);
  else { gateMsg(''); history.replaceState(null, '', location.pathname); }
});
// Link from the email: #signin=<email>&code=<code>. Fill the code and wait for a click, so mail scanners can't use it up.
(() => { const m = location.hash.match(/^#signin=([^&]+)&code=(\d{6,10})$/); if (!m) return; const email = decodeURIComponent(m[1]); $('#email').value = email; showCode(email, m[2]); gateMsg('Click Sign in to finish.'); })();

function X() { return window.CGSX || {}; }
function auth() { let w = ''; try { w = localStorage.getItem('cgsi-ws') || ''; } catch (e) {} return { authorization: 'Bearer ' + token, ...(w ? { 'x-workspace': w } : {}) }; }
/** One download path for every screen: sends the workspace, opens HTML reports in a tab, saves everything else. */
async function download(path, name) {
  const r = await fetch('/api/' + path, { headers: auth() });
  if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error(j.error || 'Download failed'); }
  const fn = (r.headers.get('content-disposition') || '').match(/filename="([^"]+)"/)?.[1] || name;
  const blob = await r.blob();
  if (/html/.test(blob.type)) { const w = window.open(URL.createObjectURL(blob), '_blank'); if (w) return; }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = fn; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
/** Only https links are ever rendered as clickable. */
const safeHref = u => /^https:\/\//i.test(String(u || '')) ? String(u) : '#';
window.CGS = { S, $, $$, esc, api, needFull, auth, download, safeHref, load, busy, go, render, note, showApp, get threshold() { return threshold; }, get token() { return token; }, STAGES, SRC };
(async () => {
  const cfg = await fetch('/api/config').then(r => r.json());
  sb = supabase.createClient(cfg.supabaseUrl, cfg.supabaseKey); inbound = cfg.inbound || '';
  sb.auth.onAuthStateChange((_ev, session) => { const t = session ? session.access_token : ''; const was = token; token = t; if (t && !was) showApp(); if (!t) showGate(); });
  const { data } = await sb.auth.getSession();
  token = data.session ? data.session.access_token : '';
  token ? showApp() : showGate();
})();
})();
