/* After the bid: debriefing and protest deadlines, the debriefing request letter and a lessons log (Requirements view, lost or submitted bids).
   Before the bid: the price volume build-up with wrap rates, option years, price-to-win and wage determination checks (Submission view). */
(() => {
const C = window.CGS; const { S, $, esc } = C; const K = window.CGSCalc;
const enc = encodeURIComponent;
const U = { price: {}, letter: {}, bench: {}, msg: '' };
const today = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
const money = n => (n || n === 0) && isFinite(n) ? '$' + Math.round(n).toLocaleString('en-US') : '—';
const money2 = n => isFinite(n) ? '$' + n.toFixed(2) : '—';
const fmtDate = s => s ? new Date(s + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }) : '';
const val = id => { const e = $('#' + id); return e ? (e.type === 'checkbox' ? e.checked : e.value.trim()) : ''; };

/* ---------------- debriefs and protests ---------------- */
function readDebrief() {
  return { kind: val('dbKind'), dod: val('dbDod'), setAside: val('dbSet'), orderOver75: val('dbOver'), notice: val('dbNotice') || 'award',
    noticeDate: val('dbNoticeDate'), requested: val('dbReq'), offered: val('dbOff'), held: val('dbHeld'), answered: val('dbAns'),
    lessons: { strengths: val('lsStr'), weaknesses: val('lsWeak'), ourPrice: val('lsOur'), lessons: val('lsLess') } };
}
function guessKind(o) {
  if (/NJSTART/i.test(o.source)) return 'nj';
  if (['Public Purchase', 'IonWave'].includes(o.source)) return 'state';
  if (/GSA|schedule|8\.4/i.test((o.type || '') + ' ' + (o.title || ''))) return 'far8';
  if (/task order|delivery order|IDIQ|BPA call/i.test((o.type || '') + ' ' + (o.title || ''))) return 'far16';
  return 'far15';
}
const isDod = o => /defense|army|navy|air force|marine|DLA|DISA|DOD|space force/i.test(o.agency || '');
function timeline(x) {
  const r = K.deadlines(x); const t = today();
  if (!r.list.length) return `<p class="muted">${esc(r.warn[0] || 'Enter the notice date to see your deadlines.')}</p>`;
  return `<div class="scroll"><table class="stack"><thead><tr><th>Deadline</th><th>Do this</th><th>Rule</th></tr></thead><tbody>${r.list.map(d => {
    const left = K.daysLeft(d.date, t); const c = left < 0 ? 'var(--mute)' : left <= 2 ? 'var(--red)' : left <= 5 ? 'var(--orange)' : 'var(--green)';
    return `<tr><td data-l="Deadline" class="nowrap"><b style="color:${c}">${esc(fmtDate(d.date))}</b><small>${left < 0 ? 'passed' : left === 0 ? 'today' : left + ' day' + (left === 1 ? '' : 's') + ' left'}</small></td><td data-l="Do this"><b>${esc(d.label)}</b><small>${esc(d.note)}</small></td><td data-l="Rule" class="nowrap">${esc(d.rule)}</td></tr>`;
  }).join('')}</tbody></table></div>${r.warn.map(w => `<p class="muted" style="margin:6px 0 0">• ${esc(w)}</p>`).join('')}`;
}
function coOf(o) { return (o.contacts || []).find(c => /contracting officer|CO\b|contract specialist|buyer|procurement/i.test((c.role || '') + ' ' + (c.title || ''))) || (o.contacts || [])[0] || {}; }
function letter(o, x) {
  const p = S.profile || {}; const co = coOf(o);
  const fed = !['nj', 'state'].includes(x.kind);
  const pre = x.notice === 'exclusion';
  const rule = x.kind === 'far15' ? (pre ? 'FAR 15.505(a)(1)' : 'FAR 15.506(a)(1)') : x.kind === 'far16' ? 'FAR 16.505(b)(6)' : x.kind === 'far8' ? 'FAR 8.405-2(d)' : x.kind === 'far13' ? 'FAR 13.106-3(d)' : '';
  const what = !fed ? 'a debriefing on our proposal' : ['far8', 'far13'].includes(x.kind) ? 'a brief explanation of the basis for award' : pre ? 'a pre-award debriefing' : 'a post-award debriefing';
  const subject = `Request for ${what.replace(/^an? /, '')}: ${o.number || o.title}`;
  const items = pre
    ? ["the agency's evaluation of the significant elements in our proposal", 'a summary of the reasons our proposal was excluded from the competitive range', 'reasonable responses to relevant questions about whether source selection procedures were followed']
    : ['the significant weaknesses or deficiencies in our proposal, if any', 'the overall evaluated cost or price and technical rating of the successful offeror and of our proposal, and past performance information on our firm', 'the overall ranking of all offerors, if one was developed', 'a summary of the rationale for the award', 'reasonable responses to relevant questions about whether source selection procedures were followed'];
  const body = `${co.name ? 'Dear ' + co.name + ',' : 'Dear Contracting Officer,'}

${p.legalName || 'Our company'} submitted a proposal for ${o.title}${o.number ? ' (' + o.number + ')' : ''}. We received notice of ${pre ? 'our exclusion from the competitive range' : 'the award'} on ${fmtDate(x.noticeDate) || '[date]'}.

${rule ? `Under ${rule}, we` : 'We'} request ${what}. We can take it by phone, video or in writing, whichever works best for you.

Please cover:
${items.map(i => '- ' + i).join('\n')}
${fed && x.dod && !pre ? '\nWe also ask for the chance to submit follow-up questions within two business days, as DFARS 215.506-70 allows.\n' : ''}
We want to learn from this and compete better next time. Thank you for your time.

${p.contact || 'Name'}
${p.legalName || ''}${p.uei ? '\nUEI ' + p.uei : ''}${p.cage ? ' · CAGE ' + p.cage : ''}`;
  return { to: co.email || '', subject, body };
}
function debriefPanel(o) {
  const el = $('#contract'); if (!el || !['lost', 'submitted'].includes(o.stage) || $('#dbPanel')) return;
  const d = o.debrief || {}; const ls = d.lessons || {};
  const x = { kind: d.kind || guessKind(o), dod: d.dod ?? isDod(o), setAside: d.setAside ?? !!o.set_aside, orderOver75: !!d.orderOver75, notice: d.notice || (o.stage === 'lost' ? 'award' : 'exclusion'), noticeDate: d.noticeDate || '', requested: d.requested || '', offered: d.offered || '', held: d.held || '', answered: d.answered || '' };
  const L = U.letter[o.id];
  const dt = (id, l, v, hint) => `<div class="field"><label for="${id}">${l}</label><input type="date" id="${id}" value="${esc(v)}">${hint ? `<small class="muted">${hint}</small>` : ''}</div>`;
  let h = `<div class="panel" id="dbPanel"><h4>Debriefing and protest deadlines <small>the clocks start the day you are notified</small></h4>
  <p class="muted">${o.stage === 'lost' ? 'Losing starts short, strict deadlines. Ask for a debriefing in time and you keep the right to protest later, and you learn what to fix for the next bid.' : 'If the agency tells you that you were cut from the competitive range, or that someone else won, enter that date here right away.'}</p>
  <div class="grid2">
    <div class="field"><label for="dbKind">Type of buy</label><select id="dbKind">${Object.entries(K.KINDS).map(([k, l]) => `<option value="${k}" ${x.kind === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></div>
    <div class="field"><label for="dbNotice">What you were told</label><select id="dbNotice"><option value="award" ${x.notice === 'award' ? 'selected' : ''}>Award went to someone else</option><option value="exclusion" ${x.notice === 'exclusion' ? 'selected' : ''}>We were excluded before award</option></select></div>
    ${dt('dbNoticeDate', 'Date you received the notice', x.noticeDate)}
    ${dt('dbReq', 'Date you asked for a debriefing', x.requested)}
    ${dt('dbOff', 'Debriefing date the agency offered', x.offered)}
    ${dt('dbHeld', 'Date the debriefing was held', x.held)}
    ${x.dod ? dt('dbAns', 'Date the agency answered follow-up questions', x.answered, 'DoD only') : ''}
  </div>
  <div class="bar"><label class="chk"><input type="checkbox" id="dbDod" ${x.dod ? 'checked' : ''}><span>Defense agency</span></label><label class="chk"><input type="checkbox" id="dbSet" ${x.setAside ? 'checked' : ''}><span>Small business set-aside</span></label>${x.kind === 'far16' ? `<label class="chk"><input type="checkbox" id="dbOver" ${x.orderOver75 ? 'checked' : ''}><span>Order over $7.5 million</span></label>` : ''}</div>
  <div id="dbOut">${timeline(x)}</div>
  <h5 style="margin:14px 0 4px">Lessons from this bid</h5>
  <div class="grid2">
    <div class="field"><label for="lsStr">Strengths they named</label><textarea id="lsStr" rows="3">${esc(ls.strengths || '')}</textarea></div>
    <div class="field"><label for="lsWeak">Weaknesses or deficiencies they named</label><textarea id="lsWeak" rows="3">${esc(ls.weaknesses || '')}</textarea></div>
    <div class="field"><label for="lsOur">Our total price ($)</label><input id="lsOur" inputmode="decimal" value="${esc(ls.ourPrice || '')}" placeholder="${o.price && o.price.total ? Math.round(o.price.total) : ''}"><small class="muted">${o.award_amount ? 'Winning price ' + money(o.award_amount) : 'Add the winning price in the loss record above to compare.'}</small></div>
    <div class="field"><label for="lsLess">What we will do differently</label><textarea id="lsLess" rows="3">${esc(ls.lessons || '')}</textarea><small class="muted">The go / no-go review reads these on your next bid with this agency.</small></div>
  </div>
  <div class="bar"><button class="pri" id="dbSave">Save dates and lessons</button><button class="ghost" id="dbLetter">Draft the debriefing request</button><span id="dbMsg" class="muted">${esc(U.msg)}</span></div>
  ${L ? `<div class="mail"><div class="field"><label for="dbTo">To</label><input id="dbTo" value="${esc(L.to)}" placeholder="contracting officer's email"></div><div class="field"><label for="dbSub">Subject</label><input id="dbSub" value="${esc(L.subject)}"></div><div class="field"><label for="dbBody">Message</label><textarea id="dbBody" rows="16">${esc(L.body)}</textarea></div><div class="bar"><button class="ghost" id="dbCopy">Copy</button><button class="pri" id="dbOpen">Open in email</button><span class="muted">Send it in writing, and keep the sent copy: it is your proof of a timely request.</span></div></div>` : ''}
  <p class="muted" style="font-size:12px">Deadlines follow the FAR, GAO's rules and federal holidays, counted in calendar days unless marked. They are a guide, not legal advice. Confirm a protest with procurement counsel or your APEX Accelerator counselor.</p></div>`;
  el.insertAdjacentHTML('beforeend', h);
  U.msg = '';
}

/* ---------------- price volume ---------------- */
const blankLine = () => ({ cat: '', rate: '', hours: '', wd: '' });
function modelOf(o) {
  if (U.price[o.id]) return U.price[o.id];
  const m = o.price || {};
  const med = o.market && o.market.stats && o.market.stats.median;
  return (U.price[o.id] = { years: m.years ?? 5, esc: m.esc ?? 3, fringe: m.fringe ?? 30, overhead: m.overhead ?? 15, ga: m.ga ?? 10, fee: m.fee ?? 8, odc: m.odc ?? '', ptw: m.ptw ?? (med ? Math.round(med) : ''), lines: (m.lines && m.lines.length ? m.lines : [blankLine(), blankLine()]).map(l => ({ ...l })) });
}
function priceOut(o) {
  const m = modelOf(o); const r = K.price(m); const st = o.market && o.market.stats;
  const yl = i => i === 0 ? 'Base year' : 'Option ' + i;
  let h = `<div class="kpis">${[['Wrap rate', r.wrap.toFixed(3) + '×'], ['Total price', money(r.total)], ['Hours, all years', Math.round(r.hours).toLocaleString('en-US')], ['Against price-to-win', r.gap === null ? 'Set a target' : (r.gap > 0 ? '+' : '') + (r.gap * 100).toFixed(1) + '%']].map(([l, v]) => `<div><small>${l}</small><b>${esc(v)}</b></div>`).join('')}</div>`;
  if (r.gap !== null) h += `<p class="${r.gap > 0.05 ? '' : 'muted'}" style="${r.gap > 0.05 ? 'color:var(--orange)' : ''}">${r.gap > 0.05 ? `You are ${(r.gap * 100).toFixed(0)}% over your price-to-win. Look at hours first, then fee, then the labor mix.` : r.gap < -0.15 ? `You are ${Math.abs(r.gap * 100).toFixed(0)}% under your price-to-win. Check you have not left out hours or costs: an unrealistically low price can be marked down.` : 'Within reach of your price-to-win.'}</p>`;
  if (st && st.count) h += `<p class="muted">Comparable past awards on USAspending: median ${money(st.median)}, middle half ${money(st.p25)} – ${money(st.p75)} (${st.count} awards).</p>`;
  if (r.belowWd) h += `<div class="banner">${r.belowWd} labor ${r.belowWd === 1 ? 'category pays' : 'categories pay'} below the wage determination minimum. Service Contract Act and Davis-Bacon minimums are the floor for the base wage, before fringe.</div>`;
  if (r.lines.length) h += `<div class="scroll"><table class="stack"><thead><tr><th>Labor category</th><th class="num">Direct</th><th class="num">Billed</th>${r.yearTotals.map((_, i) => `<th class="num">${yl(i)}</th>`).join('')}</tr></thead><tbody>${r.lines.map(l => `<tr><td data-l="Labor category" class="nm">${esc(l.cat || '(unnamed)')}${l.belowWd ? '<small style="color:var(--red)">Below wage determination</small>' : ''}${U.bench[l.cat] ? `<small>GSA ceiling median ${money2(U.bench[l.cat].median)} (${U.bench[l.cat].sample} rates) · yours ${money2(l.billed)}</small>` : ''}</td><td data-l="Direct" class="num">${money2(l.rate)}</td><td data-l="Billed" class="num">${money2(l.billed)}</td>${l.perYear.map((y, i) => `<td data-l="${yl(i)}" class="num">${money(y.total)}</td>`).join('')}</tr>`).join('')}${r.odcRow.some(v => v) ? `<tr><td data-l="Labor category" class="nm">Other direct costs</td><td></td><td></td>${r.odcRow.map((v, i) => `<td data-l="${yl(i)}" class="num">${money(v)}</td>`).join('')}</tr>` : ''}<tr><td data-l="Labor category" class="nm"><b>Total</b></td><td></td><td></td>${r.yearTotals.map((v, i) => `<td data-l="${yl(i)}" class="num"><b>${money(v)}</b></td>`).join('')}</tr></tbody></table></div>`;
  return h;
}
function pricePanel(o) {
  const el = $('#submit'); if (!el || $('#pvPanel')) return;
  const m = modelOf(o);
  const pct = (k, l, hint) => `<div class="field"><label for="pv_${k}">${l}</label><input id="pv_${k}" data-pv="${k}" inputmode="decimal" value="${esc(m[k])}">${hint ? `<small class="muted">${hint}</small>` : ''}</div>`;
  const h = `<div class="panel" id="pvPanel"><h4>Price volume <small>build the price from your costs, then test it against the market</small></h4>
  <div class="grid2">
    ${pct('years', 'Years (base plus options)', '5 = base year plus four options')}${pct('esc', 'Yearly escalation %', 'Often 2.5–3.5%')}
    ${pct('fringe', 'Fringe %', 'Benefits, payroll taxes, paid leave')}${pct('overhead', 'Overhead %', 'Facilities, supervision, tools')}
    ${pct('ga', 'G&A %', 'General and administrative')}${pct('fee', 'Fee or profit %', 'Typically 6–10% for services')}
    ${pct('odc', 'Other direct costs per year ($)', 'Travel, licenses, materials')}${pct('ptw', 'Price-to-win target ($)', o.market && o.market.stats ? 'Started from the median comparable award' : 'Run Market intel on the Requirements view for a starting point')}
  </div>
  <div class="scroll"><table class="stack"><thead><tr><th>Labor category</th><th>Direct hourly rate ($)</th><th>Hours per year</th><th>Wage determination minimum ($)</th><th></th></tr></thead><tbody>${m.lines.map((l, i) => `<tr><td data-l="Labor category"><input data-pl="${i}" data-k="cat" value="${esc(l.cat)}" placeholder="Software Developer III" aria-label="Labor category"></td><td data-l="Direct rate"><input data-pl="${i}" data-k="rate" inputmode="decimal" value="${esc(l.rate)}" aria-label="Direct hourly rate"></td><td data-l="Hours"><input data-pl="${i}" data-k="hours" inputmode="decimal" value="${esc(l.hours)}" placeholder="1880 = one full-time person" aria-label="Hours per year"></td><td data-l="WD minimum"><input data-pl="${i}" data-k="wd" inputmode="decimal" value="${esc(l.wd)}" placeholder="if the bid has one" aria-label="Wage determination minimum"></td><td class="nowrap"><button class="ghost copy" data-bench="${i}">Market rate</button><button class="ghost copy" data-pdel="${i}" aria-label="Remove row">✕</button></td></tr>`).join('')}</tbody></table></div>
  <div class="bar"><button class="ghost" id="pvAdd">Add labor category</button><a class="ghost" href="https://sam.gov/search/?index=wd" target="_blank" rel="noopener">Find the wage determination on SAM.gov</a><span class="grow"></span><button class="ghost" id="pvCsv">Download CSV</button><button class="pri" id="pvSave">Save price volume</button><span id="pvMsg" class="muted"></span></div>
  <div id="pvOut">${priceOut(o)}</div>
  <p class="muted" style="font-size:12px">Fringe and overhead apply to direct labor, G&A to all costs, and fee on top. If your accounting system uses different bases, set the rates so the wrap matches your disclosed rates.</p></div>`;
  const bar = el.querySelector('.bar'); if (bar) bar.insertAdjacentHTML('beforebegin', h); else el.insertAdjacentHTML('beforeend', h);
}
function csv(o) {
  const r = K.price(modelOf(o)); const q = v => '"' + String(v ?? '').replace(/"/g, '""') + '"';
  const yrs = r.yearTotals.map((_, i) => i === 0 ? 'Base year' : 'Option ' + i);
  const rows = [['Labor category', 'Direct rate', 'Hours per year', 'Billed rate', ...yrs], ...r.lines.map(l => [l.cat, l.rate.toFixed(2), l.hours, l.billed.toFixed(2), ...l.perYear.map(y => y.total.toFixed(2))]), ['Other direct costs', '', '', '', ...r.odcRow.map(v => v.toFixed(2))], ['Total', '', '', '', ...r.yearTotals.map(v => v.toFixed(2))], [], ['Wrap rate', r.wrap.toFixed(4)], ['Total price', r.total.toFixed(2)], ['Price-to-win', r.ptw || '']];
  const blob = new Blob([rows.map(x => x.map(q).join(',')).join('\r\n')], { type: 'text/csv' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'price-volume-' + String(o.number || o.id).replace(/[^\w-]+/g, '-') + '.csv'; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

/* ---------------- events ---------------- */
document.addEventListener('input', e => {
  const o = S.opps[S.sel]; if (!o) return; const t = e.target;
  if (t.closest && t.closest('#pvPanel')) {
    const m = modelOf(o);
    if (t.dataset.pv) m[t.dataset.pv] = t.value;
    if (t.dataset.pl !== undefined) m.lines[+t.dataset.pl][t.dataset.k] = t.value;
    const out = $('#pvOut'); if (out) out.innerHTML = priceOut(o);
  }
  if (t.closest && t.closest('#dbPanel') && /^db/.test(t.id || '')) { const out = $('#dbOut'); if (out) out.innerHTML = timeline(readDebrief()); }
});
document.addEventListener('change', e => { const t = e.target; if (['dbKind', 'dbDod'].includes(t.id)) { const o = S.opps[S.sel]; if (!o) return; o.debrief = { ...(o.debrief || {}), ...readDebrief() }; $('#dbPanel')?.remove(); debriefPanel(o); } });

async function click(e) {
  const t = e.target; const o = S.opps[S.sel]; if (!o) return false;
  const busy = (btn, label, fn) => C.busy(btn, label, fn);
  if (t.id === 'dbSave') { busy(t, 'Saving…', async () => { const d = readDebrief(); await C.api('opps/' + enc(o.id), 'PATCH', { debrief: d }); o.debrief = d; U.msg = 'Saved.'; await C.load(); }); return true; }
  if (t.id === 'dbLetter') { const d = readDebrief(); if (!d.noticeDate) { $('#dbMsg').textContent = 'Enter the date you received the notice first.'; return true; } U.letter[o.id] = letter(o, d); o.debrief = { ...(o.debrief || {}), ...d }; $('#dbPanel').remove(); debriefPanel(o); $('#dbBody')?.scrollIntoView({ block: 'center' }); return true; }
  if (t.id === 'dbCopy') { try { await navigator.clipboard.writeText(`Subject: ${$('#dbSub').value}\n\n${$('#dbBody').value}`); t.textContent = 'Copied'; } catch (x) { $('#dbBody').select(); } return true; }
  if (t.id === 'dbOpen') { location.href = 'mailto:' + enc($('#dbTo').value.trim()) + '?subject=' + enc($('#dbSub').value) + '&body=' + enc($('#dbBody').value); return true; }
  if (t.id === 'pvAdd') { modelOf(o).lines.push(blankLine()); $('#pvPanel').remove(); pricePanel(o); return true; }
  const del = t.closest('[data-pdel]'); if (del) { const m = modelOf(o); m.lines.splice(+del.dataset.pdel, 1); if (!m.lines.length) m.lines.push(blankLine()); $('#pvPanel').remove(); pricePanel(o); return true; }
  const b = t.closest('[data-bench]'); if (b) { const l = modelOf(o).lines[+b.dataset.bench]; if (!l || String(l.cat).trim().length < 3) { $('#pvMsg').textContent = 'Name the labor category first.'; return true; } busy(b, '…', async () => { try { const r = await C.api('rates?q=' + enc(l.cat) + '&small=1'); U.bench[l.cat] = r; } catch (err) { $('#pvMsg').textContent = err.message; } const out = $('#pvOut'); if (out) out.innerHTML = priceOut(o); }); return true; }
  if (t.id === 'pvCsv') { csv(o); return true; }
  if (t.id === 'pvSave') { busy(t, 'Saving…', async () => { const m = modelOf(o); const r = K.price(m); const price = { ...m, total: r.total, wrap: r.wrap, at: new Date().toISOString() }; await C.api('opps/' + enc(o.id), 'PATCH', { price }); o.price = price; delete U.price[o.id]; await C.load(); }); return true; }
  return false;
}

const X = window.CGSX || {};
window.CGSX = {
  ...X,
  afterContract(o) { X.afterContract?.(o); debriefPanel(o); },
  afterSubmit(o) { X.afterSubmit?.(o); pricePanel(o); },
  async click(e) { if (await click(e)) return true; return X.click ? X.click(e) : false; },
};
})();
