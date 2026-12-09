/* First Win tab: shortlist, playbook and per-bid runbooks from the first-win engine (/api/firstwin). */
(() => {
const C = window.CGS; const { S, $, esc } = C;
const enc = encodeURIComponent;
const U = { tab: 'playbook', data: null, sel: '', loading: false, err: '' };
try { U.tab = localStorage.getItem('cgsi-fwtab') || 'playbook'; } catch (e) {}
const LANEC = { setaside: '#00c875', cso: '#a25ddc', simplified: '#579bfc', state: '#037f4c', rfi: '#fdab3d', open: '#c4c4c4' };
const lanePill = (k, n) => `<span class="pill" style="background:${LANEC[k] || '#c4c4c4'};min-width:0">${esc(n || k)}</span>`;
const EFF = { low: '#00c875', medium: '#fdab3d', high: '#df2f4a' };
const day = d => d ? new Date(d + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }) : '—';
const ago = t => t ? new Date(t).toLocaleString() : 'never';

async function fetchState() {
  U.loading = true; U.err = '';
  try { U.data = await C.api('firstwin'); } catch (e) { U.err = e.message; }
  U.loading = false;
  const ids = Object.keys((U.data || {}).runbooks || {});
  if (!U.sel || !ids.includes(U.sel)) U.sel = ((U.data || {}).playbook?.focus || []).find(i => ids.includes(i)) || ids[0] || '';
  render();
}

function title(id) { const s = (U.data.shortlist || []).find(x => x.id === id); return s ? s.title : (S.opps[id] || {}).title || id; }

function playbook() {
  const P = U.data.playbook || {};
  if (!P.headline) return `<div class="empty"><b>No playbook yet.</b><br>The engine reads your open bids and capture profile, then writes which lanes to run, the gaps to close and a 30/60/90-day plan, plus a dated runbook for each focus bid.<br><br><button class="pri" id="fwAll">Build playbook and runbooks</button></div>`;
  const focus = (P.focus || []).map(id => { const s = (U.data.shortlist || []).find(x => x.id === id) || {}; const rb = U.data.runbooks[id];
    const next = rb ? rb.steps.find(x => !x.done) : null;
    return `<div class="card" style="--cc:${LANEC[s.lane] || 'var(--blue)'}"><div>${lanePill(s.lane, s.laneName)}</div><h3>${esc(title(id))}</h3><p>${esc(s.agency || s.source || '')} · due ${esc(s.due || '—')}${s.left != null ? ` · ${s.left} day${s.left === 1 ? '' : 's'} left` : ''}</p><div class="fwnum"><b>${s.pwin ?? '—'}%</b> pWin as prime</div>${next ? `<p><b>Next:</b> ${esc(next.title)} · ${day(next.due)}</p>` : ''}<button class="${rb ? 'ghost' : 'pri'}" data-fwrun="${esc(id)}">${rb ? 'Open runbook' : 'Build runbook'}</button></div>`; }).join('');
  return `<div class="fwhead"><h2>${esc(P.headline)}</h2><p class="muted">Built ${esc(ago(U.data.playbookAt))}. Rebuilt every morning from that day's bids.</p></div>
  <h3 class="gh">Go after these first</h3><div class="cards">${focus}</div>
  <h3 class="gh">Lanes to run</h3><div class="cards">${(P.lanes || []).map((l, i) => `<div class="card" style="--cc:${LANEC[l.lane]}"><div>${lanePill(l.lane, U.data.lanes[l.lane])} <span class="muted">#${i + 1}</span></div><p style="color:var(--ink)">${esc(l.why)}</p><ul class="fwul">${l.moves.map(m => `<li>${esc(m)}</li>`).join('')}</ul>${l.targets.length ? `<p><b>Bids:</b> ${l.targets.map(t => `<a href="#" data-fwrun="${esc(t)}">${esc(title(t))}</a>`).join('; ')}</p>` : ''}</div>`).join('')}</div>
  <div class="grid2"><div><h3 class="gh">Gaps that cost points</h3>${(P.gaps || []).map(g => `<div class="fld"><h4>${esc(g.gap)} <span class="pill" style="background:${EFF[g.effort]};min-width:0;height:22px">${esc(g.effort)} effort</span></h4><div>${esc(g.fix)}</div></div>`).join('') || '<p class="muted">None listed.</p>'}</div>
  <div><h3 class="gh">Don't</h3><ul class="fwul">${(P.avoid || []).map(a => `<li>${esc(a)}</li>`).join('')}</ul></div></div>
  <h3 class="gh">30 / 60 / 90 days</h3><div class="fwplan">${(P.plan || []).map(p => `<div><h4>${esc(p.window)}</h4><small class="muted">${esc(p.dates)}</small><ul class="fwul">${p.actions.map(a => `<li>${esc(a)}</li>`).join('')}</ul></div>`).join('')}</div>`;
}

function runbooks() {
  const R = U.data.runbooks || {}; const ids = Object.keys(R).filter(i => (U.data.shortlist || []).some(s => s.id === i) || (S.opps[i] && S.opps[i].stage !== 'nobid'));
  if (!ids.length) return `<div class="empty"><b>No runbooks yet.</b><br>Build the playbook, or pick a bid on the Shortlist and build its runbook.<br><br><button class="pri" id="fwAll">Build playbook and runbooks</button></div>`;
  const rb = R[U.sel] || R[ids[0]]; const t = U.data.today;
  const done = rb.steps.filter(s => s.done).length;
  let h = `<div class="fwchips">${ids.map(i => `<button class="${i === rb.id ? 'pri' : 'ghost'}" data-fwsel="${esc(i)}">${esc(title(i).slice(0, 48))}</button>`).join('')}</div>`;
  h += `<div class="hero"><div><div>${lanePill(rb.lane, rb.laneName)}</div><h2>${esc(rb.title)}</h2><div class="meta"><span>Due ${esc(rb.due || '—')}</span><span>${done} of ${rb.steps.length} steps done</span><span>Built ${esc(ago(rb.at))}</span>${rb.hasRequirements ? '' : '<span>Requirements not extracted yet: rebuild after extracting for sharper steps</span>'}</div>${rb.summary ? `<p style="margin:8px 0 0">${esc(rb.summary)}</p>` : ''}</div></div>`;
  h += `<div class="bar"><button class="pri" data-fwtasks="${esc(rb.id)}">Add steps to Calendar &amp; tasks</button><button class="ghost" data-fwbuild="${esc(rb.id)}">Rebuild runbook</button><button class="ghost" data-fwreq="${esc(rb.id)}">Open requirements</button><span class="muted" id="fwMsg"></span></div>`;
  h += `<ol class="fwsteps">${rb.steps.map(s => { const late = !s.done && s.due < t; const today = s.due === t;
    return `<li class="${s.done ? 'done' : late ? 'late' : today ? 'now' : ''}"><label class="chk"><input type="checkbox" data-fwstep="${esc(s.id)}" data-rb="${esc(rb.id)}" ${s.done ? 'checked' : ''}><span class="fwd">${day(s.due)}</span><b>${esc(s.title)}</b>${late ? ' <span class="pill" style="background:var(--red);min-width:0;height:22px">late</span>' : today ? ' <span class="pill" style="background:var(--blue);min-width:0;height:22px">today</span>' : ''}</label>${s.how.length ? `<ul class="fwul">${s.how.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}</li>`; }).join('')}</ol>`;
  h += `<div class="grid2"><div><h3 class="gh">Win themes</h3>${rb.winThemes.map(w => `<div class="fld"><h4>${esc(w.theme)}</h4><div class="muted">${esc(w.proof)}</div></div>`).join('') || '<p class="muted">None yet.</p>'}
    <h3 class="gh">Write to these evaluation factors</h3><ul class="fwul">${rb.evaluation.map(x => `<li>${esc(x)}</li>`).join('')}</ul></div>
    <div><h3 class="gh">Questions for the contracting officer</h3>${rb.questions.length ? `<ol class="fwul" id="fwQ">${rb.questions.map(q => `<li>${esc(q)}</li>`).join('')}</ol><button class="ghost" id="fwCopyQ">Copy questions</button>` : '<p class="muted">None open.</p>'}
    <h3 class="gh">Risks</h3>${rb.risks.map(r => `<div class="fld"><h4>${esc(r.risk)}</h4><div>${esc(r.mitigation)}</div></div>`).join('')}</div></div>`;
  return h;
}

function list() {
  const L = U.data.shortlist || [];
  if (!L.length) return '<div class="empty">No open bids you can win as prime yet. Run a scan from Discover.</div>';
  return `<p class="muted">Open bids you can self-perform, ranked by a first-win index: prime pWin plus a bonus for lanes where a firm with no federal past performance can break in (small business set-asides, CSOs, simplified acquisitions, state contracts), minus a penalty when fewer than 6 days are left.</p>
  <div class="scroll"><table class="stack"><thead><tr><th>Bid</th><th>Lane</th><th>pWin</th><th>First-win index</th><th>Left</th><th></th></tr></thead><tbody>${L.map(s => `<tr><td data-l="Bid" class="nm">${esc(s.title)}<small>${esc(s.agency || s.source)} · due ${esc(s.due || '—')}</small></td><td data-l="Lane">${lanePill(s.lane, s.laneName)}</td><td data-l="pWin">${s.pwin}%</td><td data-l="Index"><div class="pw"><span><i style="width:${s.index}%;background:${s.index >= 50 ? 'var(--green)' : s.index >= 35 ? 'var(--orange)' : 'var(--red)'}"></i></span><b>${s.index}</b></div></td><td data-l="Left" class="nowrap">${s.left == null ? '—' : s.left + 'd'}</td><td><button class="${s.hasRunbook ? 'ghost' : 'pri'}" data-fw${s.hasRunbook ? 'run' : 'build'}="${esc(s.id)}">${s.hasRunbook ? 'Open runbook' : 'Build runbook'}</button></td></tr>`).join('')}</tbody></table></div>`;
}

function render() {
  const el = $('#firstwin');
  const ct = $('#ctFw'); if (ct && U.data) { const t = U.data.today; const n = Object.values(U.data.runbooks || {}).reduce((a, r) => a + r.steps.filter(s => !s.done && s.due <= t).length, 0); ct.textContent = n || ''; }
  if (!el || S.view !== 'firstwin') return;
  if (!U.data) { el.innerHTML = U.err ? `<div class="banner">${esc(U.err)}</div>` : '<div class="empty">Loading the first-win engine…</div>'; if (!U.loading && !U.err) fetchState(); return; }
  const T = [['playbook', 'Playbook'], ['runbook', 'Runbooks', Object.keys(U.data.runbooks || {}).length], ['shortlist', 'Shortlist', (U.data.shortlist || []).length]];
  el.innerHTML = `<div class="bar"><div class="stabs" role="tablist" style="margin:0;flex:1">${T.map(([k, l, n]) => `<button class="stab ${U.tab === k ? 'on' : ''}" role="tab" aria-selected="${U.tab === k}" data-fwtab="${k}">${l}<em>${n || ''}</em></button>`).join('')}</div>${U.data.playbook?.headline ? '<button class="ghost" id="fwAll">Rebuild playbook and runbooks</button>' : ''}</div>
  ${U.err ? `<div class="banner">${esc(U.err)}</div>` : ''}
  ${U.tab === 'runbook' ? runbooks() : U.tab === 'shortlist' ? list() : playbook()}`;
}

async function build(id, btn) {
  if (btn) { btn.disabled = true; btn.textContent = 'Claude is writing the runbook…'; }
  try { await C.api('firstwin', 'POST', { action: 'runbook', id }); U.sel = id; U.tab = 'runbook'; await fetchState(); } catch (err) { U.err = err.message; render(); }
}

async function click(e) {
  const t = e.target;
  const tab = t.closest('[data-fwtab]'); if (tab) { U.tab = tab.dataset.fwtab; try { localStorage.setItem('cgsi-fwtab', U.tab); } catch (x) {} render(); return true; }
  const sel = t.closest('[data-fwsel]'); if (sel) { U.sel = sel.dataset.fwsel; render(); return true; }
  const op = t.closest('[data-fwrun]'); if (op) { e.preventDefault(); const id = op.dataset.fwrun; if (U.data.runbooks[id]) { U.sel = id; U.tab = 'runbook'; render(); } else await build(id, op); return true; }
  const b = t.closest('[data-fwbuild]'); if (b) { await build(b.dataset.fwbuild, b); return true; }
  const tk = t.closest('[data-fwtasks]'); if (tk) { tk.disabled = true; try { const r = await C.api('firstwintasks', 'POST', { id: tk.dataset.fwtasks }); await C.load(); $('#fwMsg') && ($('#fwMsg').textContent = `${r.added} steps are in Calendar & tasks.`); } catch (err) { $('#fwMsg').textContent = err.message; } tk.disabled = false; return true; }
  const rq = t.closest('[data-fwreq]'); if (rq) { S.sel = rq.dataset.fwreq; C.go('contract'); return true; }
  if (t.id === 'fwAll') { t.disabled = true; t.textContent = 'Building: playbook, then runbooks in parallel (about a minute)…';
    try { const r = await C.api('firstwin', 'POST', { action: 'all' }); if (r.failed?.length) U.err = 'Some runbooks failed: ' + r.failed.join('; '); await fetchState(); } catch (err) { U.err = err.message; render(); } return true; }
  if (t.id === 'fwCopyQ') { try { await navigator.clipboard.writeText([...document.querySelectorAll('#fwQ li')].map((l, i) => `${i + 1}. ${l.textContent}`).join('\n')); t.textContent = 'Copied'; } catch (x) { t.textContent = 'Select and copy'; } return true; }
  return false;
}
document.addEventListener('change', async e => {
  const c = e.target.closest?.('[data-fwstep]'); if (!c) return;
  const rb = U.data.runbooks[c.dataset.rb]; const s = rb && rb.steps.find(x => x.id === c.dataset.fwstep); if (s) s.done = c.checked; render();
  try { await C.api('firstwin/' + enc(c.dataset.rb), 'PATCH', { step: c.dataset.fwstep, done: c.checked }); } catch (err) { U.err = err.message; render(); }
});

const X = window.CGSX || {};
window.CGSX = {
  ...X,
  titles: { ...(X.titles || {}), firstwin: ['First Win', 'The engine that picks your best shot at a first federal award, writes the playbook, and gives each target a dated runbook.'] },
  render(v) { X.render?.(v); if (v === 'firstwin' && U.data && !U.loading && Date.now() - (U.at || 0) > 60000) { U.at = Date.now(); fetchState(); } render(); },
  async click(e) { if (S.view === 'firstwin' && await click(e)) return true; return X.click ? X.click(e) : false; },
};
// Badge: count of runbook steps due today or late.
setTimeout(() => { if (C.token) C.api('firstwin').then(d => { U.data = d; render(); }).catch(() => {}); }, 2500);
})();
