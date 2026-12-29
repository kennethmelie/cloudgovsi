(() => {
const C = window.CGS; const { S, $, $$, esc } = C;
const enc = encodeURIComponent;
const today = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
const money = n => n ? '$' + Math.round(n).toLocaleString('en-US') : '—';
const safeUrl = u => /^https:\/\//.test(u || '') ? u : '';
const UI = { mode: 'table', fSource: '', fDecision: '', fSet: '', fQ: '', cal: null, recompetes: null, draftMail: null, newKey: '' };
try { UI.mode = localStorage.getItem('cgsi-mode') || 'table'; } catch (e) {}
const DEC = { go: ['Go', 'var(--green)'], conditional: ['Conditional', 'var(--orange)'], nogo: ['No go', 'var(--red)'] };
const KINDS = [['past_performance', 'Past performance'], ['capability', 'Capability statement'], ['resume', 'Resume'], ['proposal', 'Prior proposal'], ['certification', 'Certification'], ['other', 'Other']];

const download = (path, name) => C.download(path, name);
const md = t => esc(t || '').replace(/^#+\s*(.*)$/gm, '<b>$1</b>').replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/^[-*]\s+/gm, '• ').replace(/\n/g, '<br>');

/* ---------------- board: filters + Kanban ---------------- */
function tools() {
  const srcs = [...new Set(Object.values(S.opps).map(o => o.source))];
  $('#boardTools').innerHTML = `<div class="seg"><button class="${UI.mode === 'table' ? 'on' : ''}" data-mode="table">Table</button><button class="${UI.mode === 'kanban' ? 'on' : ''}" data-mode="kanban">Kanban</button></div>
    <select id="fSource" aria-label="Source"><option value="">All sources</option>${srcs.map(s => `<option ${UI.fSource === s ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select>
    <select id="fDecision" aria-label="Decision"><option value="">Any decision</option>${Object.entries(DEC).map(([k, v]) => `<option value="${k}" ${UI.fDecision === k ? 'selected' : ''}>${v[0]}</option>`).join('')}<option value="none" ${UI.fDecision === 'none' ? 'selected' : ''}>Not decided</option></select>
    <input id="fSet" placeholder="Set-aside contains…" value="${esc(UI.fSet)}" style="width:190px">
    <input id="fQ" type="search" placeholder="Search title, number, agency…" value="${esc(UI.fQ)}" style="width:240px" aria-label="Search bids">`;
}
function filtered(list) {
  return list.filter(o => (!UI.fSource || o.source === UI.fSource)
    && (!UI.fDecision || (UI.fDecision === 'none' ? !o.go_decision : o.go_decision === UI.fDecision))
    && (!UI.fSet || String(o.set_aside || '').toLowerCase().includes(UI.fSet.toLowerCase()))
    && (!UI.fQ || UI.fQ.toLowerCase().split(/\s+/).filter(Boolean).every(w => [o.title, o.number, o.agency, o.summary, o.naics, o.source].join(' ').toLowerCase().includes(w))));
}
function badges(o) {
  return `${o.go_decision ? `<span class="tag" style="background:${DEC[o.go_decision][1]}">${DEC[o.go_decision][0]}${o.go_score != null ? ' ' + o.go_score : ''}</span>` : ''}${o.amended_at ? '<span class="tag" style="background:var(--purple)">Amended</span>' : ''}${o.stale ? '<span class="tag" style="background:#676879">Stale</span>' : ''}`;
}
function board() {
  tools();
  if (UI.mode !== 'kanban') return false;
  const th = C.threshold;
  const all = filtered(Object.values(S.opps)).filter(o => !$('#onlyMatch').checked || (o.scored_at && o.pwin >= th && !o.requires_subcontracting) || ['write', 'ready', 'submitted', 'won'].includes(o.stage));
  $('#board').innerHTML = `<div class="kanban">${C.STAGES.map(([k, l, c]) => {
    const g = all.filter(o => (o.stage || 'new') === k).sort((a, b) => (b.pwin || 0) - (a.pwin || 0));
    return `<div class="kcol" data-stage="${k}"><h4 style="background:${c}">${l}<span>${g.length}</span></h4>${g.map(o => `<div class="kcard" draggable="true" data-id="${esc(o.id)}"><b>${esc(o.title)}</b><small>${esc(o.agency || o.source)} · due ${esc(o.due || '—')}</small><div class="kfoot">${o.scored_at ? `<span class="kp" style="color:${o.pwin >= th ? 'var(--green)' : o.pwin >= 70 ? '#c27a00' : 'var(--red)'}">${o.pwin}%</span>` : ''}${badges(o)}</div></div>`).join('') || '<div class="kempty">Drop here</div>'}</div>`;
  }).join('')}</div>`;
  return true;
}
document.addEventListener('dragstart', e => { const c = e.target.closest?.('.kcard'); if (c) e.dataTransfer.setData('text/plain', c.dataset.id); });
document.addEventListener('dragover', e => { if (e.target.closest?.('.kcol')) e.preventDefault(); });
document.addEventListener('drop', async e => {
  const col = e.target.closest?.('.kcol'); if (!col) return; e.preventDefault();
  const id = e.dataTransfer.getData('text/plain'); const stage = col.dataset.stage; if (!id || !S.opps[id] || S.opps[id].stage === stage) return;
  if (stage === 'submitted') { S.sel = id; C.go('submit'); return; } // submitted only via the attested step
  try { await C.api('opps/' + enc(id), 'PATCH', { stage }); await C.load(); } catch (err) { C.note(err.message); }
});
document.addEventListener('change', e => {
  if (e.target.id === 'fSource') { UI.fSource = e.target.value; C.render(); }
  if (e.target.id === 'fDecision') { UI.fDecision = e.target.value; C.render(); }
});
document.addEventListener('input', e => { if (e.target.id === 'fQ') { UI.fQ = e.target.value; clearTimeout(UI.tq); UI.tq = setTimeout(() => { C.render(); const i = $('#fQ'); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }, 250); return; } if (e.target.id === 'fSet') { UI.fSet = e.target.value; clearTimeout(UI.t); UI.t = setTimeout(() => { C.render(); const i = $('#fSet'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }, 350); } });

/* ---------------- pursuit tools under the requirements view ---------------- */
function afterContract(o) {
  const tasks = S.tasks.filter(t => t.opportunity_id === o.id);
  const notes = S.notes.filter(n => n.opportunity_id === o.id);
  const amends = S.amendments.filter(a => a.opportunity_id === o.id);
  const g = o.go_detail || {}; const m = o.market || {}; const cp = o.capture_plan || {};
  let h = `<h3 class="sec">Pursuit tools</h3><div class="grid2">
    <div class="field"><label for="ownerEmail">Capture owner</label><input id="ownerEmail" value="${esc(o.owner_email || '')}" placeholder="name@yourcompany.com"></div>
    <div class="field"><label for="valueEst">Estimated value</label><input id="valueEst" value="${esc(o.value_estimate || '')}" placeholder="$250,000 over 3 years"></div></div>
  <div class="bar"><button class="ghost" id="saveOwner">Save owner and value</button><span class="grow"></span>
    <button class="pri" id="runGo">${o.go_decision ? 'Re-run' : 'Run'} go / no-go</button><button class="ghost" id="runMarket">Market intel</button><button class="ghost" id="runPlan">Capture plan &amp; milestones</button><button class="ghost" id="runBrief">Executive briefing</button></div>
  <div id="toolMsg" class="muted"></div>`;
  if (['won', 'lost', 'nobid'].includes(o.stage)) h += `<div class="panel"><h4>${o.stage === 'won' ? 'Win' : o.stage === 'lost' ? 'Loss' : 'No-bid'} record</h4><div class="grid2"><div class="field"><label for="outReason">Why</label><input id="outReason" value="${esc(o.outcome_reason || '')}" placeholder="${o.stage === 'won' ? 'Best technical approach, lowest price' : 'Price, past performance, incumbent'}"></div>${o.stage !== 'nobid' ? `<div class="field"><label for="awardee">Awarded to</label><input id="awardee" value="${esc(o.awardee || (o.stage === 'won' ? (S.profile || {}).legalName || '' : ''))}"></div><div class="field"><label for="awardAmt">Award amount ($)</label><input id="awardAmt" inputmode="decimal" value="${esc(o.award_amount ?? '')}"></div>` : ''}</div><button class="ghost" id="saveOutcome">Save record</button></div>`;
  if (o.go_decision) h += `<div class="panel"><h4>Go / no-go: <span class="tag" style="background:${DEC[o.go_decision][1]}">${DEC[o.go_decision][0]}</span> score ${o.go_score}</h4><p>${esc(g.summary || '')}</p><div class="scroll"><table><thead><tr><th>Criterion</th><th>Weight</th><th>Score</th><th>Why</th></tr></thead><tbody>${(g.criteria || []).map(c => `<tr><td>${esc(c.name)}</td><td class="num">${esc(c.weight)}</td><td class="num">${'●'.repeat(Math.max(0, Math.min(5, c.score | 0)))}${'○'.repeat(5 - Math.max(0, Math.min(5, c.score | 0)))}</td><td>${esc(c.reason)}</td></tr>`).join('')}</tbody></table></div>${(g.conditions || []).length ? `<p><b>Conditions to bid:</b></p><ul>${g.conditions.map(c => `<li>${esc(c)}</li>`).join('')}</ul>` : ''}</div>`;
  if (m.at) {
    const st = m.stats;
    h += `<div class="panel"><h4>Market intel <small>from USAspending.gov, ${new Date(m.at).toLocaleDateString()}</small></h4>
      <div class="kpis">${[['Comparable awards', st ? st.count : 0], ['Median award', st ? money(st.median) : '—'], ['Middle half', st ? money(st.p25) + ' – ' + money(st.p75) : '—'], ['Likely incumbent', m.incumbent || 'None clear']].map(([l, v]) => `<div><small>${l}</small><b>${esc(v)}</b></div>`).join('')}</div>
      <p>${esc(m.priceView || '')}</p>${(m.implications || []).length ? `<ul>${m.implications.map(i => `<li>${esc(i)}</li>`).join('')}</ul>` : ''}
      ${(m.competitors || []).length ? `<div class="scroll"><table><thead><tr><th>Competitor</th><th class="num">Awards</th><th class="num">Total</th></tr></thead><tbody>${m.competitors.map(c => `<tr><td>${esc(c.name)}</td><td class="num">${c.count}</td><td class="num">${money(c.total)}</td></tr>`).join('')}</tbody></table></div>` : ''}
      ${(m.awards || []).length ? `<details><summary>${m.awards.length} past awards</summary><div class="scroll"><table><thead><tr><th>Recipient</th><th class="num">Amount</th><th>Period</th><th>Agency</th></tr></thead><tbody>${m.awards.map(a => `<tr><td>${safeUrl(a.url) ? `<a href="${esc(a.url)}" target="_blank" rel="noopener">${esc(a.recipient)}</a>` : esc(a.recipient)}</td><td class="num">${money(a.amount)}</td><td class="nowrap">${esc(a.start)} – ${esc(a.end)}</td><td>${esc(a.subAgency || a.agency)}</td></tr>`).join('')}</tbody></table></div></details>` : ''}</div>`;
  }
  if (cp.at) h += `<div class="panel"><h4>Capture plan</h4><div class="grid2">${[['Win themes', cp.winThemes], ['Discriminators', cp.discriminators], ['Customer hot buttons', cp.customerHotButtons], ['Ghosting competitors', cp.ghosting]].map(([l, v]) => `<div><b>${l}</b><ul>${(v || []).map(x => `<li>${esc(x)}</li>`).join('')}</ul></div>`).join('')}</div>${(cp.risks || []).length ? `<b>Risks</b><ul>${cp.risks.map(r => `<li>${esc(r.risk)} — <i>${esc(r.mitigation)}</i></li>`).join('')}</ul>` : ''}</div>`;
  if (o.brief) h += `<div class="panel"><h4>Executive briefing <button class="ghost copy" id="briefDocx">Word</button></h4><div class="brief">${md(o.brief)}</div></div>`;
  h += `<div class="panel"><h4>Contacts</h4>${(o.contacts || []).length ? (o.contacts).map((c, i) => `<div class="req"><div><b>${esc(c.name || c.email)}</b><small>${esc([c.role, c.title, c.email, c.phone].filter(Boolean).join(' · '))}</small></div><button class="ghost" data-mail="${i}">Draft email</button></div>`).join('') : '<p class="muted">Contacts appear here after the requirements are extracted.</p>'}
    ${UI.draftMail && UI.draftMail.id === o.id ? `<div class="mail">${UI.draftMail.warning ? `<div class="banner">${esc(UI.draftMail.warning)}</div>` : ''}<div class="field"><label>To</label><input id="mTo" value="${esc(UI.draftMail.to || '')}"></div><div class="field"><label>Subject</label><input id="mSub" value="${esc(UI.draftMail.subject || '')}"></div><div class="field"><label>Message</label><textarea id="mBody" rows="9">${esc(UI.draftMail.body || '')}</textarea></div><div class="bar"><button class="ghost" id="mCopy">Copy message</button><a class="pill" id="mOpen" style="background:var(--blue);text-decoration:none" href="#">Open in my email</a><span class="muted">You review and send it yourself.</span></div></div>` : ''}</div>`;
  if (amends.length) h += `<div class="panel"><h4>Amendments detected</h4>${amends.map(a => `<div class="req"><div>${esc(a.summary)}<small>${esc(new Date(a.detected_at).toLocaleString())}${a.impact ? ' · Action: ' + esc(a.impact) : ''}</small></div></div>`).join('')}</div>`;
  h += `<div class="panel"><h4>Tasks &amp; milestones</h4>${taskRows(tasks)}<div class="bar"><input id="tTitle" placeholder="New task" style="flex:2"><input id="tDue" type="date" style="width:170px"><button class="ghost" id="tAdd" data-opp="${esc(o.id)}">Add task</button></div></div>`;
  h += `<div class="panel"><h4>Notes</h4><div class="bar"><textarea id="nBody" rows="2" placeholder="Call with the program office, questions sent…" style="flex:1;min-height:60px"></textarea><button class="ghost" id="nAdd">Add note</button></div>${notes.map(n => `<div class="led"><div><button class="ghost copy" data-delnote="${esc(n.id)}" aria-label="Delete note" style="float:right">✕</button>${esc(new Date(n.created_at).toLocaleString())}<br><b>${esc(n.author_email || '')}</b></div><div>${esc(n.body)}</div></div>`).join('')}</div>`;
  $('#contract').insertAdjacentHTML('beforeend', h);
}
function taskRows(list) {
  if (!list.length) return '<p class="muted">No tasks yet.</p>';
  const t = today();
  return list.map(x => `<div class="task ${x.done ? 'done' : ''}"><label class="chk"><input type="checkbox" data-task="${x.id}" ${x.done ? 'checked' : ''}><span>${esc(x.title)}</span></label><small class="${!x.done && x.due && x.due < t ? 'late' : ''}">${x.kind === 'milestone' ? 'Milestone · ' : ''}${esc(x.due || 'no date')}${x.owner_email ? ' · ' + esc(x.owner_email) : ''}</small><button class="ghost copy" data-deltask="${x.id}" aria-label="Delete task">✕</button></div>`).join('');
}

/* ---------------- submission extras ---------------- */
function winPanel(o) {
  const d = S.drafts[o.id] || {}; const w = d.win_plan;
  const bar = $('#submit').querySelector('.bar'); if (!bar || $('#winPanel')) return;
  let h = `<div class="panel" id="winPanel"><h4>Win strategy <small>compliant is not enough: write to how evaluators score</small></h4>`;
  if (!w) h += `<p class="muted">Before drafting, Claude shreds the instructions and evaluation criteria into an outline that mirrors how evaluators score, sets win themes, and turns features into mission benefits backed by proof you can show. The draft then follows it.</p><div class="bar"><button class="pri" id="runWin">Build win strategy</button><span id="winMsg" class="muted"></span></div>`;
  else {
    const ev = w.evaluation || {};
    h += `<p><b>Mission:</b> ${esc(w.mission || '')}</p>${(w.hotButtons || []).length ? `<p><b>Hot buttons:</b> ${w.hotButtons.map(esc).join(' · ')}</p>` : ''}
    <p><b>How it is scored:</b> ${esc(ev.basis || 'unknown')}${(ev.factors || []).length ? ' — ' + ev.factors.map(f => `${esc(f.id || '')} ${esc(f.name || '')}${f.importance && f.importance !== 'unknown' ? ` (${esc(f.importance)})` : ''}`).join('; ') : ''}</p>
    <h5 style="margin:10px 0 4px">Win themes</h5>${(w.themes || []).map(t => `<div class="req"><div><b>${esc(t.id)}</b> ${esc(t.theme)}<small>Discriminator: ${esc(t.discriminator || '')} · Proof: ${esc(t.proof || '')}${(t.appearsIn || []).length ? ' · in ' + t.appearsIn.map(esc).join(', ') : ''}</small></div></div>`).join('')}
    <h5 style="margin:10px 0 4px">Outline that mirrors the evaluation</h5><div class="scroll"><table class="stack"><thead><tr><th>Section</th><th>Factor</th><th>Pages</th><th>Theme</th><th>Strength to earn</th></tr></thead><tbody>${(w.outline || []).map(x => `<tr><td data-l="Section" class="nm">${esc(x.id)} ${esc(x.heading)}<small>${(x.requirements || []).length} requirement${(x.requirements || []).length === 1 ? '' : 's'}${x.graphic ? ' · graphic: ' + esc(x.graphic) : ''}</small></td><td data-l="Factor">${esc(x.factor || '')}</td><td data-l="Pages">${esc(x.pages || '')}</td><td data-l="Theme">${esc(x.theme || '')}</td><td data-l="Strength">${esc(x.strengthToEarn || '')}</td></tr>`).join('')}</tbody></table></div>
    <h5 style="margin:10px 0 4px">Feature → benefit → proof</h5><div class="scroll"><table class="stack"><thead><tr><th>Feature</th><th>Benefit to the mission</th><th>Proof</th></tr></thead><tbody>${(w.fbp || []).map(x => `<tr><td data-l="Feature">${esc(x.feature)}</td><td data-l="Benefit">${esc(x.benefit)}</td><td data-l="Proof" ${/NEEDED/.test(x.proof || '') ? 'style="color:var(--orange)"' : ''}>${esc(x.proof)}</td></tr>`).join('')}</tbody></table></div>
    ${(w.gaps || []).length ? `<p><b>Proof to supply so it scores higher:</b></p><ul>${w.gaps.map(g => `<li>${esc(g)}</li>`).join('')}</ul>` : ''}
    <div class="bar"><button class="ghost" id="runWin">Rebuild win strategy</button><span id="winMsg" class="muted">${(d.fields || []).length ? 'Re-draft to apply changes to the strategy.' : 'Now have Claude fill the application: it follows this plan.'}</span></div>`;
  }
  bar.insertAdjacentHTML('beforebegin', h + '</div>');
}

function afterSubmit(o) {
  winPanel(o);
  const d = S.drafts[o.id] || {}; if (!(d.fields || []).length) return;
  const rv = d.review || {};
  const sev = { high: 'var(--red)', medium: 'var(--orange)', low: '#676879' };
  let h = `<h3 class="sec">Review and export</h3><div class="bar"><button class="pri" id="runReview">${rv.at ? 'Re-run' : 'Run'} evaluator review</button><button class="ghost" id="expDocx">Download Word response</button><button class="ghost" id="expXlsx">Download compliance matrix (Excel)</button><span id="revMsg" class="muted"></span></div>`;
  if (rv.at) h += `<div class="panel"><h4>Risk ${esc(rv.riskScore)} / 100 <small>${esc(new Date(rv.at).toLocaleString())}</small></h4><p>${esc(rv.verdict || '')}</p>${(rv.factors || []).length ? `<div class="scroll"><table class="stack"><thead><tr><th>Factor</th><th>Rating</th><th>Strengths an evaluator can document</th><th>To raise it</th></tr></thead><tbody>${rv.factors.map(f => `<tr><td data-l="Factor" class="nm">${esc(f.factor)}${(f.weaknesses || []).length ? `<small>Weak: ${f.weaknesses.map(esc).join('; ')}</small>` : ''}</td><td data-l="Rating"><span class="tag" style="background:${({ Outstanding: '#037f4c', Good: 'var(--green)', Acceptable: 'var(--orange)', Marginal: 'var(--red)', Unacceptable: 'var(--red)' })[f.rating] || '#676879'}">${esc(f.rating)}</span></td><td data-l="Strengths">${(f.strengths || []).map(x => esc(x.text || x)).join('<br>') || '—'}</td><td data-l="To raise">${esc(f.toRaise || '')}</td></tr>`).join('')}</tbody></table></div>` : ''}${(rv.framing || []).length ? `<p><b>Framing that costs points:</b></p>${rv.framing.map(f => `<div class="req"><div>${esc(f.mistake)}<small>Fix: ${esc(f.fix)}${f.fieldId ? ' · field ' + esc(f.fieldId) : ''}</small></div></div>`).join('')}` : ''}${(rv.findings || []).map(f => `<div class="req"><div><span class="tag" style="background:${sev[f.severity] || '#676879'}">${esc(f.severity)}</span> ${esc(f.issue)}<small>Fix: ${esc(f.fix)}${f.fieldId ? ' · field ' + esc(f.fieldId) : ''}</small></div></div>`).join('')}${(rv.missingRequirements || []).length ? `<p><b>Not yet answered:</b></p><ul>${rv.missingRequirements.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}</div>`;
  h += redTeamPanel(d.red_team);
  $('#submit').insertAdjacentHTML('afterbegin', '');
  const final = [...$('#submit').querySelectorAll('.fld')].pop();
  final ? final.insertAdjacentHTML('beforebegin', h) : $('#submit').insertAdjacentHTML('beforeend', h);
}

/* ---------------- red team: four evaluators at once, then a chair merges them ---------------- */
const RT_ROLE = { technical: 'Technical', contracting: 'Contracting officer', price: 'Price analyst', pastperf: 'Past performance & risk' };
const RT_COLOR = { Outstanding: 'var(--green)', Good: 'var(--green)', Acceptable: 'var(--orange)', Marginal: 'var(--red)', Unacceptable: 'var(--red)' };
const RT_SEV = { deficiency: ['Deficiency', 'var(--red)'], high: ['High', 'var(--red)'], medium: ['Medium', 'var(--orange)'], low: ['Low', '#676879'] };
function redTeamPanel(rt) {
  let h = `<div class="panel" id="rtPanel"><h4>Red team review <small>four evaluators score your draft at the same time, then a chair merges them · 5 AI actions · Pro and Agency</small></h4>
    <div class="bar"><button class="pri" id="runRedTeam">${rt && rt.at ? 'Re-run red team' : 'Run red team'}</button><span id="rtMsg" class="muted"></span></div>`;
  if (!rt || !rt.at) return h + `<p class="muted">A technical evaluator, the contracting officer, a price analyst and a past performance evaluator each review the draft on their own, like a real evaluation board. You get one ranked list of fixes, who raised each one, and where they disagree.</p></div>`;
  const pct = n => n == null ? '' : esc(n) + '%';
  h += `<div class="apx-grid" style="margin:8px 0"><div><b style="font-size:22px;color:${RT_COLOR[rt.consensus] || 'inherit'}">${esc(rt.consensus || '—')}</b><br><small class="muted">board consensus</small></div>
    <div><b style="font-size:22px">${pct(rt.winChance)}</b><br><small class="muted">chance to win as written</small></div>
    <div style="min-width:0"><small class="muted">${esc(new Date(rt.at).toLocaleString())}</small><br>${esc(rt.outcome || '')}</div></div>
    <p>${esc(rt.verdict || '')}</p>`;
  h += `<div class="apx-grid">${(rt.seats || []).map(x => x.error ? `<div class="cgcard"><h4>${esc(RT_ROLE[x.role] || x.name)}</h4><p class="muted">${esc(x.error)}</p></div>` :
    `<div class="cgcard" style="min-width:0"><h4>${esc(RT_ROLE[x.role] || x.name)} <b style="color:${RT_COLOR[x.rating] || 'inherit'}">${esc(x.rating || '')}</b> <small class="muted">${pct(x.score)}</small></h4><p class="muted" style="font-size:13px">${esc(x.summary || '')}</p>
      ${(x.deficiencies || []).length ? `<p style="margin:4px 0;color:var(--red);font-size:13px"><b>${x.deficiencies.length} deficienc${x.deficiencies.length > 1 ? 'ies' : 'y'}</b></p>` : ''}
      ${(x.questions || []).length ? `<details><summary style="font-size:13px">Questions they would ask (${x.questions.length})</summary><ul class="fwul" style="font-size:13px">${x.questions.map(q => `<li>${esc(q)}</li>`).join('')}</ul></details>` : ''}</div>`).join('')}</div>`;
  if ((rt.fixes || []).length) h += `<h5 style="margin:12px 0 4px">Fixes, most important first</h5><div class="scroll"><table class="stack"><thead><tr><th>#</th><th>Severity</th><th>Fix</th><th>Field</th><th>Raised by</th></tr></thead><tbody>${rt.fixes.map((f, i) => { const sv = RT_SEV[f.severity] || [f.severity, 'inherit']; return `<tr><td data-l="#">${i + 1}</td><td data-l="Severity"><b style="color:${sv[1]}">${esc(sv[0])}</b></td><td data-l="Fix">${esc(f.fix)}</td><td data-l="Field">${esc(f.fieldId || '')}</td><td data-l="Raised by">${esc((f.raisedBy || []).map(r => RT_ROLE[r] || r).join(', '))}</td></tr>`; }).join('')}</tbody></table></div>`;
  if ((rt.disagreements || []).length) h += `<h5 style="margin:12px 0 4px">Where they disagree</h5><ul class="fwul">${rt.disagreements.map(x => `<li><b>${esc(x.topic)}:</b> ${esc(x.views)}</li>`).join('')}</ul>`;
  return h + `<p class="muted" style="font-size:12px">The evaluators judge only what the draft says. Fix the draft fields above, then re-run.</p></div>`;
}

/* ---------------- calendar & tasks ---------------- */
function renderCalendar() {
  const base = UI.cal || today().slice(0, 7);
  const [y, mo] = base.split('-').map(Number);
  const first = new Date(y, mo - 1, 1), days = new Date(y, mo, 0).getDate(), lead = (first.getDay() + 6) % 7;
  const key = d => `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const opps = Object.values(S.opps).filter(o => o.due && !['nobid', 'lost'].includes(o.stage));
  const open = S.tasks.filter(t => !t.done);
  let cells = '';
  for (let i = 0; i < lead; i++) cells += '<div class="cday off"></div>';
  for (let d = 1; d <= days; d++) {
    const k = key(d);
    const items = [...opps.filter(o => o.due === k).map(o => `<button class="cev due" data-open="${esc(o.id)}">Due: ${esc(o.title)}</button>`), ...open.filter(t => t.due === k).map(t => `<button class="cev ${t.kind}" ${t.opportunity_id ? `data-open="${esc(t.opportunity_id)}"` : ''}>${esc(t.title)}</button>`)];
    cells += `<div class="cday ${k === today() ? 'today' : ''}"><span>${d}</span>${items.join('')}</div>`;
  }
  const label = first.toLocaleString('en-US', { month: 'long', year: 'numeric' });
  const t = today();
  const overdue = open.filter(x => x.due && x.due < t).length;
  $('#ctTasks').textContent = overdue || '';
  $('#calendar').innerHTML = `<div class="bar"><button class="ghost" id="calPrev" aria-label="Previous month">‹</button><h3 style="margin:0;min-width:180px;text-align:center">${esc(label)}</h3><button class="ghost" id="calNext" aria-label="Next month">›</button><button class="ghost" id="calToday">Today</button></div>
    <div class="scroll"><div class="cal">${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(w => `<div class="chead">${w}</div>`).join('')}${cells}</div></div>
    <h3 class="sec">Open tasks${overdue ? ` <span class="tag" style="background:var(--red)">${overdue} overdue</span>` : ''}</h3>${taskRows(open.slice().sort((a, b) => String(a.due || '9').localeCompare(String(b.due || '9'))))}
    <div class="bar"><input id="tTitle" placeholder="New task" style="flex:2"><input id="tDue" type="date" style="width:170px"><button class="ghost" id="tAdd" data-opp="">Add task</button></div>
    ${(() => { const done = S.tasks.filter(x => x.done).sort((a, b) => String(b.due || '').localeCompare(String(a.due || ''))); return done.length ? `<details style="margin-top:8px"><summary>Done (${done.length})</summary>${taskRows(done.slice(0, 100))}</details>` : ''; })()}`;
}

/* ---------------- recompetes ---------------- */
/** The spread of current contract values in the list: what these awards are worth, before Market intel on one. */
function band(L) {
  const v = L.map(a => +a.amount || 0).filter(n => n > 0).sort((a, b) => a - b);
  if (!v.length) return '';
  const q = p => v[Math.min(v.length - 1, Math.floor(p * (v.length - 1)))];
  const inc = new Map(); L.forEach(a => inc.set(a.recipient, (inc.get(a.recipient) || 0) + 1));
  const top = [...inc.entries()].sort((a, b) => b[1] - a[1])[0];
  const soon = L.map(a => a.end).filter(Boolean).sort()[0];
  return `<div class="kpis">${[['Contracts ending', L.length], ['Median value', money(q(0.5))], ['Middle half', money(q(0.25)) + ' – ' + money(q(0.75))], ['Most contracts held', top ? `${top[0]} (${top[1]})` : '—'], ['First to end', soon || '—']].map(([l, x]) => `<div><small>${esc(l)}</small><b>${esc(x)}</b></div>`).join('')}</div>`;
}
function renderRecompetes() {
  const L = UI.recompetes;
  let h = `<div class="bar"><button class="pri" id="loadRec">${L ? 'Refresh' : 'Find recompetes'}</button><span class="muted">Contracts in your NAICS codes (${esc(((S.profile || {}).naics || []).join(', '))}) whose period of performance ends 3 to 18 months from now, from USAspending.gov.</span></div>`;
  if (!L) h += '<div class="empty">Click Find recompetes to look for contracts coming up for re-award.</div>';
  else if (!L.length) h += '<div class="empty">No contracts in your NAICS codes end in that window.</div>';
  else h += band(L) + `<div class="scroll"><table class="stack"><thead><tr><th>Incumbent</th><th>Agency</th><th class="num">Value</th><th>Ends</th><th>Scope</th><th></th></tr></thead><tbody>${L.map((a, i) => `<tr><td data-l="Incumbent">${safeUrl(a.url) ? `<a href="${esc(a.url)}" target="_blank" rel="noopener">${esc(a.recipient)}</a>` : esc(a.recipient)}</td><td data-l="Agency">${esc(a.subAgency || a.agency)}</td><td data-l="Value" class="num">${money(a.amount)}</td><td data-l="Ends" class="nowrap">${esc(a.end)}</td><td data-l="Scope">${esc(a.description)}</td><td>${Object.values(S.opps).some(o => o.number === a.awardId && o.source === 'Recompete') ? '<span class="muted">Tracked</span>' : `<button class="ghost" data-track="${i}">Track</button>`}</td></tr>`).join('')}</tbody></table></div>`;
  $('#recompetes').innerHTML = h;
}

/* ---------------- reports ---------------- */
function renderReports() {
  const all = Object.values(S.opps), th = C.threshold;
  const n = st => all.filter(o => o.stage === st).length;
  const won = all.filter(o => o.stage === 'won'), lost = all.filter(o => o.stage === 'lost');
  const decided = won.length + lost.length;
  const active = all.filter(o => ['new', 'qualify', 'write', 'ready'].includes(o.stage));
  const kp = [['Matches at ' + th + '%+', all.filter(o => o.scored_at && o.pwin >= th && !o.requires_subcontracting).length], ['Active pursuits', active.length], ['Submitted', n('submitted') + decided], ['Win rate', decided ? Math.round(won.length / decided * 100) + '%' : '—'], ['Won value', money(won.reduce((s, o) => s + (+o.award_amount || 0), 0))], ['Avg pWin, active', active.length ? Math.round(active.reduce((s, o) => s + (o.pwin || 0), 0) / active.length) + '%' : '—']];
  const max = Math.max(1, ...C.STAGES.map(([k]) => n(k)));
  const srcs = [...new Set(all.map(o => o.source))];
  const reasons = lost.concat(all.filter(o => o.stage === 'nobid')).map(o => o.outcome_reason).filter(Boolean);
  $('#reports').innerHTML = `<div class="kpis big">${kp.map(([l, v]) => `<div><small>${esc(l)}</small><b>${esc(v)}</b></div>`).join('')}</div>
    <div class="grid2"><div class="panel"><h4>Pipeline by status</h4>${C.STAGES.map(([k, l, c]) => `<div class="hbar"><span>${l}</span><i style="width:${n(k) / max * 100}%;background:${c}"></i><b>${n(k)}</b></div>`).join('')}</div>
    <div class="panel"><h4>By source</h4><div class="scroll"><table><thead><tr><th>Source</th><th class="num">Found</th><th class="num">${th}%+</th><th class="num">Submitted</th><th class="num">Won</th></tr></thead><tbody>${srcs.map(s => { const g = all.filter(o => o.source === s); return `<tr><td>${esc(s)}</td><td class="num">${g.length}</td><td class="num">${g.filter(o => o.pwin >= th && !o.requires_subcontracting).length}</td><td class="num">${g.filter(o => ['submitted', 'won', 'lost'].includes(o.stage)).length}</td><td class="num">${g.filter(o => o.stage === 'won').length}</td></tr>`; }).join('')}</tbody></table></div></div></div>
    <div class="grid2"><div class="panel"><h4>Go / no-go decisions</h4>${Object.entries(DEC).map(([k, v]) => `<div class="hbar"><span>${v[0]}</span><i style="width:${all.filter(o => o.go_decision === k).length / Math.max(1, all.filter(o => o.go_decision).length) * 100}%;background:${v[1]}"></i><b>${all.filter(o => o.go_decision === k).length}</b></div>`).join('')}</div>
    <div class="panel"><h4>Why we lost or passed</h4>${reasons.length ? `<ul>${reasons.slice(0, 12).map(r => `<li>${esc(r)}</li>`).join('')}</ul>` : '<p class="muted">Record a reason when you mark a pursuit Lost or No bid.</p>'}</div></div>
    <div class="bar"><button class="ghost" id="repCsv">Download pipeline (CSV)</button></div>`;
}

/* ---------------- document hub ---------------- */
function renderDocs() {
  $('#docs').innerHTML = `<p class="muted">Claude draws on these when it fills an application: past performance, capability statements, resumes and earlier proposals. PDF, Word (.docx), text or Markdown, up to 20 MB.</p>
    <form id="docForm" class="bar"><select id="docKind" aria-label="Document type">${KINDS.map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select><input type="file" id="docFile" accept=".pdf,.docx,.txt,.md,.csv" required style="flex:1"><button class="pri" type="submit" id="docUp">Upload</button><span id="docMsg" class="muted"></span></form>
    ${S.documents.length ? `<div class="scroll"><table class="stack"><thead><tr><th>Name</th><th>Type</th><th class="num">Size</th><th>Added</th><th></th></tr></thead><tbody>${S.documents.map(d => `<tr><td data-l="Name">${esc(d.name)}</td><td data-l="Type">${esc((KINDS.find(k => k[0] === d.kind) || [0, d.kind])[1])}</td><td data-l="Size" class="num">${Math.max(1, Math.round((d.size_bytes || 0) / 1024))} KB</td><td data-l="Added" class="nowrap">${esc(new Date(d.created_at).toLocaleDateString())}</td><td><button class="ghost copy" data-docget="${esc(d.id)}">Download</button> <button class="ghost copy" data-docdel="${esc(d.id)}">Delete</button></td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">No documents yet. Start with two or three past performance write-ups and a capability statement.</div>'}`;
}

/* ---------------- alerts & integrations ---------------- */
function renderSettings() {
  const s = S.settings || {}; const owner = S.role === 'owner';
  $('#settings').innerHTML = `${owner ? '' : '<div class="banner">Only the workspace owner can change these.</div>'}
  <div class="panel"><h4>Alerts</h4><div class="grid2">
    <div class="field"><label for="sEmail">Alert email</label><input id="sEmail" value="${esc(s.alert_email || '')}" placeholder="you@yourcompany.com"></div>
    <div class="field"><label for="sDays">Deadline reminders (days before)</label><input id="sDays" value="${esc((s.reminder_days || [7, 3, 1]).join(', '))}"></div>
    <div class="field"><label for="sStale">Flag pursuits stale after (days)</label><input id="sStale" type="number" min="3" max="90" value="${esc(s.stale_days || 14)}"></div>
    <div class="field"><label class="chk" style="margin-top:28px"><input type="checkbox" id="sDigest" ${s.digest_enabled !== false ? 'checked' : ''}> Send the morning digest</label></div></div></div>
  <div class="panel"><h4>Team channels</h4><div class="grid2">
    <div class="field"><label for="sSlack">Slack incoming webhook URL</label><input id="sSlack" value="${esc(s.slack_webhook || '')}" placeholder="https://hooks.slack.com/services/…"></div>
    <div class="field"><label for="sTeams">Microsoft Teams webhook URL</label><input id="sTeams" value="${esc(s.teams_webhook || '')}" placeholder="https://…webhook.office.com/…"></div>
    <div class="field"><label for="sHook">Other webhook (CRM, Zapier, n8n)</label><input id="sHook" value="${esc(s.webhook_url || '')}" placeholder="https://…"></div></div>
    <div class="bar"><button class="pri" id="saveSettings" ${owner ? '' : 'disabled'}>Save</button><button class="ghost" id="testAlert" ${owner ? '' : 'disabled'}>Send a test alert</button><span id="setMsg" class="muted"></span></div></div>
  <div class="panel"><h4>API and MCP</h4><p class="muted">Connect Claude, ChatGPT or any MCP client to the board with an API key. The key can read pursuits and add solicitations; it cannot submit, change status or send anything.</p>
    <div class="grid2"><div class="field"><label>MCP server URL</label><div class="bar"><input readonly value="${esc(location.origin)}/mcp" id="mcpUrl"><button class="ghost copy" data-copytext="${esc(location.origin)}/mcp">Copy</button></div></div>
    <div class="field"><label>REST endpoint</label><div class="bar"><input readonly value="${esc(location.origin)}/api/v1/opportunities?min_pwin=85"><button class="ghost copy" data-copytext="${esc(location.origin)}/api/v1/opportunities?min_pwin=85">Copy</button></div></div></div>
    ${UI.newKey ? `<div class="banner ok">Copy this key now; it will not be shown again.<div class="bar" style="margin-top:6px"><input readonly value="${esc(UI.newKey)}"><button class="ghost copy" data-copytext="${esc(UI.newKey)}">Copy key</button></div></div>` : ''}
    <div class="bar"><input id="keyName" placeholder="Key name, e.g. Claude desktop" style="flex:1"><button class="ghost" id="newKey" ${owner ? '' : 'disabled'}>Create API key</button></div>
    ${S.keys.length ? S.keys.map(k => `<div class="req"><div><b>${esc(k.name)}</b> <code>${esc(k.prefix)}…</code><small>Created ${esc(new Date(k.created_at).toLocaleDateString())}${k.last_used_at ? ' · last used ' + esc(new Date(k.last_used_at).toLocaleString()) : ''}${k.revoked_at ? ' · revoked' : ''}</small></div>${k.revoked_at || !owner ? '' : `<button class="ghost" data-revoke="${esc(k.id)}">Revoke</button>`}</div>`).join('') : ''}</div>`;
}

/* ---------------- clicks ---------------- */
async function click(e) {
  const t = e.target; const o = S.opps[S.sel];
  const run = (btn, label, fn) => C.busy(btn, label, async () => { await fn(); await C.load(); });
  const mode = t.closest('[data-mode]'); if (mode) { UI.mode = mode.dataset.mode; try { localStorage.setItem('cgsi-mode', UI.mode); } catch (x) {} C.render(); return true; }
  const kc = t.closest('.kcard'); if (kc) { S.sel = kc.dataset.id; S.tab = 'overview'; C.go('contract'); return true; }
  const op = t.closest('[data-open]'); if (op) { S.sel = op.dataset.open; S.tab = 'overview'; C.go('contract'); return true; }
  const tk = t.closest('[data-task]'); if (tk) { await C.api('tasks/' + tk.dataset.task, 'PATCH', { done: tk.checked }).catch(err => C.note(err.message)); await C.load(); return true; }
  const dn = t.closest('[data-delnote]'); if (dn) { await C.api('notes/' + dn.dataset.delnote, 'DELETE').catch(err => C.note(err.message)); await C.load(); return true; }
  const dt = t.closest('[data-deltask]'); if (dt) { await C.api('tasks/' + dt.dataset.deltask, 'DELETE').catch(err => C.note(err.message)); await C.load(); return true; }
  const ml = t.closest('[data-mail]'); if (ml && o) { C.busy(ml, 'Drafting…', async () => { const r = await C.api('outreach/' + enc(o.id), 'POST', { purpose: 'clarifying questions about the solicitation' }); UI.draftMail = { id: o.id, ...r, to: r.to || (o.contacts[+ml.dataset.mail] || {}).email || '' }; C.render(); }); return true; }
  const tr = t.closest('[data-track]'); if (tr) { run(tr, 'Tracking…', async () => { await C.api('recompetes', 'POST', UI.recompetes[+tr.dataset.track]); }); return true; }
  const dg = t.closest('[data-docget]'); if (dg) { download('docs/' + enc(dg.dataset.docget), 'document').catch(err => C.note(err.message)); return true; }
  const dd = t.closest('[data-docdel]'); if (dd) { if (dd.dataset.sure !== '1') { dd.dataset.sure = '1'; dd.textContent = 'Click again to delete'; return true; } run(dd, 'Deleting…', () => C.api('docs/' + enc(dd.dataset.docdel), 'DELETE')); return true; }
  const rv = t.closest('[data-revoke]'); if (rv) { if (rv.dataset.sure !== '1') { rv.dataset.sure = '1'; rv.textContent = 'Click again to revoke'; return true; } run(rv, 'Revoking…', () => C.api('keys/' + enc(rv.dataset.revoke), 'DELETE')); return true; }
  const msg = m => { const x = $('#toolMsg'); if (x) x.textContent = m; };
  switch (t.id) {
    case 'saveOwner': if (o) run(t, 'Saving…', () => C.api('opps/' + enc(o.id), 'PATCH', { owner_email: $('#ownerEmail').value.trim(), value_estimate: $('#valueEst').value.trim() })); return true;
    case 'saveOutcome': if (o) run(t, 'Saving…', () => C.api('opps/' + enc(o.id), 'PATCH', { outcome_reason: $('#outReason').value.trim(), ...($('#awardee') ? { awardee: $('#awardee').value.trim(), award_amount: $('#awardAmt').value.replace(/[$,\s]/g, '') } : {}) })); return true;
    case 'runGo': if (o) { msg('Claude is weighing the bid…'); run(t, 'Scoring…', () => C.api('gonogo/' + enc(o.id), 'POST')); } return true;
    case 'runMarket': if (o) { msg('Searching past awards on USAspending.gov…'); run(t, 'Searching…', () => C.api('market/' + enc(o.id), 'POST')); } return true;
    case 'runPlan': if (o) { msg('Writing the capture plan and counting milestones back from the due date…'); run(t, 'Planning…', () => C.api('plan/' + enc(o.id), 'POST')); } return true;
    case 'runBrief': if (o) { msg('Writing the briefing…'); run(t, 'Writing…', () => C.api('brief/' + enc(o.id), 'POST')); } return true;
    case 'briefDocx': if (o) download('export/' + enc(o.id) + '?format=brief', 'briefing.docx').catch(err => C.note(err.message)); return true;
    case 'runWin': if (o) { $('#winMsg').textContent = 'Claude is shredding the instructions and criteria and building the themes…'; run(t, 'Building…', () => C.api('winplan/' + enc(o.id), 'POST')); } return true;
    case 'runRedTeam': if (o) { $('#rtMsg').textContent = 'Four evaluators are reviewing your draft at once, then the chair merges them. This takes one to two minutes…'; run(t, 'Red team at work…', () => C.api('redteam/' + enc(o.id), 'POST')); } return true;
    case 'runReview': if (o) { $('#revMsg').textContent = 'Claude is scoring it factor by factor like an evaluation board…'; run(t, 'Reviewing…', () => C.api('review/' + enc(o.id), 'POST')); } return true;
    case 'expDocx': if (o) download('export/' + enc(o.id) + '?format=docx', 'response.docx').catch(err => { $('#revMsg').textContent = err.message; }); return true;
    case 'expXlsx': if (o) download('export/' + enc(o.id) + '?format=xlsx', 'compliance-matrix.xlsx').catch(err => { $('#revMsg').textContent = err.message; }); return true;
    case 'mCopy': try { await navigator.clipboard.writeText(`Subject: ${$('#mSub').value}\n\n${$('#mBody').value}`); t.textContent = 'Copied'; } catch (x) { $('#mBody').select(); } return true;
    case 'mOpen': e.preventDefault(); location.href = 'mailto:' + enc($('#mTo').value.trim()) + '?subject=' + enc($('#mSub').value) + '&body=' + enc($('#mBody').value); return true;
    case 'tAdd': { const title = $('#tTitle').value.trim(); if (!title) return true; run(t, 'Adding…', () => C.api('tasks', 'POST', { title, due: $('#tDue').value, opportunity_id: t.dataset.opp || null })); return true; }
    case 'nAdd': if (o && $('#nBody').value.trim()) run(t, 'Adding…', () => C.api('notes/' + enc(o.id), 'POST', { body: $('#nBody').value.trim() })); return true;
    case 'calPrev': case 'calNext': { const [y, m] = (UI.cal || today().slice(0, 7)).split('-').map(Number); const d = new Date(y, m - 1 + (t.id === 'calNext' ? 1 : -1), 1); UI.cal = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'); renderCalendar(); return true; }
    case 'calToday': UI.cal = null; renderCalendar(); return true;
    case 'loadRec': C.busy(t, 'Searching USAspending…', async () => { UI.recompetes = await C.api('recompetes'); renderRecompetes(); }); return true;
    case 'repCsv': { const q = v => '"' + String(v ?? '').replace(/"/g, '""') + '"'; const rows = [['Title', 'Number', 'Agency', 'Source', 'Due', 'pWin', 'Prime only', 'Decision', 'Status', 'Owner', 'Value', 'Award amount', 'Outcome reason'], ...Object.values(S.opps).map(o => [o.title, o.number, o.agency, o.source, o.due, o.pwin, o.requires_subcontracting ? 'No' : 'Yes', o.go_decision, o.stage, o.owner_email, o.value_estimate, o.award_amount, o.outcome_reason])]; const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([rows.map(r => r.map(q).join(',')).join('\r\n')], { type: 'text/csv' })); a.download = 'cloudgovsi-pipeline.csv'; a.click(); return true; }
    case 'ledCsv': download('ledger.csv', 'cloudgovsi-audit-ledger.csv').catch(err => C.note(err.message)); return true;
    case 'saveSettings': run(t, 'Saving…', async () => { await C.api('settings', 'PUT', { alert_email: $('#sEmail').value.trim(), reminder_days: $('#sDays').value.split(/[,\s]+/).filter(Boolean).map(Number), stale_days: +$('#sStale').value, digest_enabled: $('#sDigest').checked, slack_webhook: $('#sSlack').value.trim(), teams_webhook: $('#sTeams').value.trim(), webhook_url: $('#sHook').value.trim() }); }); return true;
    case 'testAlert': C.busy(t, 'Sending…', async () => { await C.api('testalert', 'POST'); $('#setMsg').textContent = 'Test sent to the channels you saved.'; }); return true;
    case 'newKey': run(t, 'Creating…', async () => { const r = await C.api('keys', 'POST', { name: $('#keyName').value.trim() || 'API key' }); UI.newKey = r.key; }); return true;
  }
  return false;
}
document.addEventListener('submit', async e => {
  if (e.target.id !== 'docForm') return; e.preventDefault();
  const f = $('#docFile').files[0]; if (!f) return;
  const fd = new FormData(); fd.append('file', f); fd.append('kind', $('#docKind').value);
  C.busy($('#docUp'), 'Uploading and reading…', async () => {
    const r = await fetch('/api/docs', { method: 'POST', headers: C.auth(), body: fd });
    const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || 'Upload failed');
    await C.load(); $('#docMsg').textContent = `Added. ${j.chars.toLocaleString()} characters of text read.`;
  });
});

/* ---------------- hook into the main app ---------------- */
window.CGSX = {
  filtered, board, afterContract, afterSubmit, click,
  titles: { calendar: ['Calendar & tasks', 'Response deadlines, milestones and tasks in one place.'], recompetes: ['Recompetes', 'Federal contracts in your NAICS codes coming up for re-award.'], reports: ['Reports', 'Pipeline, decisions and win/loss at a glance.'], docs: ['Document hub', 'Past performance, resumes and prior proposals Claude can draw on.'], settings: ['Alerts & integrations', 'Morning digest, deadline reminders, team channels, API keys and MCP.'] },
  render(v) {
    if (v === 'calendar') renderCalendar();
    if (v === 'recompetes') renderRecompetes();
    if (v === 'reports') renderReports();
    if (v === 'docs') renderDocs();
    if (v === 'settings') renderSettings();
    if (v !== 'settings') UI.newKey = '';
    const t = today(); const od = S.tasks ? S.tasks.filter(x => !x.done && x.due && x.due < t).length : 0; const c = $('#ctTasks'); if (c) c.textContent = od || '';
  },
};
})();
