/* Submission vault: standing compliance documents with expiry tracking, shown at the top of Document hub. */
(() => {
const C = window.CGS; const { S, $, esc } = C;
const enc = encodeURIComponent;
const U = { data: null, loading: false, err: '', msg: '', scope: 'all' };
const ST = { on_file: ['On file', '#00c875'], expiring: ['Expires within 30 days', '#fdab3d'], expired: ['Expired', '#df2f4a'], missing: ['Missing', '#c4c4c4'] };
const pill = s => `<span class="pill" style="background:${ST[s][1]};min-width:0">${ST[s][0]}</span>`;
const SC = { federal: 'Federal', nj: 'New Jersey', all: 'Federal and NJ', gsa: 'GSA schedule (MAS) offer' };
const addMonths = (d, m) => { const t = new Date(d + 'T12:00:00Z'); t.setUTCMonth(t.getUTCMonth() + m); return t.toISOString().slice(0, 10); };

async function download(path, name) {
  const r = await fetch('/api/' + path, { headers: { authorization: 'Bearer ' + C.token } });
  if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error(j.error || 'Download failed'); }
  const fn = (r.headers.get('content-disposition') || '').match(/filename="([^"]+)"/)?.[1] || name;
  const a = document.createElement('a'); a.href = URL.createObjectURL(await r.blob()); a.download = fn; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

async function fetchState() {
  U.loading = true;
  try { U.data = await C.api('vault'); U.err = ''; } catch (e) { U.err = e.message; }
  U.loading = false; render();
}

function render() {
  const el = $('#vault'); if (!el || S.view !== 'docs') return;
  if (!U.data) { el.innerHTML = U.err ? `<div class="banner">${esc(U.err)}</div>` : '<div class="empty">Loading the vault…</div>'; if (!U.loading && !U.err) fetchState(); return; }
  const sm = U.data.summary; const t = U.data.today;
  const rows = U.data.slots.filter(s => U.scope === 'all' ? s.scope !== 'gsa' : (s.scope === U.scope || (s.scope === 'all' && U.scope !== 'gsa')));
  const mas = U.data.slots.filter(s => s.scope === 'gsa'); const masDone = mas.filter(s => s.status === 'on_file' || s.status === 'expiring').length;
  el.innerHTML = `<h3 class="gh">Submission vault <small>standing documents submissions ask for; stored as uploaded and never read by Claude</small></h3>
  <div class="cgfunnel" style="margin-bottom:10px"><span><b>${sm.onFile}</b> on file</span><span><b>${sm.expiring}</b> expiring</span><span><b>${sm.expired}</b> expired</span><span><b>${sm.missing}</b> missing</span>
    <span class="grow"></span>${['all', 'federal', 'nj', 'gsa'].map(k => `<button class="${U.scope === k ? 'pri' : 'ghost'}" data-vsc="${k}">${k === 'all' ? 'All' : k === 'gsa' ? 'GSA MAS readiness' : SC[k]}</button>`).join('')}</div>
  ${U.scope === 'gsa' ? `<div class="banner ok">GSA MAS offer readiness: ${masDone} of ${mas.length} documents ready. Follow <a href="https://www.gsa.gov/buy-through-us/purchasing-programs/multiple-award-schedule/help-with-mas-contracts-to-sell-to-government/roadmap-to-get-a-mas-contract" target="_blank" rel="noopener">GSA's roadmap to a MAS contract</a>; the offer itself is signed and submitted by you in eOffer.</div>` : ''}
  ${U.err ? `<div class="banner">${esc(U.err)}</div>` : ''}${U.msg ? `<div class="banner ok">${esc(U.msg)}</div>` : ''}
  <div class="scroll"><table class="stack"><thead><tr><th>Document</th><th>For</th><th>Status</th><th>File</th><th>Expires</th><th></th></tr></thead><tbody>${rows.map(s => `<tr>
    <td data-l="Document" class="nm">${esc(s.name)}<small>${s.always ? 'Always asked for · ' : ''}${esc(s.how)}${s.link ? ` <a href="${esc(s.link)}" target="_blank" rel="noopener">Get it ↗</a>` : ''}</small></td>
    <td data-l="For" class="nowrap">${SC[s.scope]}</td>
    <td data-l="Status">${pill(s.status)}</td>
    <td data-l="File">${s.doc ? `<a href="#" data-vget="${esc(s.doc.id)}">${esc(s.doc.name)}</a>${s.older ? `<small class="muted"> · ${s.older} older</small>` : ''}` : '<span class="muted">—</span>'}</td>
    <td data-l="Expires">${s.doc ? `<input type="date" class="vexp" data-id="${esc(s.doc.id)}" value="${esc(s.doc.expires || '')}" aria-label="Expiry date for ${esc(s.name)}" style="width:auto">` : '—'}</td>
    <td><label class="ghost btnlink vup" style="cursor:pointer">${s.doc ? 'Replace' : 'Upload'}<input type="file" class="vfile" data-slot="${esc(s.id)}" data-months="${s.months || ''}" accept=".pdf,.docx,.xlsx,.png,.jpg,.jpeg" hidden></label></td></tr>`).join('')}</tbody></table></div>
  <p class="muted">PDF, Word, Excel or an image, up to 20 MB. The expiry date is filled from the document's usual validity; change it to the real date on the document. Packages check this vault before they can be approved, and each one downloads as a single zip with everything it needs.</p>`;
}

document.addEventListener('change', async e => {
  const f = e.target.closest?.('.vfile');
  if (f && f.files[0]) {
    const file = f.files[0]; const today = new Date().toISOString().slice(0, 10);
    const fd = new FormData(); fd.append('file', file); fd.append('kind', 'compliance'); fd.append('slot', f.dataset.slot); fd.append('issued', today);
    if (f.dataset.months) fd.append('expires', addMonths(today, +f.dataset.months));
    U.msg = `Uploading ${file.name}…`; render();
    try {
      const r = await fetch('/api/docs', { method: 'POST', headers: { authorization: 'Bearer ' + C.token }, body: fd });
      const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || 'Upload failed');
      U.msg = `${file.name} saved. Check its expiry date.`; U.err = '';
    } catch (err) { U.err = err.message; U.msg = ''; }
    await fetchState(); return;
  }
  const x = e.target.closest?.('.vexp');
  if (x) { try { await C.api('vault/' + enc(x.dataset.id), 'PATCH', { expires: x.value }); U.msg = 'Expiry date saved.'; } catch (err) { U.err = err.message; } fetchState(); }
});

async function click(e) {
  const t = e.target;
  const sc = t.closest('[data-vsc]'); if (sc) { U.scope = sc.dataset.vsc; render(); return true; }
  const g = t.closest('[data-vget]'); if (g) { e.preventDefault(); download('docs/' + enc(g.dataset.vget), 'document').catch(err => { U.err = err.message; render(); }); return true; }
  return false;
}
// The campaign's "Submission bundle" button works from any view.
document.addEventListener('click', e => {
  const b = e.target.closest?.('[data-bundle]'); if (!b) return;
  e.preventDefault(); const old = b.textContent; b.disabled = true; b.textContent = 'Building the bundle…';
  download('bundle/' + enc(b.dataset.bundle), 'submission-bundle.zip').catch(err => C.note ? C.note(err.message) : alert(err.message)).finally(() => { b.disabled = false; b.textContent = old; });
}, true);

const X = window.CGSX || {};
window.CGSX = {
  ...X,
  render(v) { X.render?.(v); if (v === 'docs') { if (U.data && !U.loading && Date.now() - (U.at || 0) > 30000) { U.at = Date.now(); fetchState(); } render(); } },
  async click(e) { if (S.view === 'docs' && await click(e)) return true; return X.click ? X.click(e) : false; },
};
})();
