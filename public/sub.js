/* Subcontractor tab: bids we can't win as prime, SBA SUBNet notices, primes to team with, teaming drafts. */
(() => {
const C = window.CGS; const { S, $, esc } = C;
const enc = encodeURIComponent;
const money = n => n ? '$' + Math.round(Number(n)).toLocaleString('en-US') : '—';
const safeUrl = u => /^https:\/\//.test(u || '') ? u : '';
const today = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
const U = { tab: 'bids', draft: null, open: '', review: null, rerr: '', ready: null, rmsg: '' };
try { U.tab = localStorage.getItem('cgsi-subtab') || 'bids'; } catch (e) {}
const STATUS = { new: ['New', '#579bfc'], contacted: ['Contacted', '#fdab3d'], teaming: ['Teaming', '#00c875'], pass: ['Pass', '#c4c4c4'] };
const pc = p => p == null ? 'var(--mute)' : p >= 60 ? 'var(--green)' : p >= 35 ? 'var(--orange)' : 'var(--red)';
const bar = p => p == null ? '<span class="muted">Not scored</span>' : `<div class="pw"><span><i style="width:${p}%;background:${pc(p)}"></i></span><b>${p}%</b></div>`;
const samEntity = name => 'https://sam.gov/search/?index=ei&page=1&pageSize=25&sfm%5BsimpleSearch%5D%5BkeywordRadio%5D=ALL&sfm%5BsimpleSearch%5D%5BkeywordTags%5D%5B0%5D%5Bvalue%5D=' + enc(name);
const statusSel = (kind, row) => `<select class="tstat" data-kind="${kind}" data-id="${esc(row.id)}" aria-label="Status for ${esc(row.title || row.name)}">${Object.entries(STATUS).map(([k, v]) => `<option value="${k}" ${row.status === k ? 'selected' : ''}>${v[0]}</option>`).join('')}</select>`;

function bids() {
  const bar0 = 70;
  const list = Object.values(S.opps).filter(o => o.scored_at && (o.requires_subcontracting || o.pwin < bar0) && !['submitted', 'won', 'lost'].includes(o.stage) && (!o.due || o.due >= today()))
    .sort((a, b) => ((b.sub || {}).pwin ?? -1) - ((a.sub || {}).pwin ?? -1));
  const unscored = list.filter(o => !(o.sub || {}).at).length;
  let h = `<div class="bar"><button class="pri" id="subScore">${unscored ? `Score ${unscored} as subcontractor` : 'Re-score all as subcontractor'}</button><span class="muted">Open bids that need subcontractors or score under ${bar0}% as prime. Claude scores the chance of winning a sub role on a prime's team, and the scope you'd do.</span></div>`;
  if (!list.length) return h + '<div class="empty">No bids below the prime bar yet. Run a scan from Discover; anything you can\'t win alone lands here.</div>';
  h += `<div class="scroll"><table class="stack"><thead><tr><th>Bid</th><th>As prime</th><th>As sub</th><th>Your role</th><th>Likely primes</th><th></th></tr></thead><tbody>${list.map(o => {
    const s = o.sub || {};
    const primes = (s.likelyPrimes || []).length ? s.likelyPrimes.map(esc).join(', ') : s.primeType ? `<span class="muted">${esc(s.primeType)}</span>` : '<span class="muted">—</span>';
    return `<tr><td data-l="Bid" class="nm"><a href="#" data-open="${esc(o.id)}">${esc(o.title)}</a><small>${esc(o.agency || o.source)} · due ${esc(o.due || '—')}${o.requires_subcontracting ? ' · needs subs' : ''}</small></td><td data-l="As prime">${o.pwin}%</td><td data-l="As sub">${bar(s.at ? s.pwin : null)}</td><td data-l="Your role">${esc(s.role || '—')}${s.share ? ` <span class="muted">· ~${s.share}% of work</span>` : ''}</td><td data-l="Likely primes">${primes}</td><td><button class="ghost" data-tdraft="bid" data-id="${esc(o.id)}" ${s.at && s.pwin > 10 ? '' : 'disabled'}>Draft teaming email</button></td></tr>${U.open === 'bid:' + o.id ? draftRow(6) : ''}`;
  }).join('')}</tbody></table></div>`;
  return h;
}

function notices() {
  const L = (S.subNotices || []).slice().sort((a, b) => (b.sub_pwin ?? -1) - (a.sub_pwin ?? -1));
  const last = (S.ledger || []).find(x => x.action === 'subnet');
  let h = `<div class="bar"><button class="pri" id="subnetScan">${L.length ? 'Check SBA SUBNet again' : 'Read SBA SUBNet'}</button><span class="muted">Subcontracting opportunities prime contractors post on <a href="https://legacy.sba.gov/federal-contracting/contracting-guide/prime-subcontracting/subcontracting-opportunities" target="_blank" rel="noopener">SBA SUBNet</a>, a public page with no login. Also read every morning.${last ? ' Last read ' + esc(new Date(last.at).toLocaleString()) + '.' : ''}</span></div>`;
  if (!L.length) return h + '<div class="empty">No notices read yet. Click Read SBA SUBNet.</div>';
  const open = L.filter(n => !n.closes || n.closes >= today());
  h += `<label class="chk" style="margin-bottom:10px"><input type="checkbox" id="subFit" ${U.fitOnly !== false ? 'checked' : ''}> Show only open notices that fit (35% or more)</label>`;
  const show = U.fitOnly !== false ? open.filter(n => (n.sub_pwin ?? 0) >= 35) : L;
  if (!show.length) return h + `<div class="empty">${open.length} open notices read, none fit your capabilities right now. Untick the box to see them all.</div>`;
  h += `<div class="scroll"><table class="stack"><thead><tr><th>Opportunity</th><th>Posted by</th><th>Fit</th><th>Closes</th><th>Contact</th><th>Status</th><th></th></tr></thead><tbody>${show.map(n => `<tr><td data-l="Opportunity" class="nm">${safeUrl(n.url) ? `<a href="${esc(n.url)}" target="_blank" rel="noopener">${esc(n.title)}</a>` : esc(n.title)}<small>${esc([n.naics, n.place].filter(Boolean).join(' · '))}${n.role ? ' · your role: ' + esc(n.role) : ''}</small></td><td data-l="Posted by">${esc(n.prime || '—')}</td><td data-l="Fit">${bar(n.sub_pwin)}</td><td data-l="Closes" class="nowrap">${esc(n.closes || '—')}</td><td data-l="Contact">${esc(n.contact || '—')}${n.contact_email ? `<small><a href="mailto:${esc(n.contact_email)}">${esc(n.contact_email)}</a></small>` : ''}</td><td data-l="Status">${statusSel('notice', n)}</td><td><button class="ghost" data-tdraft="notice" data-id="${esc(n.id)}">Draft reply</button></td></tr>${U.open === 'notice:' + n.id ? draftRow(7) : ''}`).join('')}</tbody></table></div>`;
  return h;
}

function primes() {
  const L = S.primes || [];
  const naics = ((S.profile || {}).naics || []).join(', ');
  let h = `<div class="bar"><button class="pri" id="primesFind">${L.length ? 'Refresh primes' : 'Find primes to team with'}</button><span class="muted">Companies winning federal contracts in your NAICS codes (${esc(naics || 'none set')}) over the last 3 years, from USAspending.gov, ranked by how well they fit you as a sub.</span></div>`;
  if (!L.length) return h + '<div class="empty">Click Find primes to team with.</div>';
  h += `<div class="scroll"><table class="stack"><thead><tr><th>Prime</th><th class="num">Awards (3 yrs)</th><th>Fit</th><th>Contact</th><th>Status</th><th></th></tr></thead><tbody>${L.map(p => `<tr><td data-l="Prime" class="nm">${esc(p.name)}<small>${esc((p.agencies || []).slice(0, 2).join(', '))}${(p.linked_bids || []).length ? ` · on ${p.linked_bids.length} of your bids` : ''}</small><small><a href="${esc(samEntity(p.name))}" target="_blank" rel="noopener">SAM.gov entity</a>${(p.examples || [])[0] && safeUrl(p.examples[0].url) ? ` · <a href="${esc(p.examples[0].url)}" target="_blank" rel="noopener">Largest award</a>` : ''}</small></td><td data-l="Awards" class="num">${money(p.total)}<small>${p.awards} award${p.awards === 1 ? '' : 's'}</small></td><td data-l="Fit">${bar(p.fit)}${p.why ? `<small class="muted">${esc(p.why)}</small>` : ''}</td><td data-l="Contact"><input class="pcontact" data-id="${esc(p.id)}" data-f="contact" placeholder="Name" value="${esc(p.contact || '')}" aria-label="Contact name for ${esc(p.name)}"><input class="pcontact" data-id="${esc(p.id)}" data-f="contact_email" placeholder="Email" value="${esc(p.contact_email || '')}" aria-label="Contact email for ${esc(p.name)}" style="margin-top:4px"></td><td data-l="Status">${statusSel('prime', p)}</td><td><button class="ghost" data-tdraft="prime" data-id="${esc(p.id)}">Draft intro</button></td></tr>${U.open === 'prime:' + p.id ? draftRow(6) : ''}`).join('')}</tbody></table></div>
  <p class="muted">USAspending names the primes but not their people. Find the small business liaison on the prime's website or in its SAM.gov entity record, then add them here.</p>`;
  return h;
}

function draftRow(cols) {
  const d = U.draft;
  if (!d) return `<tr><td colspan="${cols}"><div class="log">Claude is drafting…</div></td></tr>`;
  return `<tr class="tdraft"><td colspan="${cols}"><div class="fld"><h4>Teaming email draft <small>Review, then send it yourself. CloudGovSI never sends it.</small></h4>
    <div class="grid2"><div class="field"><label for="tTo">To</label><input id="tTo" value="${esc(d.to || '')}" placeholder="Their email"></div><div class="field"><label for="tSub">Subject</label><input id="tSub" value="${esc(d.subject || '')}"></div></div>
    <div class="field"><label for="tBody">Message</label><textarea id="tBody" rows="10">${esc(d.body || '')}</textarea></div>
    <div class="bar"><button class="pri" id="tCopy">Copy</button><button class="ghost" id="tMail">Open in email</button><button class="ghost" id="tClose">Close</button><span class="muted" id="tMsg"></span></div></div></td></tr>`;
}

function agree() {
  const R = U.review; const sev = { high: 'var(--red)', medium: 'var(--orange)', low: '#676879' }; const st = { present: 'var(--green)', partial: 'var(--orange)', missing: 'var(--red)' };
  return `<p class="muted">Paste a teaming agreement or subcontract. Claude checks it against what a complete federal subcontract covers (flow-downs, scope, pricing, payment, notices, delays, suspensions, termination, changes, disputes, labor, ethics, IP, compliance), flags vague catch-all flow-downs, notice periods longer than the prime's, termination for convenience that isn't tied to the government terminating the prime, and missing sponsored-claim terms. A checklist for you and your lawyer, not legal advice.</p>
  <div class="bar"><select id="agRole" style="width:auto"><option value="sub">We are the subcontractor</option><option value="prime">We are the prime</option></select><button class="pri" id="agRun">Review agreement</button><span class="muted" id="agMsg">${esc(U.rerr)}</span></div>
  <textarea id="agText" rows="8" placeholder="Paste the full agreement text here"></textarea>
  ${R ? `<div class="panel"><h4>${esc((R.kind || '').replace('-', ' '))} · reviewed as ${R.role === 'prime' ? 'prime' : 'subcontractor'}</h4><p>${esc(R.summary || '')}</p>
    ${(R.issues || []).map(i => `<div class="req"><div><span class="tag" style="background:${sev[i.severity] || '#676879'}">${esc(i.severity)}</span> ${esc(i.issue)}${i.clause ? ` <small class="muted">${esc(i.clause)}</small>` : ''}<small>Ask for: ${esc(i.ask || '')}</small></div></div>`).join('')}
    <h5 style="margin:10px 0 4px">Coverage</h5><div class="scroll"><table class="stack"><thead><tr><th>Item</th><th>Status</th><th>Where</th><th>Note</th></tr></thead><tbody>${(R.coverage || []).map(c => `<tr><td data-l="Item">${esc(c.item)}</td><td data-l="Status"><span class="tag" style="background:${st[c.status] || '#676879'}">${esc(c.status)}</span></td><td data-l="Where">${esc(c.where || '')}</td><td data-l="Note">${esc(c.note || '')}</td></tr>`).join('')}</tbody></table></div>
    ${R.flowdowns ? `<p><b>Flow-downs present:</b> ${(R.flowdowns.present || []).map(esc).join(', ') || 'none listed'}</p>${(R.flowdowns.missingForThisWork || []).length ? `<p><b>Expected for this work but missing:</b> ${R.flowdowns.missingForThisWork.map(esc).join(', ')}</p>` : ''}${(R.flowdowns.catchalls || []).length ? `<p><b>Vague catch-alls:</b></p><ul>${R.flowdowns.catchalls.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}` : ''}
    ${(R.questions || []).length ? `<p><b>Ask before signing:</b></p><ol>${R.questions.map(q => `<li>${esc(q)}</li>`).join('')}</ol>` : ''}</div>` : ''}`;
}

// Ready to sub: what a prime checks before adding you to its team, with what you can show today.
function ready() {
  if (!U.ready) { C.api('subready').then(r => { U.ready = r; render(); }).catch(e => { U.ready = { err: e.message }; render(); }); return '<div class="empty">Loading…</div>'; }
  if (U.ready.err) return `<div class="banner">${esc(U.ready.err)}</div>`;
  const R = U.ready, f = R.facts || {}, v = R.saved || {};
  const sel = (id, val, opts) => `<select id="${id}">${opts.map(([k, l]) => `<option value="${k}" ${(val || '') === k ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
  const lab = (t, inner) => `<label style="display:grid;gap:4px;font-size:13px;color:var(--mute)">${t}${inner}</label>`;
  return `<p class="muted">Primes pick subs they trust to pass an audit, protect data and deliver. Show them you are ready before they ask. Teaming email drafts use these facts.</p>
  <div class="apx-grid" style="align-items:start">
    <div class="cgcard"><h4>Readiness <small class="muted">${R.score}% of what primes check</small></h4>
      <ul class="fwul" style="list-style:none;padding-left:0">${(R.checks || []).map(c => `<li style="margin:6px 0"><b style="color:${c.ok ? 'var(--green)' : 'var(--orange)'}">${c.ok ? '✓' : '○'}</b> ${esc(c.name)}${!c.ok && c.go ? ` <button class="ghost" data-go="${esc(c.go)}" style="padding:0 6px;font-size:12px">Fix</button>` : ''}</li>`).join('')}</ul>
      <p class="muted" style="font-size:12px">SPRS score, CMMC target and FAR 52.204-21 come from the APEX Accelerator tab. Capability statement and insurance come from the document vault.</p>
      <div class="bar"><button class="ghost" id="rdCopy">Copy readiness summary</button><span class="muted">${esc(U.rmsg)}</span></div></div>
    <div class="cgcard"><h4>Your systems</h4><div style="display:grid;gap:8px">
      ${lab('Accounting system', `<input id="rdAcct" value="${esc(v.accounting || '')}" placeholder="e.g. QuickBooks Online with job costing">`)}
      ${lab('Ready for a government audit (costs tracked by contract, unallowable costs kept apart)', sel('rdAudit', v.auditReady, [['', 'Not answered'], ['yes', 'Yes'], ['working', 'Working on it'], ['no', 'No']]))}
      ${lab('Timekeeping', `<input id="rdTime" value="${esc(v.timekeeping || '')}" placeholder="e.g. daily timesheets by contract and labor category">`)}
      ${lab('Invoicing', `<input id="rdInv" value="${esc(v.invoicing || '')}" placeholder="e.g. monthly invoices with hours backup, within 5 days of month end">`)}
      ${lab('Defense data safeguards (DFARS 252.204-7012)', sel('rdCyber', v.cyber7012, [['', 'Not answered'], ['yes', 'In place'], ['working', 'Working on it'], ['no', 'No'], ['na', 'Not doing defense work']]))}
      ${lab('Insurance limits', `<input id="rdIns" value="${esc(v.insuranceLimits || '')}" placeholder="e.g. $1M general liability, $1M professional/cyber">`)}
      ${lab('Quality and reporting process', `<textarea id="rdQual" rows="2" placeholder="e.g. weekly status report, code review before every release">${esc(v.quality || '')}</textarea>`)}
      ${lab('Why a prime should pick you', `<textarea id="rdDiff" rows="2" placeholder="One or two plain sentences">${esc(v.differentiator || '')}</textarea>`)}
      <div class="bar"><button class="pri" id="rdSave">Save</button></div></div></div>
  </div>`;
}
function readyText() {
  const R = U.ready || {}, f = R.facts || {};
  const L = [];
  if (f.uei) L.push(`UEI ${f.uei}${f.cage ? ', CAGE ' + f.cage : ''}`);
  if ((f.naics || []).length) L.push('NAICS ' + f.naics.join(', '));
  if (f.sizeStatus) L.push(f.sizeStatus);
  if (f.auditReady === 'yes') L.push(`Accounting ready for a government audit${f.accounting ? ' (' + f.accounting + ')' : ''}`);
  if (f.timekeeping) L.push('Timekeeping: ' + f.timekeeping);
  if (f.invoicing) L.push('Invoicing: ' + f.invoicing);
  if (f.far52204_21) L.push('Basic cyber safeguards in place (FAR 52.204-21)');
  if (f.sprsScore !== null && f.sprsScore !== undefined && f.sprsScore !== '') L.push(`SPRS score ${f.sprsScore}${f.sprsDate ? ' (posted ' + f.sprsDate + ')' : ''}`);
  if (f.cmmcTarget) L.push('CMMC: ' + f.cmmcTarget);
  if (f.cyber7012 === 'yes') L.push('DFARS 252.204-7012 safeguards in place');
  if (f.insuranceLimits) L.push('Insurance: ' + f.insuranceLimits);
  if (f.quality) L.push('Quality: ' + f.quality);
  if (f.differentiator) L.push(f.differentiator);
  return L.map(x => '- ' + x).join('\n');
}

function render() {
  const nb = Object.values(S.opps).filter(o => (o.sub || {}).pwin >= 35 && !['submitted', 'won', 'lost'].includes(o.stage)).length;
  const nn = (S.subNotices || []).filter(n => (n.sub_pwin ?? 0) >= 35 && (!n.closes || n.closes >= today())).length;
  const ct = $('#ctSub'); if (ct) ct.textContent = (nb + nn) || '';
  const el = $('#subcontract'); if (!el || S.view !== 'subcontract') return;
  if (window.CGS_SUBTAB) { U.tab = window.CGS_SUBTAB; window.CGS_SUBTAB = ''; U.open = ''; U.draft = null; }
  const T = [['bids', "Bids we can't win as prime", nb], ['notices', 'Subcontracting notices', nn], ['primes', 'Primes to team with', (S.primes || []).length], ['agree', 'Agreement review', 0], ['ready', 'Ready to sub', 0]];
  el.innerHTML = `<div class="stabs" role="tablist">${T.map(([k, l, n]) => `<button class="stab ${U.tab === k ? 'on' : ''}" role="tab" aria-selected="${U.tab === k}" data-stab="${k}">${l}<em>${n || ''}</em></button>`).join('')}</div>
    <div class="banner ok" style="margin-bottom:14px">Prime scores stay prime-only. This tab is the other side: work you could win on someone else's team. Nothing is sent to a prime without you.</div>
    ${U.tab === 'notices' ? notices() : U.tab === 'primes' ? primes() : U.tab === 'agree' ? agree() : U.tab === 'ready' ? ready() : bids()}`;
}

async function click(e) {
  const t = e.target;
  const tab = t.closest('[data-stab]'); if (tab) { U.tab = tab.dataset.stab; U.open = ''; U.draft = null; try { localStorage.setItem('cgsi-subtab', U.tab); } catch (x) {} render(); return true; }
  const dr = t.closest('[data-tdraft]'); if (dr) {
    const key = dr.dataset.tdraft + ':' + dr.dataset.id;
    if (U.open === key && U.draft) return true;
    U.open = key; U.draft = null; render();
    try { U.draft = await C.api('teaming', 'POST', { kind: dr.dataset.tdraft, id: dr.dataset.id }); } catch (err) { U.open = ''; C.note(err.message); }
    render(); return true;
  }
  const run = (btn, label, fn) => C.busy(btn, label, async () => { await fn(); await C.load(); });
  switch (t.id) {
    case 'subScore': run(t, 'Scoring with Claude…', () => C.api('subscore', 'POST', {})); return true;
    case 'subnetScan': run(t, 'Reading SBA SUBNet…', () => C.api('subnet', 'POST', { pages: 12 })); return true;
    case 'primesFind': run(t, 'Searching USAspending…', () => C.api('primes', 'POST')); return true;
    case 'tCopy': try { await navigator.clipboard.writeText(`Subject: ${$('#tSub').value}\n\n${$('#tBody').value}`); $('#tMsg').textContent = 'Copied.'; } catch (x) { $('#tBody').select(); $('#tMsg').textContent = 'Press Ctrl+C to copy.'; } return true;
    case 'tMail': e.preventDefault(); location.href = 'mailto:' + enc($('#tTo').value.trim()) + '?subject=' + enc($('#tSub').value) + '&body=' + enc($('#tBody').value); return true;
    case 'agRun': { const text = $('#agText').value; if (text.trim().length < 400) { U.rerr = 'Paste the full agreement text first.'; render(); return true; } U.rerr = ''; t.disabled = true; t.textContent = 'Reviewing…'; try { U.review = await C.api('agreement', 'POST', { text, role: $('#agRole').value }); } catch (err) { U.rerr = err.message; } render(); return true; }
    case 'rdSave': C.busy(t, 'Saving…', async () => { try { await C.api('subready', 'PUT', { accounting: $('#rdAcct').value, auditReady: $('#rdAudit').value, timekeeping: $('#rdTime').value, invoicing: $('#rdInv').value, cyber7012: $('#rdCyber').value, insuranceLimits: $('#rdIns').value, quality: $('#rdQual').value, differentiator: $('#rdDiff').value }); U.ready = await C.api('subready'); U.rmsg = 'Saved.'; } catch (err) { U.rmsg = err.message; } render(); }); return true;
    case 'rdCopy': { const txt = readyText(); try { await navigator.clipboard.writeText(txt); U.rmsg = 'Copied.'; } catch (x) { U.rmsg = txt; } render(); return true; }
    case 'tClose': U.open = ''; U.draft = null; render(); return true;
  }
  return false;
}
document.addEventListener('change', async e => {
  const s = e.target.closest?.('.tstat');
  if (s) { try { await C.api('teaming/' + enc(s.dataset.id), 'PATCH', { kind: s.dataset.kind, status: s.value }); await C.load(); } catch (err) { C.note(err.message); } return; }
  const c = e.target.closest?.('.pcontact');
  if (c) { try { await C.api('teaming/' + enc(c.dataset.id), 'PATCH', { kind: 'prime', [c.dataset.f]: c.value.trim() }); await C.load(); } catch (err) { C.note(err.message); } return; }
  if (e.target.id === 'subFit') { U.fitOnly = e.target.checked; render(); }
});

/* Chain onto the existing view hooks. */
const X = window.CGSX || {};
window.CGSX = {
  ...X,
  titles: { ...(X.titles || {}), subcontract: ['Subcontractor', "Bids you can't win alone, primes' subcontracting notices, and primes to team with."] },
  render(v) { X.render?.(v); render(); },
  async click(e) { if (S.view === 'subcontract' && await click(e)) return true; return X.click ? X.click(e) : false; },
};
})();
