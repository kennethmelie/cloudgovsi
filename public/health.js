/* Health: the self-maintenance agent's daily report. Each morning it checks bid sources, watched pages, pursuits,
   compliance documents, the capability statement and the AI allowance, fixes what is safe to fix, and lists the rest. */
(() => {
const C = window.CGS; const { S, $, esc } = C;
const U = { data: null, err: '', msg: '' };
const DOT = { ok: ['var(--green)', 'OK'], warn: ['var(--orange)', 'Look at this'], fail: ['var(--red)', 'Needs a fix'] };
async function load() { try { U.data = await C.api('maintenance'); U.err = ''; } catch (e) { U.err = e.message; } view(); }
function view() {
  const el = $('#health'); if (!el) return;
  if (U.err) { el.innerHTML = `<div class="banner">${esc(U.err)}</div>`; return; }
  if (!U.data) { el.innerHTML = '<div class="empty">Loading…</div>'; load(); return; }
  const last = U.data.last, cap = U.data.capability || {};
  const s = last ? DOT[last.status] || DOT.ok : null;
  const checks = (last?.checks || []).slice().sort((a, b) => ({ fail: 0, warn: 1, ok: 2 })[a.status] - ({ fail: 0, warn: 1, ok: 2 })[b.status]);
  el.innerHTML = `
  <div class="cgcard"><h4>${last ? `<b style="color:${s[0]}">● ${s[1] === 'OK' ? 'All clear' : checks.filter(c => c.status !== 'ok').length + ' to look at'}</b>` : 'No checks yet'} <small class="muted">${last ? 'last run ' + esc(new Date(last.at).toLocaleString()) : 'runs every morning after the bid scan'}</small></h4>
    <div class="bar"><button class="pri" id="hRun">Run checks now</button><span class="muted">${esc(U.msg)}</span></div>
    ${(last?.fixed || []).length ? `<p style="margin:6px 0"><b>Fixed automatically:</b></p><ul class="fwul">${last.fixed.map(f => `<li>${esc(f)}</li>`).join('')}</ul>` : ''}
    <p class="muted" style="font-size:12px">The agent re-runs a bid source that failed and re-reads watched pages that went stale. It never changes a bid's stage, deletes your work or sends anything. Long solicitations and drafts are read in full: anything that still has to be shortened is marked and counted, never cut silently.</p></div>
  ${checks.length ? `<div class="scroll"><table class="stack"><thead><tr><th></th><th>Check</th><th>Result</th><th></th></tr></thead><tbody>${checks.map(c => `<tr>
    <td data-l="Status"><b style="color:${(DOT[c.status] || DOT.ok)[0]}" title="${esc((DOT[c.status] || DOT.ok)[1])}">●</b></td>
    <td data-l="Check"><b>${esc(c.name)}</b></td><td data-l="Result">${esc(c.detail)}</td>
    <td>${c.action === 'capRefresh' ? `<button class="ghost" id="hCap" style="padding:2px 8px;font-size:12px">Draft a fresh one</button> ` : ''}${c.go ? `<button class="ghost" data-go="${esc(c.go)}" style="padding:2px 8px;font-size:12px">Open</button>` : ''}</td></tr>`).join('')}</tbody></table></div>` : ''}
  <div class="cgcard"><h4>Capability statement scout</h4>
    ${cap.current ? `<p><b style="color:var(--green)">●</b> Current: ${esc(cap.onFile?.name || '')}${cap.onFile?.at ? ' (' + esc(cap.onFile.at) + ')' : ''}.</p>` : `<ul class="fwul">${(cap.reasons || []).map(r => `<li>${esc(r)}</li>`).join('')}</ul>`}
    <div class="bar"><label style="display:grid;gap:4px;font-size:13px;color:var(--mute)">Tailor to an agency (optional)<input id="hCapAgency" placeholder="e.g. Department of Veterans Affairs"></label></div>
    <div class="bar"><button class="${cap.current ? 'ghost' : 'pri'}" id="hCap2">Draft a fresh capability statement</button><button class="ghost" data-go="docs">Upload to the vault</button></div>
    <p class="muted" style="font-size:12px">The draft uses only your profile, documents and real wins. Review it, save it as a PDF, then upload it to the vault's Capability statement row. The scout checks it every morning: age, profile changes, new wins and new past performance documents.</p></div>`;
}
async function click(e) {
  const t = e.target;
  if (t.id === 'hRun') { C.busy(t, 'Checking…', async () => { try { await C.api('maintenance', 'POST'); U.msg = 'Done.'; } catch (err) { U.msg = err.message; } U.data = null; view(); }); return true; }
  if (t.id === 'hCap' || t.id === 'hCap2') { const a = ($('#hCapAgency') || {}).value || ''; t.disabled = true; t.textContent = 'Drafting…'; C.download('capability?agency=' + encodeURIComponent(a), 'capability-statement.html').catch(err => { U.msg = err.message; }).finally(() => view()); return true; }
  return false;
}
const X = window.CGSX || {};
window.CGSX = {
  ...X,
  titles: { ...(X.titles || {}), health: ['Health', 'Daily self-maintenance: what was checked, what was fixed, and what needs you.'] },
  render(w) { X.render?.(w); if (w === 'health') { U.data = null; view(); } },
  async click(e) { if (S.view === 'health' && await click(e)) return true; return X.click ? X.click(e) : false; },
};
})();
