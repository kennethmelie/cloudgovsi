(() => {
const C = window.CGS; const { S, $, esc } = C;
const AREAS = [['eligibility', 'Eligibility'], ['technical', 'Technical'], ['forms', 'Forms & certifications'], ['pricing', 'Pricing'], ['pastPerformance', 'Past performance'], ['personnel', 'Personnel'], ['submission', 'Submission']];
const ST = { met: ['Met', 'var(--green)'], gap: ['Gap', 'var(--red)'], open: ['Confirm', 'var(--orange)'] };
const STEPS = ['Reading the solicitation', 'Scoring pWin as prime, no subcontractors', 'Extracting every requirement'];
let result = null, timer = null, running = false;

const dlg = document.createElement('dialog');
dlg.className = 'check';
dlg.setAttribute('aria-labelledby', 'ckTitle');
document.body.append(dlg);

function shell(body) {
  dlg.innerHTML = `<div class="ck-head"><h2 id="ckTitle">Check a solicitation</h2><button class="ghost" id="ckClose" aria-label="Close">Close</button></div><div class="ck-body">${body}</div>`;
}
function formView(err = '', url = '', text = '') {
  shell(`<form class="ck-form" id="ckForm">
    <label for="ckUrl"><b>Solicitation link</b></label>
    <input id="ckUrl" type="url" inputmode="url" placeholder="https://sam.gov/opp/…/view" value="${esc(url)}" autocomplete="off">
    <details ${text ? 'open' : ''}><summary>Page needs a login? Paste the solicitation text instead</summary><textarea id="ckText" rows="6" placeholder="Copy the solicitation from the portal and paste it here">${esc(text)}</textarea></details>
    ${err ? `<div class="banner">${esc(err)}</div>` : ''}
    <div class="bar"><button class="pri" type="submit" id="ckGo">Reveal requirements and pWin</button><span class="muted">Works with SAM.gov, NJSTART, Grants.gov, agency and city bid pages. About a minute.</span></div>
  </form>`);
  setTimeout(() => $('#ckUrl')?.focus(), 30);
}
function progress(i) {
  shell(`<p class="muted" style="margin:0">${esc($('#ckUrlHold')?.value || '')}</p><div class="ck-steps">${STEPS.map((s, n) => `<div class="${n < i ? 'done' : n === i ? 'now' : ''}">${esc(s)}</div>`).join('')}</div><p class="muted">Claude reads the full solicitation. Keep this open.</p>`);
}
function resultView() {
  const o = result.opportunity || {}; const rq = result.requirements || {}; const tabs = rq.tabs || {}; const ov = rq.overview || {};
  const th = C.threshold;
  const prime = !o.requires_subcontracting;
  const pass = o.scored_at && o.pwin >= th && prime;
  const col = !o.scored_at ? 'var(--mute)' : pass ? 'var(--green)' : o.pwin >= 70 ? '#c27a00' : 'var(--red)';
  const verdict = !o.scored_at ? 'Not scored' : !prime ? 'Needs subcontractors' : pass ? `Meets your ${th}% bar as prime` : `Below your ${th}% bar`;
  const all = Object.values(tabs).flat();
  const count = s => all.filter(x => x.status === s).length;
  let h = `<div class="ck-top"><div><h3>${esc(o.title || 'Solicitation')}</h3><div class="meta"><span>${esc(o.number || '')}</span><span>${esc(o.agency || '')}</span><span>Due ${esc(o.due || ov.due || '—')}</span><span>${esc(o.source || '')}</span>${/^https:\/\//.test(o.url || '') ? `<a href="${esc(o.url)}" target="_blank" rel="noopener">Open listing</a>` : ''}</div></div>
    <div class="ck-pwin" style="color:${col}">${o.scored_at ? o.pwin + '%' : '—'}<small>${esc(verdict)}</small></div></div>`;
  h += `<div class="why" style="margin-top:14px"><div><h4>Why it fits</h4><ul>${(o.reasons || []).map(r => `<li>${esc(r)}</li>`).join('') || '<li>None listed</li>'}</ul></div><div><h4>Gaps and risks</h4><ul>${(o.gaps || []).map(r => `<li>${esc(r)}</li>`).join('') || '<li>None listed</li>'}</ul></div></div>`;
  if (Object.keys(ov).length) h += `<div class="kpis">${[['Response due', ov.due || o.due], ['Questions due', ov.questionsDue], ['Value', ov.value], ['How to submit', ov.method]].filter(([, v]) => v).map(([l, v]) => `<div><small>${l}</small><b style="font-size:15px">${esc(v)}</b></div>`).join('')}</div>`;
  if (result.reqError) h += `<div class="banner">Requirements could not be read: ${esc(result.reqError)}. You can retry from the Requirements view.</div>`;
  if (all.length) {
    h += `<h4 style="margin:14px 0 8px">${all.length} requirements · <span style="color:var(--green)">${count('met')} met</span> · <span style="color:var(--red)">${count('gap')} gaps</span> · <span style="color:#c27a00">${count('open')} to confirm</span></h4>`;
    h += AREAS.map(([k, l]) => { const list = tabs[k] || []; if (!list.length) return ''; const g = list.filter(x => x.status === 'gap').length;
      return `<details class="ck-area" ${g ? 'open' : ''}><summary>${esc(l)} <small class="muted">${list.length}</small><span>${['met', 'gap', 'open'].map(s => { const n = list.filter(x => x.status === s).length; return n ? `<i class="tag" style="background:${ST[s][1]};font-style:normal">${n} ${ST[s][0]}</i>` : ''; }).join('')}</span></summary>${list.map(x => `<div class="req"><div>${esc(x.text)}<small>${x.mandatory ? 'Mandatory · ' : ''}${esc(x.ref)}</small></div><span class="pill" style="background:${ST[x.status][1]};min-width:0">${ST[x.status][0]}</span></div>`).join('')}</details>`; }).join('');
  }
  if ((result.others || []).length) h += `<p class="muted">${result.others.length} more opportunit${result.others.length === 1 ? 'y was' : 'ies were'} on that page and ${result.others.length === 1 ? 'is' : 'are'} now on the board.</p>`;
  h += `<div class="ck-actions"><button class="pri" id="ckApply">${pass ? 'Apply: have Claude fill the application' : 'Apply anyway: have Claude fill it'}</button><button class="ghost" id="ckOpen">Open full requirements</button><button class="ghost" id="ckAgain">Check another</button><span id="ckMsg" class="muted"></span></div>
    ${pass ? '' : `<p class="muted" style="margin:8px 0 0">${!prime ? 'This one needs subcontractors, so it falls outside prime-only bidding.' : `It scores below your ${th}% bar.`} You can still apply; the decision is yours.</p>`}`;
  shell(h);
}

async function run(url, text) {
  const hold = document.createElement('input'); hold.type = 'hidden'; hold.id = 'ckUrlHold'; hold.value = url || 'Pasted text';
  let i = 0; running = true; progress(0); dlg.append(hold);
  clearInterval(timer);
  timer = setInterval(() => { if (i < STEPS.length - 1) { i++; progress(i); dlg.append(hold); } }, 14000);
  try {
    result = await C.api('check', 'POST', { url, text });
    clearInterval(timer); running = false;
    await C.load();
    resultView();
  } catch (e) {
    clearInterval(timer); running = false;
    formView(e.message || 'Could not read that solicitation.', url, text);
  }
}

function open() { result = null; formView(); if (!dlg.open) dlg.showModal(); }
document.addEventListener('click', async e => {
  const id = e.target.id;
  if (id === 'openCheck') { open(); return; }
  if (!dlg.contains(e.target)) return;
  if (id === 'ckClose') { clearInterval(timer); dlg.close(); return; }
  if (id === 'ckAgain') { open(); return; }
  const o = result && result.opportunity;
  if (id === 'ckOpen' && o) { dlg.close(); S.sel = o.id; S.tab = 'overview'; C.go('contract'); return; }
  if (id === 'ckApply' && o) {
    C.busy(e.target, 'Claude is filling the application…', async () => {
      $('#ckMsg').textContent = 'Drafting every section from your profile and document library. This takes a minute or two.';
      await C.api('draft/' + encodeURIComponent(o.id), 'POST', { answers: {} });
      await C.load();
      dlg.close(); S.sel = o.id; C.go('submit');
    });
  }
});
document.addEventListener('submit', e => {
  if (e.target.id !== 'ckForm') return;
  e.preventDefault();
  const url = $('#ckUrl').value.trim(), text = ($('#ckText')?.value || '').trim();
  if (!url && !text) { formView('Paste a link, or the solicitation text.'); return; }
  if (url && !/^https:\/\//i.test(url)) { formView('Use a full link starting with https://', url, text); return; }
  run(url, text);
});
dlg.addEventListener('click', e => { if (e.target === dlg && !running) dlg.close(); });
dlg.addEventListener('cancel', e => { if (running) e.preventDefault(); });
dlg.addEventListener('close', () => clearInterval(timer));

// Open straight from a link: https://cloudgovsi.com/app/#check
if (location.hash === '#check') { let n = 0; const w = setInterval(() => { if (!$('#app').hidden && S.email) { clearInterval(w); open(); } else if (++n > 40) clearInterval(w); }, 250); }
})();
