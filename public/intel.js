/* Forecasts, local bids & news (watched public pages), labor-rate benchmarks (GSA CALC+), and contact history. */
(() => {
const C = window.CGS; const { S, $, esc } = C;
const enc = encodeURIComponent;
const U = { watch: null, rates: null, contacts: null, msg: '', err: '', q: 'Software Developer', small: false, years: 0 };
const KIND = { bids: ['Local bids', '#00c875'], forecast: ['Forecast', '#579bfc'], news: ['News', '#a25ddc'], signal: ['Grant signal', '#037f4c'] };
const pill = k => `<span class="pill" style="background:${KIND[k][1]};min-width:0">${KIND[k][0]}</span>`;
const money = n => n == null ? '—' : '$' + Number(n).toFixed(2);
const when = t => t ? new Date(t).toLocaleString() : 'not yet';

function watchView() {
  const el = $('#watch'); if (!el) return;
  if (!U.watch) { el.innerHTML = '<div class="empty">Loading…</div>'; C.api('watch').then(d => { U.watch = d; render(); }).catch(e => { el.innerHTML = `<div class="banner">${esc(e.message)}</div>`; }); return; }
  const W = U.watch; const have = new Set(W.pages.map(p => p.url));
  const add = W.catalog.filter(c => !have.has(c.url));
  el.innerHTML = `${U.err ? `<div class="banner">${esc(U.err)}</div>` : ''}${U.msg ? `<div class="banner ok">${esc(U.msg)}</div>` : ''}
  <p class="muted">Public pages read every morning with no sign-in: local bid pages, agency procurement forecasts and contracting news. Forecasts land on the board as type Forecast, scored against the expected solicitation. News keeps only headlines about agencies and primes you track. Award news comes straight from USASpending.gov (new federal awards under your NAICS codes) and the Pentagon's daily contract announcements. BidNet Direct (Jersey City and many NJ towns), Public Purchase, IonWave and APEX bid matches come in by email: send them to the inbox address in Workspace &amp; team.</p>
  <h3 class="gh">Watching <small>${W.pages.length} page${W.pages.length === 1 ? '' : 's'}</small></h3>
  ${W.pages.length ? `<div class="scroll"><table class="stack"><thead><tr><th>Page</th><th>Kind</th><th>Last read</th><th>Found</th><th></th></tr></thead><tbody>${W.pages.map(p => `<tr><td data-l="Page" class="nm"><a href="${esc(p.url)}" target="_blank" rel="noopener">${esc(p.name)}</a>${p.last_note ? `<small>${esc(p.last_note)}</small>` : ''}</td><td data-l="Kind">${pill(p.kind)}</td><td data-l="Last read" class="nowrap">${esc(when(p.last_read))}</td><td data-l="Found">${p.last_count ?? '—'}</td><td class="nowrap"><button class="ghost" data-wread="${p.id}">Read now</button> <button class="ghost" data-wdel="${p.id}">Remove</button></td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">Nothing watched yet. Add pages below.</div>'}
  <h3 class="gh">Add a page</h3>
  <div class="bar"><input id="wUrl" placeholder="https:// public bid, forecast or news page" style="flex:2"><input id="wName" placeholder="Name" style="flex:1"><select id="wKind" style="width:auto"><option value="bids">Local bids</option><option value="forecast">Forecast</option><option value="news">News</option><option value="signal">Grant signal</option></select><button class="pri" id="wAdd">Add</button></div>
  ${add.length ? `<p class="muted">Or add one of these:</p><div class="cgfunnel">${add.map(c => `<button class="ghost" data-wcat="${esc(c.url)}" data-name="${esc(c.name)}" data-kind="${c.kind}">+ ${esc(c.name)}</button>`).join('')}</div>` : ''}
  <h3 class="gh">News about what you track <small>${W.news.length}</small></h3>
  ${W.news.length ? `<ul class="fwul">${W.news.map(n => `<li><a href="${esc(n.url)}" target="_blank" rel="noopener">${esc(n.title)}</a> <span class="muted">· ${esc(n.source_name || '')}${n.published ? ' · ' + esc(n.published) : ''}${(n.matched || []).length ? ' · ' + n.matched.map(esc).join(', ') : ''}</span></li>`).join('')}</ul>` : '<p class="muted">No matching headlines yet. They appear once pursuits are tracked and the news pages have been read.</p>'}`;
}

function ratesView() {
  const el = $('#rates'); if (!el) return;
  const R = U.rates;
  el.innerHTML = `<p class="muted">Fully burdened hourly ceiling rates that GSA schedule holders charge for a labor category, from GSA's public <a href="https://buy.gsa.gov/pricing/" target="_blank" rel="noopener">CALC+</a> data. Use them to check your price volume and your MAS pricing.</p>
  <div class="bar"><input id="rQ" value="${esc(U.q)}" placeholder="Labor category, e.g. Cloud Architect" style="flex:2"><label class="chk"><input type="checkbox" id="rSmall" ${U.small ? 'checked' : ''}> Small businesses only</label><select id="rYears" style="width:auto">${[0, 3, 5, 10, 15].map(y => `<option value="${y}" ${U.years == y ? 'selected' : ''}>${y ? y + '+ years' : 'Any experience'}</option>`).join('')}</select><button class="pri" id="rGo">Look up</button></div>
  ${U.err ? `<div class="banner">${esc(U.err)}</div>` : ''}
  ${R ? `<div class="cgkpis"><div class="cgcard"><h4>${esc(R.query)} <small class="muted">${R.sample} rates${R.total > R.sample ? ` of ${R.total}` : ''}</small></h4><div class="cgrow"><div class="cgk"><b>${money(R.p25)}</b><span>25th percentile</span></div><div class="cgk"><b>${money(R.median)}</b><span>median</span></div><div class="cgk"><b>${money(R.p75)}</b><span>75th percentile</span></div><div class="cgk"><b>${money(R.p90)}</b><span>90th percentile</span></div></div></div>
    <div class="cgcard"><h4>By experience</h4><div class="cgrow">${R.bands.map(([l, b]) => `<div class="cgk"><b>${money(b.median)}</b><span>${esc(l)}</span><small>${b.n} rates</small></div>`).join('')}</div></div></div>
    <div class="scroll"><table class="stack"><thead><tr><th>Labor category</th><th>Vendor</th><th>Rate</th><th>Years</th><th>Education</th><th>Size</th></tr></thead><tbody>${R.examples.map(x => `<tr><td data-l="Category">${esc(x.category)}</td><td data-l="Vendor">${esc(x.vendor)}</td><td data-l="Rate">${money(x.price)}</td><td data-l="Years">${esc(x.years ?? '')}</td><td data-l="Education">${esc(x.education || '')}</td><td data-l="Size">${esc(x.size || '')}</td></tr>`).join('')}</tbody></table></div><p class="muted">${esc(R.source)}.</p>` : ''}`;
}

function contactsView() {
  const el = $('#contactsv'); if (!el) return;
  if (!U.contacts) { el.innerHTML = '<div class="empty">Loading…</div>'; C.api('contacts').then(d => { U.contacts = d; render(); }).catch(e => { el.innerHTML = `<div class="banner">${esc(e.message)}</div>`; }); return; }
  const L = U.contacts;
  el.innerHTML = `<p class="muted">Every contracting officer, specialist and program contact named in the solicitations you've read, with the bids they appear on. Talk only to the named contact, about that solicitation, before its questions deadline.</p>
  ${L.length ? `<div class="scroll"><table class="stack"><thead><tr><th>Contact</th><th>Role</th><th>Agency</th><th>Bids</th></tr></thead><tbody>${L.map(c => `<tr><td data-l="Contact" class="nm">${esc(c.name || c.email)}<small>${esc([c.title, c.email, c.phone].filter(Boolean).join(' · '))}</small></td><td data-l="Role">${esc(c.roles.join(', '))}</td><td data-l="Agency">${esc(c.agencies.join(', '))}</td><td data-l="Bids">${c.bids.map(b => `<a href="#" data-open="${esc(b.id)}">${esc(b.title.slice(0, 50))}</a>`).join('<br>')}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">No contacts yet. They are collected when requirements are extracted.</div>'}`;
}

async function click(e) {
  const t = e.target;
  const done = async (fn, ok) => { try { await fn(); U.msg = ok; U.err = ''; } catch (err) { U.err = err.message; U.msg = ''; } U.watch = null; render(); };
  if (t.id === 'wAdd') { t.disabled = true; await done(() => C.api('watch', 'POST', { url: $('#wUrl').value, name: $('#wName').value, kind: $('#wKind').value }), 'Added. It is read every morning; use Read now to read it today.'); return true; }
  const cat = t.closest('[data-wcat]'); if (cat) { await done(() => C.api('watch', 'POST', { url: cat.dataset.wcat, name: cat.dataset.name, kind: cat.dataset.kind }), `Added ${cat.dataset.name}.`); return true; }
  const rd = t.closest('[data-wread]'); if (rd) { rd.disabled = true; rd.textContent = 'Reading…'; await done(async () => { const r = await C.api('watchread/' + rd.dataset.wread, 'POST'); U.msg = r.note === 'unreadable' ? 'That site turns away automated readers; see the note under its name.' : `Read: ${r.found} item${r.found === 1 ? '' : 's'}${r.fresh ? `, ${r.fresh} new on the board` : ''}.`; await C.load(); }, ''); if (!U.msg) U.msg = 'Read.'; render(); return true; }
  const del = t.closest('[data-wdel]'); if (del) { await done(() => C.api('watch/' + del.dataset.wdel, 'DELETE'), 'Removed.'); return true; }
  if (t.id === 'rGo') { U.q = $('#rQ').value; U.small = $('#rSmall').checked; U.years = +$('#rYears').value; t.disabled = true; t.textContent = 'Looking up…'; try { U.rates = await C.api(`rates?q=${enc(U.q)}&small=${U.small ? 1 : 0}&years=${U.years}`); U.err = ''; } catch (err) { U.err = err.message; } render(); return true; }
  return false;
}

function render() { if (S.view === 'watch') watchView(); if (S.view === 'rates') ratesView(); if (S.view === 'contacts') contactsView(); }
const X = window.CGSX || {};
window.CGSX = {
  ...X,
  titles: { ...(X.titles || {}), watch: ['Forecasts, local bids & news', 'Agency forecasts, local NJ bid pages and contracting news, read every morning.'], rates: ['Labor rates', 'What GSA schedule holders charge per hour, by labor category.'], contacts: ['Contacts', 'Buyers and contracting officers across every bid you have read.'] },
  render(v) { X.render?.(v); if (v === 'contacts') U.contacts = null; render(); },
  async click(e) { if (['watch', 'rates', 'contacts'].includes(S.view) && await click(e)) return true; return X.click ? X.click(e) : false; },
};
})();
