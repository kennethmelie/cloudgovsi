/* Find subcontractors for a bid (you as prime) and track who is available, committed or exclusive. */
(() => {
const C = window.CGS; const { S, $, esc } = C;
const enc = encodeURIComponent;
const money = n => n ? '$' + Math.round(Number(n)).toLocaleString('en-US') : '—';
const today = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
const SOCIO = { '8a': '8(a)', hubzone: 'HUBZone', wosb: 'WOSB', sdvosb: 'SDVOSB', vosb: 'Veteran-owned', sdb: 'SDB', minority: 'Minority-owned' };
const LOS = { services: ['Services', 50], supplies: ['Supplies', 50], construction: ['General construction', 15], trade: ['Specialty trade construction', 25] };
const STATUS = { identified: ['Identified', '#c4c4c4'], contacted: ['Contacted', '#579bfc'], interested: ['Interested', '#a25ddc'], nda: ['NDA signed', '#fdab3d'], teaming_agreement: ['Teaming agreement', '#00c875'], committed: ['Committed', '#037f4c'], declined: ['Declined', '#df2f4a'] };
const AVAIL = { available: ['Available', 'var(--green)'], limited: ['Limited', 'var(--orange)'], unavailable: ['Unavailable', 'var(--red)'], unknown: ['Unknown', 'var(--mute)'] };
const realSA = o => { const s = String(o.set_aside || '').trim(); return s && !/^(none|n\/a)$|no set[- ]?aside/i.test(s) ? s : ''; };
const ACTIVE = ['contacted', 'interested', 'nda', 'teaming_agreement', 'committed'];
const STATES = ['AL','AK','AZ','AR','CA','CO','CT','DE','DC','FL','GA','HI','ID','IL','IN','IA','KS','KY','LA','ME','MD','MA','MI','MN','MS','MO','MT','NE','NV','NH','NJ','NM','NY','NC','ND','OH','OK','OR','PA','PR','RI','SC','SD','TN','TX','UT','VT','VA','WA','WV','WI','WY'];
const U = { opp: '', bench: null, msg: '', err: '', busy: false, vet: '' };
const samLink = r => r.uei ? 'https://sam.gov/entity/' + enc(r.uei) + '/coreData' : 'https://sam.gov/search/?index=ei&sfm%5BsimpleSearch%5D%5BkeywordTags%5D%5B0%5D%5Bvalue%5D=' + enc(r.name);
const pc = p => p >= 70 ? 'var(--green)' : p >= 45 ? 'var(--orange)' : 'var(--red)';
const bar = p => `<div class="pw"><span><i style="width:${p}%;background:${pc(p)}"></i></span><b>${p}</b></div>`;
const chips = a => (a || []).map(k => `<span class="tag" style="background:#5559df">${esc(SOCIO[k] || k)}</span>`).join(' ');

/* Bids that can use a subcontractor: open, not lost; ones that need subs first. */
function openBids() {
  return Object.values(S.opps).filter(o => !['won', 'lost', 'nobid'].includes(o.stage) && o.source !== 'Grants.gov' && (!o.due || o.due >= today()))
    .sort((a, b) => (b.requires_subcontracting ? 1 : 0) - (a.requires_subcontracting ? 1 : 0) || (b.pwin || 0) - (a.pwin || 0));
}
function pickOpp() {
  const list = openBids();
  if (!U.opp || !S.opps[U.opp]) U.opp = (S.sel && S.opps[S.sel] && list.includes(S.opps[S.sel]) ? S.sel : (list[0] || {}).id) || '';
  return list;
}
const oppSelect = (list, id) => `<label class="muted" for="${id}">Bid</label> <select id="${id}" style="max-width:520px">${list.map(o => `<option value="${esc(o.id)}" ${o.id === U.opp ? 'selected' : ''}>${o.requires_subcontracting ? '[needs subs] ' : ''}${esc(o.title.slice(0, 90))}${o.due ? ' · due ' + esc(o.due) : ''}</option>`).join('')}</select>`;
const banner = () => `${U.err ? `<div class="banner">${esc(U.err)}</div>` : ''}${U.msg ? `<div class="banner ok">${esc(U.msg)}</div>` : ''}`;

async function loadBench(force) { if (!U.bench || force) U.bench = await C.api('bench'); return U.bench; }

/* ---------------- Find subcontractors ---------------- */
function viewFind() {
  const el = $('#subfind'); if (!el) return;
  const list = pickOpp();
  if (!list.length) { el.innerHTML = '<div class="empty"><b>No open bids yet.</b><br>Scan from Discover, then come back to find subcontractors for a bid.</div>'; return; }
  const o = S.opps[U.opp]; if (C.needFull(o.id)) { el.innerHTML = '<div class="empty">Loading…</div>'; return; }
  const rq = S.req[o.id] || {}; const t = o.team || {}; const s = t.search;
  const n = s?.need || {};
  const naics = n.naics || o.naics || ((S.profile || {}).naics || [])[0] || '';
  const work = Object.values(rq.tabs || {}).flat().filter(x => x && x.status === 'gap').map(x => x.text).slice(0, 8);
  const need = n.need || (() => { const sa = o.set_aside || ''; return [/8\(a\)|8a/i.test(sa) && '8a', /hubzone/i.test(sa) && 'hubzone', /women|wosb/i.test(sa) && 'wosb', /service[- ]disabled|sdvosb/i.test(sa) && 'sdvosb'].filter(Boolean); })();
  const los = LOS[t.losType || n.losType || 'services'];
  const onBench = new Set(((U.bench || {}).partners || []).map(p => p.id));
  const onTeam = new Set(((U.bench || {}).assignments || []).filter(a => a.opportunity_id === o.id).map(a => a.partner_id));
  el.innerHTML = `${banner()}<div class="bar">${oppSelect(list, 'sfOpp')}</div>
  <div class="grid2">
    <div class="cgcard"><h4 style="margin:0 0 8px">What this bid asks of a subcontractor</h4>
      <ul style="margin:0;padding-left:18px">
        <li>NAICS <b>${esc(naics || 'not set')}</b>${realSA(o) ? ` · set-aside <b>${esc(realSA(o))}</b>` : ' · no set-aside'}</li>
        <li>${need.length ? `Similarly situated subs hold <b>${need.map(k => esc(SOCIO[k])).join(', ')}</b> and are small under ${esc(naics)}. Their work counts toward your share.` : /small/i.test(realSA(o)) ? `Small subs under ${esc(naics)} are similarly situated; their work counts toward your share.` : 'No set-aside: the limitations on subcontracting do not apply, but a small team still scores better.'}</li>
        <li>Limitations on subcontracting (${esc(los[0])}): you and similarly situated subs keep at least <b>${los[1]}%</b> of the amount paid (FAR 52.219-14).</li>
        <li>Every sub needs an active SAM.gov registration and no active exclusion.</li>
      </ul>
      ${work.length ? `<p class="muted" style="margin:10px 0 4px">Work you marked as a gap on the Requirements view:</p><ul style="margin:0;padding-left:18px">${work.map(w => `<li>${esc(w)}</li>`).join('')}</ul>` : '<p class="muted" style="margin:10px 0 0">Open the bid on Requirements and mark the gaps; they show here as the work to cover.</p>'}
    </div>
    <div class="cgcard"><h4 style="margin:0 0 8px">Search</h4>
      <div class="grid2"><div class="field"><label for="sfNaics">NAICS</label><input id="sfNaics" value="${esc(naics)}" inputmode="numeric" maxlength="6"></div>
      <div class="field"><label for="sfState">Based in</label><select id="sfState"><option value="">Any state</option>${STATES.map(s0 => `<option ${s0 === (s ? n.state : '') ? 'selected' : ''}>${s0}</option>`).join('')}</select></div></div>
      <div class="field"><span class="muted">Status the bid needs</span><div>${Object.entries(SOCIO).slice(0, 4).map(([k, l]) => `<label class="chk"><input type="checkbox" class="sfNeed" value="${k}" ${need.includes(k) ? 'checked' : ''}>${esc(l)}</label>`).join('')}</div></div>
      <div class="bar" style="margin:0"><button class="pri" id="sfRun">${s ? 'Search again' : 'Find subcontractors'}</button><span class="muted">${s ? 'Last search ' + new Date(s.at).toLocaleString() : 'USAspending awards, plus SAM.gov registration, size, certifications and exclusions'}</span></div>
    </div>
  </div>
  ${s ? results(o, s, onBench, onTeam) : ''}`;
  if (!s) { const st = $('#sfState'); const guess = guessState(o); if (guess) st.value = guess; }
}
function guessState(o) {
  const names = { 'New Jersey': 'NJ', 'New York': 'NY', 'Pennsylvania': 'PA', 'Virginia': 'VA', 'Maryland': 'MD', 'District of Columbia': 'DC', 'California': 'CA', 'Texas': 'TX', 'Florida': 'FL' };
  const hit = Object.entries(names).find(([k]) => (o.summary || '').includes(k));
  if (hit) return hit[1];
  const m = String((S.profile || {}).address || '').match(/\b([A-Z]{2})\s+\d{5}/); return m ? m[1] : '';
}
function results(o, s, onBench, onTeam) {
  const notes = (s.notes || []).map(x => `<div class="banner">${esc(x)}</div>`).join('');
  if (!s.results.length) return notes + '<div class="empty">No matches. Try another state, or Any state.</div>';
  return notes + `<div class="scroll"><table class="stack"><thead><tr><th>Company</th><th>Match</th><th>Why</th><th>Status</th><th class="num">Awards in NAICS</th><th>Checks</th><th></th></tr></thead><tbody>${s.results.map((r, i) => {
    const f = r.firm || {};
    const checks = [r.flags.length ? `<span style="color:var(--red)">${r.flags.map(esc).join('<br>')}</span>` : '', f.status ? `SAM ${esc(f.status)}${f.expires ? ' to ' + esc(f.expires) : ''}` : '', r.similarly ? '<b style="color:var(--green)">Similarly situated</b>' : ''].filter(Boolean).join('<br>');
    const act = onTeam.has(r.id) ? '<span class="muted">On this team</span>' : r.firm && r.firm.excluded ? '<span class="muted">Excluded</span>' : `<button class="ghost" data-sfadd="${i}">${onBench.has(r.id) ? 'Add to this team' : 'Add to bench + team'}</button>`;
    return `<tr><td data-l="Company" class="nm"><a href="${esc(samLink(r))}" target="_blank" rel="noopener">${esc(r.name)}</a><small>${esc(r.uei || '')}${f.state ? ' · ' + esc(f.state) : ''} · from ${esc(r.source)}</small></td><td data-l="Match">${bar(r.score)}</td><td data-l="Why">${r.why.map(esc).join('<br>') || '<span class="muted">—</span>'}</td><td data-l="Status">${chips(f.socio)}${r.small ? ' <span class="tag" style="background:#00c875">Small</span>' : ''}</td><td data-l="Awards" class="num">${money(r.amount)}</td><td data-l="Checks">${checks || '<span class="muted">—</span>'}</td><td>${act}</td></tr>`;
  }).join('')}</tbody></table></div><p class="muted">Match is out of 100: NAICS 25, small 15, the status the bid needs 20, same state 15, awards in the code 15, the same agency 10. An active SAM.gov exclusion sets it to 0. Check each firm's capability before you commit to it.</p>`;
}

/* ---------------- Sub availability ---------------- */
function viewBench() {
  const el = $('#subbench'); if (!el) return;
  if (!U.bench) { el.innerHTML = '<div class="empty">Loading…</div>'; loadBench().then(viewBench).catch(e => { el.innerHTML = `<div class="banner">${esc(e.message)}</div>`; }); return; }
  const { partners, assignments } = U.bench;
  const list = pickOpp();
  const live = assignments.filter(a => ACTIVE.includes(a.status) && S.opps[a.opportunity_id] && !['won', 'lost', 'nobid'].includes(S.opps[a.opportunity_id].stage));
  const committed = id => live.filter(a => a.partner_id === id).reduce((s, a) => s + (Number(a.fte) || 0), 0);
  const exclusiveOn = id => live.filter(a => a.partner_id === id && a.exclusive).map(a => a.opportunity_id);
  const soon = new Date(Date.now() + 60 * 864e5).toISOString().slice(0, 10);
  const stale = d => !d || Date.now() - Date.parse(d) > 30 * 864e5;
  let h = banner();
  // Team for one bid, with the limitations on subcontracting check.
  if (list.length) {
    const o = S.opps[U.opp]; const team = assignments.filter(a => a.opportunity_id === o.id);
    const losKey = (o.team || {}).losType || 'services'; const los = LOS[losKey];
    const p = id => partners.find(x => x.id === id) || { name: id };
    const naics = o.naics || '';
    const sim = a => { const x = p(a.partner_id); const need = ((o.team || {}).search?.need?.need) || []; return (x.small_naics || []).includes(naics) && need.every(k => (x.socio || []).includes(k)); };
    const counted = team.filter(a => a.status !== 'declined');
    const outside = counted.filter(a => !sim(a)).reduce((s, a) => s + (Number(a.share_pct) || 0), 0);
    const inside = counted.filter(sim).reduce((s, a) => s + (Number(a.share_pct) || 0), 0);
    const keep = 100 - outside;
    const ok = !realSA(o) || keep >= los[1];
    h += `<div class="cgcard"><div class="bar" style="margin:0 0 8px">${oppSelect(list, 'sbOpp')}<span class="grow"></span><label class="muted" for="sbLos">Work type</label> <select id="sbLos">${Object.entries(LOS).map(([k, v]) => `<option value="${k}" ${k === losKey ? 'selected' : ''}>${esc(v[0])}</option>`).join('')}</select></div>
      <div class="kpis">${[['Subs on this team', counted.length], ['Committed', counted.filter(a => a.status === 'committed').length], ['You keep', keep + '%'], ['Similarly situated', inside + '%'], ['Rule', realSA(o) ? `${ok ? 'Meets' : 'Fails'} ${los[1]}% minimum` : 'No set-aside']].map(([l, v]) => `<div><small>${esc(l)}</small><b style="${l === 'Rule' && realSA(o) ? 'color:' + (ok ? 'var(--green)' : 'var(--red)') : ''}">${esc(v)}</b></div>`).join('')}</div>
      ${team.length ? `<div class="scroll"><table class="stack"><thead><tr><th>Subcontractor</th><th>Scope</th><th class="num">Share %</th><th class="num">FTE</th><th>Status</th><th>Exclusive</th><th></th></tr></thead><tbody>${team.map(a => { const x = p(a.partner_id); return `<tr data-a="${esc(a.partner_id)}"><td data-l="Subcontractor" class="nm">${esc(x.name)}<small>${sim(a) ? 'Similarly situated' : 'Counts against your share'}${a.match_score != null ? ' · match ' + a.match_score : ''}</small></td><td data-l="Scope"><input class="aScope" value="${esc(a.scope || '')}" placeholder="e.g. help desk, tier 1"></td><td data-l="Share %" class="num"><input class="aShare" type="number" min="0" max="100" style="width:70px" value="${esc(a.share_pct ?? '')}"></td><td data-l="FTE" class="num"><input class="aFte" type="number" min="0" step="0.5" style="width:70px" value="${esc(a.fte ?? '')}"></td><td data-l="Status"><select class="aStatus">${Object.entries(STATUS).map(([k, v]) => `<option value="${k}" ${a.status === k ? 'selected' : ''}>${v[0]}</option>`).join('')}</select></td><td data-l="Exclusive"><input type="checkbox" class="aExcl" ${a.exclusive ? 'checked' : ''} aria-label="Exclusive to this bid"></td><td><button class="ghost aSave">Save</button> <button class="ghost aDel">Remove</button></td></tr>`; }).join('')}</tbody></table></div>` : '<p class="muted">No subs on this team yet. Add them from Find subcontractors, or from the bench below.</p>'}
      ${partners.length ? `<div class="bar"><select id="sbAddP">${partners.filter(x => !team.some(a => a.partner_id === x.id)).map(x => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join('')}</select><button class="ghost" id="sbAdd">Add to this team</button></div>` : ''}
    </div>`;
  }
  // The bench: availability, capacity and conflicts.
  h += `<h3 class="sec">Bench <small class="muted">${partners.length} subcontractor${partners.length === 1 ? '' : 's'}</small></h3>
  <div class="bar"><button class="ghost" id="sbCheck">Re-check all in SAM.gov</button><span class="muted">Ask each sub to confirm availability every 30 days. Rows not confirmed in 30 days are marked.</span></div>`;
  if (!partners.length) h += '<div class="empty">No subcontractors yet. Use Find subcontractors to add some.</div>';
  else h += `<div class="scroll"><table class="stack"><thead><tr><th>Subcontractor</th><th>SAM.gov</th><th>Availability</th><th class="num">Capacity FTE</th><th class="num">Committed</th><th>From</th><th>Labor categories</th><th>Conflicts</th><th>Vetting</th><th></th></tr></thead><tbody>${partners.map(x => {
    const com = committed(x.id), ex = exclusiveOn(x.id), cap = Number(x.capacity_fte);
    const conflicts = [x.excluded ? 'Active exclusion in SAM.gov' : '', ex.length > 1 ? `Exclusive on ${ex.length} bids` : '', ex.length && live.filter(a => a.partner_id === x.id).length > ex.length ? 'Exclusive on one bid, teamed on another' : '', x.capacity_fte != null && com > cap ? `Asked for ${com} FTE, has ${cap}` : '', x.sam_expires && x.sam_expires < soon ? 'SAM.gov expires ' + x.sam_expires : ''].filter(Boolean);
    return `<tr data-p="${esc(x.id)}"><td data-l="Subcontractor" class="nm"><a href="${esc(samLink(x))}" target="_blank" rel="noopener">${esc(x.name)}</a><small>${esc(x.uei || '')}${x.state ? ' · ' + esc(x.state) : ''} ${chips(x.socio)}</small></td>
      <td data-l="SAM.gov">${x.sam_status ? esc(x.sam_status) + (x.sam_expires ? '<br><small>to ' + esc(x.sam_expires) + '</small>' : '') : '<span class="muted">Not checked</span>'}</td>
      <td data-l="Availability"><select class="pAvail">${Object.entries(AVAIL).map(([k, v]) => `<option value="${k}" ${x.availability === k ? 'selected' : ''}>${v[0]}</option>`).join('')}</select><br><small style="color:${stale(x.confirmed_at) ? 'var(--orange)' : 'var(--mute)'}">${x.confirmed_at ? 'Confirmed ' + esc(String(x.confirmed_at).slice(0, 10)) : 'Never confirmed'}</small></td>
      <td data-l="Capacity" class="num"><input class="pCap" type="number" min="0" step="0.5" style="width:70px" value="${esc(x.capacity_fte ?? '')}"></td>
      <td data-l="Committed" class="num">${com || '—'}</td>
      <td data-l="From"><input class="pFrom" type="date" value="${esc(x.available_from || '')}"></td>
      <td data-l="Labor"><input class="pLabor" value="${esc((x.labor || []).join(', '))}" placeholder="Developer II, PM"></td>
      <td data-l="Conflicts">${conflicts.length ? `<span style="color:var(--red)">${conflicts.map(esc).join('<br>')}</span>` : '<span class="muted">None</span>'}</td>
      <td data-l="Vetting">${vetBadge(x)} <button class="ghost pVet" style="padding:0 6px;font-size:12px">${U.vet === x.id ? 'Close' : 'Vet'}</button></td>
      <td><button class="ghost pSave">Save</button> <button class="ghost pConfirm">Confirmed today</button> <button class="ghost pAsk">Ask</button> <button class="ghost pDel">Remove</button></td></tr>${U.vet === x.id ? vetRow(x) : ''}`;
  }).join('')}</tbody></table></div>`;
  el.innerHTML = h;
}

// Partner vetting: what to know about a sub before you put your name on a bid with them.
const VET_ANS = [['unknown', 'Not checked'], ['yes', 'Yes'], ['no', 'No']];
const vetList = () => (U.bench && U.bench.vetting) || [];
function vetBadge(x) {
  const v = x.vetting || {}; const L = vetList(); const yes = L.filter(([k]) => v[k] === 'yes').length, no = L.filter(([k]) => v[k] === 'no').length;
  if (!L.length) return '';
  return `<b style="color:${no ? 'var(--red)' : yes === L.length ? 'var(--green)' : 'var(--mute)'}">${yes} of ${L.length}</b>${no ? `<br><small style="color:var(--red)">${no} concern${no > 1 ? 's' : ''}</small>` : ''}`;
}
function vetRow(x) {
  const v = x.vetting || {};
  return `<tr class="vrow" data-vp="${esc(x.id)}"><td colspan="10"><div class="fld"><h4>Vetting ${esc(x.name)} <small class="muted">${v.at ? 'last updated ' + esc(String(v.at).slice(0, 10)) : 'check these before you name them on a bid'}</small></h4>
    <div class="apx-grid">${vetList().map(([k, label]) => `<label style="display:grid;gap:4px;font-size:13px;color:var(--mute)">${esc(label)}<select data-vk="${esc(k)}">${VET_ANS.map(([a, l]) => `<option value="${a}" ${(v[k] || 'unknown') === a ? 'selected' : ''}>${l}</option>`).join('')}</select></label>`).join('')}
      <label style="display:grid;gap:4px;font-size:13px;color:var(--mute)">CMMC level<select data-vk="cmmc">${['', 'None', 'Level 1', 'Level 2 (self)', 'Level 2 (C3PAO)', 'Level 3'].map(c => `<option value="${c}" ${(v.cmmc || '') === c ? 'selected' : ''}>${c || 'Not known'}</option>`).join('')}</select></label>
      <label style="display:grid;gap:4px;font-size:13px;color:var(--mute)">SPRS score (−203 to 110)<input data-vk="sprs" type="number" min="-203" max="110" value="${esc(v.sprs ?? '')}"></label></div>
    <label style="display:grid;gap:4px;font-size:13px;color:var(--mute);margin-top:8px">Notes<input data-vk="note" value="${esc(v.note || '')}" placeholder="Who you spoke to, what they showed you"></label>
    <div class="bar"><button class="pri vSave">Save vetting</button><span class="muted">Ask for proof: an accounting system letter or audit report, the SPRS screenshot, an insurance certificate, two references.</span></div></div></td></tr>`;
}

function askText(x) {
  const me = (S.profile || {}).legalName || 'our company';
  const bids = U.bench.assignments.filter(a => a.partner_id === x.id && ACTIVE.concat('identified').includes(a.status)).map(a => S.opps[a.opportunity_id]).filter(Boolean);
  return `Hello,\n\n${me} is preparing ${bids.length > 1 ? 'bids' : 'a bid'} where your team could do part of the work${bids.length ? ':\n\n' + bids.map(o => `- ${o.title}${o.number ? ' (' + o.number + ')' : ''}${o.due ? ', due ' + o.due : ''}`).join('\n') : '.'}\n\nCan you tell me:\n1. Are you available for this work, and from what date?\n2. How many people could you put on it?\n3. Your labor categories and rates.\n4. Is your SAM.gov registration active?\n5. Are you teaming exclusively with anyone else on ${bids.length > 1 ? 'these' : 'this'}?\n\nThank you.`;
}

async function act(fn, msg) { U.err = ''; U.msg = ''; try { await fn(); if (msg) U.msg = msg; } catch (e) { U.err = e.message; } await loadBench(true).catch(() => {}); render(); }
function render() { if (S.view === 'subfind') viewFind(); if (S.view === 'subbench') viewBench(); }

async function click(e) {
  const t = e.target;
  if (t.id === 'sfRun') {
    const body = { naics: $('#sfNaics').value.trim(), state: $('#sfState').value, need: [...document.querySelectorAll('.sfNeed:checked')].map(i => i.value) };
    C.busy(t, 'Searching USAspending and SAM.gov…', async () => { U.err = ''; U.msg = ''; await C.api('subfind/' + enc(U.opp), 'POST', body); await C.load(); await loadBench(true); render(); });
    return true;
  }
  const add = t.closest('[data-sfadd]');
  if (add) { const r = S.opps[U.opp].team.search.results[+add.dataset.sfadd]; C.busy(add, 'Adding…', () => act(() => C.api('bench', 'POST', { ...r, opportunity_id: U.opp }), `${r.name} added to this bid's team.`)); return true; }
  const row = t.closest('tr[data-a]');
  if (row && t.classList.contains('aSave')) { const q = s => row.querySelector(s); act(() => C.api('assign', 'POST', { partner_id: row.dataset.a, opportunity_id: U.opp, scope: q('.aScope').value, share_pct: q('.aShare').value, fte: q('.aFte').value, status: q('.aStatus').value, exclusive: q('.aExcl').checked }), 'Saved.'); return true; }
  if (row && t.classList.contains('aDel')) { if (t.dataset.sure !== '1') { t.dataset.sure = '1'; t.textContent = 'Click again'; return true; } act(() => C.api('assign/' + enc(row.dataset.a) + '?opp=' + enc(U.opp), 'DELETE'), 'Removed from this team.'); return true; }
  if (t.id === 'sbAdd') { act(() => C.api('assign', 'POST', { partner_id: $('#sbAddP').value, opportunity_id: U.opp, status: 'identified' }), 'Added to this team.'); return true; }
  if (t.id === 'sbCheck') { C.busy(t, 'Checking SAM.gov…', () => act(async () => { const r = await C.api('benchcheck', 'POST', {}); U.msg = `Checked ${r.checked} in SAM.gov.${r.excluded.length ? ' Active exclusion: ' + r.excluded.join(', ') + '.' : ''}`; })); return true; }
  const vrow = t.closest('tr[data-vp]');
  if (vrow && t.classList.contains('vSave')) { const o = {}; vrow.querySelectorAll('[data-vk]').forEach(i => { o[i.dataset.vk] = i.value; }); C.busy(t, 'Saving…', () => act(() => C.api('bench/' + enc(vrow.dataset.vp), 'PATCH', { vetting: o }), 'Vetting saved.')); return true; }
  const prow = t.closest('tr[data-p]');
  if (prow && t.classList.contains('pVet')) { U.vet = U.vet === prow.dataset.p ? '' : prow.dataset.p; render(); return true; }
  if (prow && (t.classList.contains('pSave') || t.classList.contains('pConfirm'))) { const q = s => prow.querySelector(s); act(() => C.api('bench/' + enc(prow.dataset.p), 'PATCH', { availability: q('.pAvail').value, capacity_fte: q('.pCap').value, available_from: q('.pFrom').value, labor: q('.pLabor').value, confirm: t.classList.contains('pConfirm') }), 'Saved.'); return true; }
  if (prow && t.classList.contains('pDel')) { if (t.dataset.sure !== '1') { t.dataset.sure = '1'; t.textContent = 'Click again to remove'; return true; } act(() => C.api('bench/' + enc(prow.dataset.p), 'DELETE'), 'Removed from the bench and from every team.'); return true; }
  if (prow && t.classList.contains('pAsk')) { const x = U.bench.partners.find(p => p.id === prow.dataset.p); try { await navigator.clipboard.writeText(askText(x)); t.textContent = 'Copied'; } catch (er) { U.msg = askText(x); render(); } return true; }
  return false;
}
document.addEventListener('change', e => {
  if (e.target.id === 'sfOpp' || e.target.id === 'sbOpp') { U.opp = e.target.value; U.msg = ''; U.err = ''; render(); }
  if (e.target.id === 'sbLos') act(async () => { await C.api('team/' + enc(U.opp), 'PATCH', { losType: e.target.value }); await C.load(); });
});

const X = window.CGSX || {};
window.CGSX = {
  ...X,
  titles: { ...(X.titles || {}), subfind: ['Find subcontractors', 'Subs for one bid, matched on NAICS, size, set-aside status, SAM.gov standing, location and past performance.'], subbench: ['Sub availability', "Who is available, committed or exclusive, and whether each team meets the limitations on subcontracting."] },
  render(v) { X.render?.(v); if (v === 'subfind') { if (!U.bench) loadBench().then(viewFind).catch(() => {}); viewFind(); } if (v === 'subbench') { viewBench(); loadBench(true).then(viewBench).catch(() => {}); } },
  async click(e) { if ((S.view === 'subfind' || S.view === 'subbench') && await click(e)) return true; return X.click ? X.click(e) : false; },
};
})();
