/* Campaign tab: daily quota of submission packages, metrics, artifacts and governance gates (/api/campaign). */
(() => {
const C = window.CGS; const { S, $, esc } = C;
const enc = encodeURIComponent;
const U = { data: null, open: '', loading: false, err: '', msg: '', poll: null, filter: 'active' };
const ST = {
  queued: ['Queued', '#c4c4c4'], preparing: ['Preparing', '#579bfc'], packaged: ['Checking', '#579bfc'], needs_input: ['Needs you', '#fdab3d'],
  blocked: ['Blocked', '#df2f4a'], ready: ['Ready for approval', '#a25ddc'], approved: ['Approved: submit it', '#0073ea'], submitted: ['Submitted', '#00c875'],
  rejected: ['Rejected', '#676879'], failed: ['Failed: retrying', '#df2f4a'], expired: ['Expired', '#676879'],
};
const ORDER = ['approved', 'ready', 'needs_input', 'blocked', 'preparing', 'packaged', 'queued', 'failed', 'submitted', 'rejected', 'expired'];
const LANEC = { setaside: '#00c875', cso: '#a25ddc', simplified: '#579bfc', state: '#037f4c', rfi: '#fdab3d', open: '#c4c4c4' };
const pill = (s) => `<span class="pill" style="background:${(ST[s] || ST.queued)[1]};min-width:0">${(ST[s] || [s])[0]}</span>`;
const mark = p => p === true ? '<span class="cg ok" aria-label="Pass">✓</span>' : p === false ? '<span class="cg no" aria-label="Fail">✕</span>' : '<span class="cg wait" aria-label="Pending">•</span>';
const secs = s => s == null ? '—' : s < 90 ? s + 's' : Math.round(s / 60) + ' min';

async function download(path, name) {
  const r = await fetch('/api/' + path, { headers: { authorization: 'Bearer ' + C.token } });
  if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error(j.error || 'Download failed'); }
  const fn = (r.headers.get('content-disposition') || '').match(/filename="([^"]+)"/)?.[1] || name;
  const a = document.createElement('a'); a.href = URL.createObjectURL(await r.blob()); a.download = fn; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

async function fetchState() {
  U.loading = true;
  try { U.data = await C.api('campaign'); U.err = ''; } catch (e) { U.err = e.message; }
  U.loading = false; render();
  clearTimeout(U.poll);
  if (U.data && U.data.items.some(i => ['queued', 'preparing', 'packaged'].includes(i.status)) && S.view === 'campaign') U.poll = setTimeout(fetchState, 20000);
}

function settings() {
  const s = U.data.settings; const L = U.data.lanes;
  return `<div class="cgset">
    <div class="cgdial"><label for="cgT">Submissions per day</label><div class="cgbig"><output id="cgTo">${s.daily_target}</output><small>of 13 max</small></div><input type="range" id="cgT" min="1" max="13" step="1" value="${s.daily_target}" aria-label="Daily submission target"></div>
    <div class="cggrid">
      <label class="chk cgon"><input type="checkbox" id="cgOn" ${s.enabled ? 'checked' : ''}> <b>${s.enabled ? 'Campaign on' : 'Campaign paused'}</b></label>
      <div class="field"><label for="cgP">Minimum pWin</label><input id="cgP" type="number" min="0" max="100" value="${s.min_pwin}"></div>
      <div class="field"><label for="cgD">Minimum days left</label><input id="cgD" type="number" min="1" max="30" value="${s.min_days_left}"></div>
      <div class="field"><label for="cgR">Maximum red-team risk</label><input id="cgR" type="number" min="0" max="100" value="${s.max_risk}"></div>
      <div class="field"><label for="cgA">Approver (only this person can approve)</label><input id="cgA" type="email" value="${esc(s.approver_email || '')}" placeholder="approver@yourcompany.com"></div>
      <div class="field cglanes"><label>Lanes</label><div>${Object.entries(L).map(([k, n]) => `<label class="chk"><input type="checkbox" class="cgL" value="${k}" ${s.lanes.includes(k) ? 'checked' : ''}><span class="cgsw" style="background:${LANEC[k]}"></span>${esc(n)}</label>`).join('')}</div></div>
      <label class="chk"><input type="checkbox" id="cgRef" ${s.reference_confirmed ? 'checked' : ''}> Jessie Huang has agreed to be listed as a reference</label>
    </div>
    <div class="bar" style="margin:0"><button class="pri" id="cgSave">Save settings</button><button class="ghost" id="cgRun">Run today's set now</button><span class="muted" id="cgMsg">${esc(U.msg)}</span></div>
  </div>`;
}

function kpis() {
  const m = U.data.metrics; const t = m.today; const f = m.funnel; const q = m.quality; const o = m.outcomes;
  const k = (v, l, sub) => `<div class="cgk"><b>${v ?? '—'}</b><span>${l}</span>${sub ? `<small>${sub}</small>` : ''}</div>`;
  const max = Math.max(1, ...m.days.map(d => Math.max(d.queued, U.data.settings.daily_target)));
  const W = 14 * 30, H = 110;
  const bars = m.days.map((d, i) => { const x = i * 30 + 4; const h1 = d.queued / max * (H - 20), h2 = d.ready / max * (H - 20), h3 = d.submitted / max * (H - 20);
    return `<g><rect x="${x}" y="${H - 16 - h1}" width="22" height="${h1}" rx="2" fill="var(--line)"><title>${d.day}: ${d.queued} queued</title></rect><rect x="${x}" y="${H - 16 - h2}" width="22" height="${h2}" rx="2" fill="#a25ddc"><title>${d.ready} ready</title></rect><rect x="${x + 6}" y="${H - 16 - h3}" width="10" height="${h3}" rx="2" fill="#00c875"><title>${d.submitted} submitted</title></rect>${i % 2 ? '' : `<text x="${x + 11}" y="${H - 3}" text-anchor="middle" font-size="9" fill="currentColor" opacity=".6">${d.day.slice(5)}</text>`}</g>`; }).join('');
  const ty = H - 16 - U.data.settings.daily_target / max * (H - 20);
  return `<div class="cgkpis">
    <div class="cgcard"><h4>Today</h4><div class="cgrow">${k(`${t.queued}/${t.target}`, 'queued')}${k(t.prepared, 'prepared')}${k(t.ready, 'passed gates')}${k(t.submitted, 'submitted')}</div>${t.shortfall ? `<p class="muted">Short ${t.shortfall}: not enough bids pass your filters today. Lower the minimum pWin or switch on more lanes, or wait for the morning scan.</p>` : ''}</div>
    <div class="cgcard"><h4>Quality</h4><div class="cgrow">${k(q.avgCompliance != null ? q.avgCompliance + '%' : null, 'mandatory met')}${k(q.avgRisk, 'avg risk', 'lower is better')}${k(q.gatePassRate != null ? q.gatePassRate + '%' : null, 'gate pass rate')}${k(secs(q.avgPrepSeconds), 'prep per package')}</div></div>
    <div class="cgcard"><h4>Outcomes</h4><div class="cgrow">${k(o.submitted, 'submitted', `${o.onTime} on time`)}${k(o.expectedAwards, 'awards expected')}${k(o.winRate != null ? o.winRate + '%' : null, 'win rate', `${o.won} won, ${o.lost} lost`)}${k(o.awardValue ? '$' + Math.round(o.awardValue).toLocaleString() : '$0', 'won value')}</div></div>
  </div>
  <div class="cgcard cgchart"><h4>Last 14 days <small class="muted">grey queued · violet passed gates · green submitted · dashed line daily target</small></h4><div class="scroll"><svg viewBox="0 0 ${W} ${H}" width="100%" style="min-width:380px;max-height:150px" role="img" aria-label="Campaign volume over 14 days">${bars}<line x1="0" x2="${W}" y1="${ty}" y2="${ty}" stroke="#ff2e93" stroke-dasharray="4 3"/></svg></div>
  <div class="cgfunnel">${[['queued', f.queued], ['prepared', f.prepared], ['needs you', f.needsInput], ['blocked', f.blocked], ['ready', f.ready], ['approved', f.approved], ['submitted', f.submitted], ['rejected', f.rejected], ['expired', f.expired]].map(([l, v]) => `<span><b>${v}</b> ${l}</span>`).join('')}</div></div>`;
}

function detail(i) {
  const m = i.metrics || {}; const g = i.gates || []; const o = i.opp || {};
  const auto = g.slice(0, 10); const blocking = auto.filter(x => x.pass === false || (x.pass === null && x.id !== 'reference'));
  let h = `<div class="cgdet"><div class="grid2"><div><h4>Governance gates</h4><ol class="cggates">${g.map(x => `<li>${mark(x.pass)}<div><b>${esc(x.label)}</b><small>${esc(x.detail)}</small></div></li>`).join('') || '<li>Not evaluated yet.</li>'}</ol></div>
    <div><h4>Metrics</h4><dl class="cgdl">${[['Lane', m.laneName], ['pWin as prime', m.pwin != null ? m.pwin + '%' : null], ['First-win index', m.index], ['Requirements', m.requirements], ['Mandatory met', m.mandatory ? `${m.met}/${m.mandatory} (${m.compliancePct}%)` : null], ['Known gaps', m.gaps], ['To confirm', m.open], ['Draft fields', m.fields], ['Waiting on you', m.needsInput], ['Red-team risk', m.riskScore], ['High findings', m.highFindings], ['Days left', m.daysLeft], ['Work estimate', m.effortDays ? m.effortDays + ' days' : null], ['Prep time', secs(m.prepSeconds)], ['Fingerprint', i.package_hash ? i.package_hash.slice(0, 16) + '…' : null]].map(([k, v]) => `<dt>${k}</dt><dd>${esc(v ?? '—')}</dd>`).join('')}</dl>${m.verdict ? `<p class="muted">${esc(m.verdict)}</p>` : ''}</div></div>`;
  h += `<h4>Artifacts</h4><div class="bar"><button class="pri" data-bundle="${esc(i.opportunity_id)}">Submission bundle (.zip)</button><button class="ghost" data-cgdl="docx" data-id="${esc(i.opportunity_id)}" ${m.fields ? '' : 'disabled'}>Response (.docx)</button><button class="ghost" data-cgdl="xlsx" data-id="${esc(i.opportunity_id)}" ${m.requirements ? '' : 'disabled'}>Compliance matrix (.xlsx)</button><button class="ghost" data-cggo="submit" data-id="${esc(i.opportunity_id)}">Open draft and risk review</button><button class="ghost" data-cggo="contract" data-id="${esc(i.opportunity_id)}">Open requirements</button><button class="ghost" data-cggo="firstwin" data-id="${esc(i.opportunity_id)}">Open runbook</button>${o.url && /^https:\/\//.test(o.url) ? `<a class="ghost btnlink" href="${esc(o.url)}" target="_blank" rel="noopener">Open listing ↗</a>` : ''}</div>`;
  if (!['submitted'].includes(i.status)) h += `<div class="bar"><button class="ghost" data-cgrebuild="${esc(i.opportunity_id)}">Rebuild this package from the solicitation and attachments</button></div>`;
  if (i.rejected_reason) h += `<div class="banner">${esc(i.rejected_reason)}</div>`;
  if ((m.documents || []).length) h += `<h4>Documents this bid needs</h4><ul class="fwul">${m.documents.map(d => `<li>${d.status === 'on_file' ? '✓' : d.status === 'expiring' ? '!' : '✕'} ${esc(d.name)} <span class="muted">· ${d.status === 'on_file' ? 'in the vault' : d.status === 'expiring' ? 'expires within 30 days' : d.status === 'expired' ? 'expired' : 'missing'}${d.mandatory ? '' : ' · optional'}</span></li>`).join('')}</ul><div class="bar"><button class="ghost" data-go="docs">Open the vault</button></div>`;
  if (i.error) h += `<div class="banner">Last attempt failed (${i.attempts} of 3): ${esc(i.error)}</div>`;
  if ((m.questions || []).length && !['submitted', 'rejected', 'expired'].includes(i.status)) h += `<h4>Answer these, then Claude re-drafts and re-reviews</h4>${m.questions.map(q => `<div class="field"><label for="cgq-${esc(q.id)}">${esc(q.label)}</label>${q.question ? `<small class="muted">${esc(q.question)}</small>` : ''}<input id="cgq-${esc(q.id)}" class="cgans" data-f="${esc(q.id)}"></div>`).join('')}<button class="pri" data-cgans="${esc(i.opportunity_id)}">Answer and re-draft</button>`;
  if (['ready', 'blocked', 'needs_input', 'packaged'].includes(i.status)) {
    h += `<div class="cggov"><h4>Approval</h4>${blocking.length ? `<p class="muted">Approval opens when every automated gate passes. Still open: ${blocking.map(x => esc(x.label)).join('; ')}.</p>` : ''}
      <label class="chk"><input type="checkbox" class="cgatt" data-k="reviewed"> I read the full response and the compliance matrix.</label>
      <label class="chk"><input type="checkbox" class="cgatt" data-k="certs"> The facts, prices, reps and certifications in it are true for ${esc((S.profile || {}).legalName || 'our company')}.</label>
      <label class="chk"><input type="checkbox" class="cgatt" data-k="reference"> Every person listed as a reference has agreed to be listed.</label>
      <div class="bar"><button class="pri" data-cgapprove="${esc(i.opportunity_id)}" ${blocking.length ? 'disabled' : ''}>Approve this package</button><input id="cgRej" placeholder="Reason to reject" style="max-width:280px"><button class="ghost" data-cgreject="${esc(i.opportunity_id)}">Reject</button></div></div>`;
  }
  if (i.status === 'approved') h += `<div class="cggov"><h4>Submit on the portal yourself, then record it</h4><p class="muted">Approved by ${esc(i.approved_by)}. Any edit to the draft or requirements now voids this approval. CloudGovSI never presses submit.</p>
    <div class="grid2"><input id="cgConf" placeholder="Portal confirmation number"><label class="chk"><input type="checkbox" id="cgSelf"> I pressed submit on the portal myself</label></div>
    <div class="bar"><button class="pri" data-cgsub="${esc(i.opportunity_id)}">Record as submitted</button></div></div>`;
  return h + '</div>';
}

function items() {
  const all = U.data.items; const act = all.filter(i => !['submitted', 'rejected', 'expired'].includes(i.status));
  const list = (U.filter === 'active' ? act : U.filter === 'done' ? all.filter(i => !act.includes(i)) : all).slice().sort((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status) || String(a.opp?.due || '9').localeCompare(String(b.opp?.due || '9')));
  let h = `<div class="bar"><h3 class="gh" style="margin:0">Packages</h3><span class="grow"></span>${[['active', `Active (${act.length})`], ['done', 'Done'], ['all', 'All']].map(([k, l]) => `<button class="${U.filter === k ? 'pri' : 'ghost'}" data-cgf="${k}">${l}</button>`).join('')}</div>`;
  if (!list.length) return h + `<div class="empty">${all.length ? 'Nothing here.' : 'No packages yet. Turn the campaign on, set the daily number and press Run today\'s set now. After that it runs every morning, and packages are prepared every 10 minutes.'}</div>`;
  h += `<div class="scroll"><table class="stack"><thead><tr><th>Bid</th><th>Status</th><th>Due</th><th>Mandatory met</th><th>Risk</th><th>Needs you</th><th>Queued</th></tr></thead><tbody>${list.map(i => { const m = i.metrics || {}; const o = i.opp || {};
    return `<tr class="row" data-cgopen="${esc(i.opportunity_id)}" style="--gc:${LANEC[m.lane] || '#c4c4c4'}"><td data-l="Bid" class="nm">${esc(o.title || i.opportunity_id)}<small>${esc(m.laneName || '')} · ${esc(o.agency || o.source || '')}</small></td><td data-l="Status">${pill(i.status)}</td><td data-l="Due" class="nowrap">${esc(o.due || 'open')}</td><td data-l="Mandatory met">${m.compliancePct != null ? m.compliancePct + '%' : '—'}</td><td data-l="Risk">${m.riskScore ?? '—'}</td><td data-l="Needs you">${m.needsInput || 0}</td><td data-l="Queued" class="nowrap">${esc(i.day)}</td></tr>${U.open === i.opportunity_id ? `<tr><td colspan="7" class="cgdetcell">${detail(i)}</td></tr>` : ''}`; }).join('')}</tbody></table></div>`;
  return h;
}

function render() {
  const ct = $('#ctCamp'); if (ct && U.data) { const n = U.data.items.filter(i => ['ready', 'approved', 'needs_input'].includes(i.status)).length; ct.textContent = n || ''; }
  const el = $('#campaign'); if (!el || S.view !== 'campaign') return;
  if (!U.data) { el.innerHTML = U.err ? `<div class="banner">${esc(U.err)}</div>` : '<div class="empty">Loading the campaign…</div>'; if (!U.loading && !U.err) fetchState(); return; }
  el.innerHTML = `${U.err ? `<div class="banner">${esc(U.err)}</div>` : ''}
    <div class="banner ok">Agents prepare each package. Gates check it. You approve it, then you submit it on the portal. Approval is tied to the package's fingerprint: edit anything and it has to be approved again.</div>
    ${settings()}${kpis()}${items()}`;
}

async function click(e) {
  const t = e.target;
  const f = t.closest('[data-cgf]'); if (f) { U.filter = f.dataset.cgf; render(); return true; }
  const op = t.closest('[data-cgopen]'); if (op && !t.closest('.cgdet')) { U.open = U.open === op.dataset.cgopen ? '' : op.dataset.cgopen; render(); if (U.open) C.api('campaign', 'POST', { action: 'evaluate', id: U.open }).then(fetchState).catch(() => {}); return true; }
  const dl = t.closest('[data-cgdl]'); if (dl) { download(`export/${enc(dl.dataset.id)}?format=${dl.dataset.cgdl}`, dl.dataset.cgdl === 'docx' ? 'response.docx' : 'compliance-matrix.xlsx').catch(err => { U.err = err.message; render(); }); return true; }
  const gg = t.closest('[data-cggo]'); if (gg) { S.sel = gg.dataset.id; C.go(gg.dataset.cggo); return true; }
  const run = async (btn, label, fn) => { btn.disabled = true; const old = btn.textContent; btn.textContent = label; try { await fn(); U.err = ''; } catch (err) { U.err = err.message; } btn.textContent = old; btn.disabled = false; await fetchState(); };
  const an = t.closest('[data-cgans]'); if (an) { const answers = {}; document.querySelectorAll('.cgans').forEach(x => { if (x.value.trim()) answers[x.dataset.f] = x.value.trim(); }); run(an, 'Claude is re-drafting and re-reviewing…', () => C.api('campaign', 'POST', { action: 'answers', id: an.dataset.cgans, answers })); return true; }
  const ap = t.closest('[data-cgapprove]'); if (ap) { const attest = {}; document.querySelectorAll('.cgatt').forEach(x => attest[x.dataset.k] = x.checked); run(ap, 'Approving…', () => C.api('campaign', 'POST', { action: 'approve', id: ap.dataset.cgapprove, attest })); return true; }
  const rbd = t.closest('[data-cgrebuild]'); if (rbd) { run(rbd, 'Queued: rebuilding now…', async () => { await C.api('campaign', 'POST', { action: 'rebuild', id: rbd.dataset.cgrebuild }); await C.api('campaign', 'POST', { action: 'work', max: 1 }); }); return true; }
  const rj = t.closest('[data-cgreject]'); if (rj) { run(rj, 'Rejecting…', () => C.api('campaign', 'POST', { action: 'reject', id: rj.dataset.cgreject, reason: $('#cgRej')?.value || '' })); return true; }
  const sb = t.closest('[data-cgsub]'); if (sb) { run(sb, 'Recording…', async () => { await C.api('campaign', 'POST', { action: 'submitted', id: sb.dataset.cgsub, confirmation: $('#cgConf').value.trim(), selfSubmitted: $('#cgSelf').checked }); await C.load(); }); return true; }
  if (t.id === 'cgSave') { run(t, 'Saving…', async () => { await C.api('campaign', 'PUT', {
    enabled: $('#cgOn').checked, daily_target: +$('#cgT').value, min_pwin: +$('#cgP').value, min_days_left: +$('#cgD').value, max_risk: +$('#cgR').value,
    approver_email: $('#cgA').value, reference_confirmed: $('#cgRef').checked, lanes: [...document.querySelectorAll('.cgL:checked')].map(x => x.value) }); U.msg = 'Saved.'; }); return true; }
  if (t.id === 'cgRun') { run(t, 'Planning and preparing the first packages (a few minutes)…', async () => { const r = await C.api('campaign', 'POST', { action: 'run', max: 3 }); U.msg = `Queued ${r.plan.queued} today${r.plan.shortfall ? `, short ${r.plan.shortfall}` : ''}. Prepared ${r.work.worked}; the rest are prepared every 10 minutes.`; }); return true; }
  return false;
}
document.addEventListener('input', e => { if (e.target.id === 'cgT') { const o = $('#cgTo'); if (o) o.textContent = e.target.value; } });

const X = window.CGSX || {};
window.CGSX = {
  ...X,
  titles: { ...(X.titles || {}), campaign: ['Submission campaign', 'A set number of complete, governed submission packages every day, with the metrics to prove it.'] },
  render(v) { X.render?.(v); if (v === 'campaign' && U.data && !U.loading && Date.now() - (U.at || 0) > 30000) { U.at = Date.now(); fetchState(); } render(); },
  async click(e) { if (S.view === 'campaign' && await click(e)) return true; return X.click ? X.click(e) : false; },
};
setTimeout(() => { if (C.token) C.api('campaign').then(d => { U.data = d; render(); }).catch(() => {}); }, 3000);
})();
