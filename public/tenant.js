/* Multi-company SaaS: onboarding, workspace switcher, plan and usage, team and advisers, SAM.gov key, operator console. */
(() => {
const C = window.CGS; const { S, $, esc } = C;
const enc = encodeURIComponent;
const U = { me: null, plan: null, members: null, tenants: null, msg: '', err: '' };
// Back from Stripe Checkout: say what happened, then refresh the plan while the webhook lands.
(() => {
  const q = new URLSearchParams(location.search), b = q.get('billing'); if (!b) return;
  U.msg = b === 'done' ? 'Payment received. Your plan updates in a few seconds.' : 'Checkout was cancelled. Nothing was charged.';
  history.replaceState(null, '', location.pathname + location.hash);
  if (b === 'done') [3000, 8000, 15000].forEach(ms => setTimeout(() => { U.plan = null; if (typeof S !== 'undefined' && S.view === 'workspace') render(); }, ms));
})();
const ROLE = { owner: 'Owner', editor: 'Editor', viewer: 'Viewer (read only)' };

async function refreshMe() {
  try { U.me = await C.api('me'); } catch (e) { return; }
  const op = $('#navOperator'); if (op) op.hidden = !U.me.operator;
  const cur = (() => { try { return localStorage.getItem('cgsi-ws') || ''; } catch (e) { return ''; } })();
  const ws = U.me.workspaces.find(w => w.id === cur) || U.me.workspaces.find(w => w.kind === 'internal') || U.me.workspaces[0];
  const sub = $('#brandSub'); if (sub && ws) sub.textContent = ws.name || 'Government contract capture';
  // A switcher only when someone belongs to more than one company.
  let sw = $('#wsSwitch');
  if (U.me.workspaces.length > 1) {
    if (!sw) { sw = document.createElement('select'); sw.id = 'wsSwitch'; sw.setAttribute('aria-label', 'Switch company workspace'); sw.style.margin = '0 0 10px'; const rail = $('#rail'); rail.insertBefore(sw, rail.children[1]); }
    sw.innerHTML = U.me.workspaces.map(w => `<option value="${esc(w.id)}" ${ws && w.id === ws.id ? 'selected' : ''}>${esc(w.name)}${w.kind === 'customer' && w.plan === 'trial' ? ' (trial)' : ''}</option>`).join('');
  } else if (sw) sw.remove();
}
async function refreshPlan() { try { U.plan = await C.api('plan'); } catch (e) { U.plan = null; } }

document.addEventListener('change', e => {
  if (e.target.id === 'pBill') { U.bill = e.target.value; render(); return; }
  if (e.target.id === 'pApex') { U.apex = e.target.checked; render(); return; }
  if (e.target.id === 'wsSwitch') { try { localStorage.setItem('cgsi-ws', e.target.value); } catch (x) {} location.reload(); }
});

document.addEventListener('submit', async e => {
  if (e.target.id !== 'onboardForm') return;
  e.preventDefault();
  const btn = e.target.querySelector('button'); btn.disabled = true; $('#obMsg').textContent = 'Creating your workspace…';
  try {
    const w = await C.api('workspaces', 'POST', { company: $('#obCompany').value, uei: $('#obUei').value, naics: $('#obNaics').value, samKey: $('#obSam').value });
    try { localStorage.setItem('cgsi-ws', w.id); } catch (x) {}
    $('#onboardForm').hidden = true; $('#signin').hidden = false;
    C.showApp(); refreshMe();
  } catch (err) { $('#obMsg').textContent = err.message; }
  btn.disabled = false;
});

const BILL = { annual: 'Yearly (2 months free)', monthly: 'Monthly' };
const usd = n => '$' + Number(n).toLocaleString();
function planCard(p, owner) {
  if (p.kind === 'internal' || !p.prices) return '';
  const bill = U.bill || 'annual', apex = U.apex ?? !!p.apexClient;
  const b = p.billing, subbed = !!(b && ['active', 'trialing', 'past_due'].includes(b.status));
  const day = s => s ? new Date(s).toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' }) : '';
  const bline = !b ? '' : b.status === 'past_due' ? `<div class="banner">Your last card payment didn't go through. Stripe will try again; update the card under Manage billing to keep your plan.</div>`
    : subbed ? `<p>Paid by card, billed ${b.interval === 'monthly' ? 'monthly' : 'yearly'}. ${b.cancelling ? `Cancels on ${day(b.renews)}.` : `Renews on ${day(b.renews)}.`}</p>`
    : p.lapsed ? `<div class="banner">Your subscription has ended. Subscribe again below to keep using CloudGovSI.</div>` : '';
  return `<div class="cgcard" id="plans"><h4>Plan ${p.requested && !p.checkout ? `<small class="muted">· you asked for ${esc((p.prices.find(x => x.id === p.requested) || {}).name || p.requested)}; the operator will confirm and send an invoice</small>` : ''}${owner && b ? ' <button class="ghost" data-portal="1" style="float:right">Manage billing</button>' : ''}</h4>${bline}
  <div class="bar"><select id="pBill" style="width:auto">${Object.entries(BILL).map(([k, v]) => `<option value="${k}" ${bill === k ? 'selected' : ''}>${v}</option>`).join('')}</select><label class="chk"><input type="checkbox" id="pApex" ${apex ? 'checked' : ''}> I'm an APEX Accelerator client (25% off yearly plans)</label></div>
  <div class="cgplans">${p.prices.map(x => { const yr = apex ? x.apexAnnual : x.annual; const cur = p.plan === x.id;
    return `<div class="cgplan${cur ? ' on' : ''}${x.id === 'starter' ? ' pop' : ''}"><h5>${esc(x.name)}${x.id === 'starter' ? ' <span class="pill" style="background:#00c875;min-width:0">Most picked</span>' : ''}</h5>
    <div class="cgprice">${bill === 'annual' ? `${usd(yr)}<small>/year</small>${apex ? ` <s class="muted">${usd(x.annual)}</s>` : ''}` : `${usd(x.monthly)}<small>/month</small>`}</div>
    <div class="muted">${x.seats} seat${x.seats === 1 ? '' : 's'} + ${x.advisers} free adviser seats · ${x.aiActions.toLocaleString()} AI actions a month · up to ${x.campaignMax} governed submission${x.campaignMax === 1 ? '' : 's'} a day</div>
    <ul class="fwul">${x.features.map(f => `<li>${esc(f)}</li>`).join('')}</ul>
    ${cur ? '<b>Your plan</b>' : !owner ? '' : subbed ? `<button class="ghost" data-portal="1">Switch to ${esc(x.name)}</button>` : p.checkout ? `<button class="${x.id === 'starter' ? 'pri' : 'ghost'}" data-buy="${x.id}">Subscribe to ${esc(x.name)}</button>` : `<button class="${x.id === 'starter' ? 'pri' : 'ghost'}" data-pick="${x.id}">${p.requested === x.id ? 'Requested' : 'Choose ' + esc(x.name)}</button>`}</div>`; }).join('')}</div>
  <p class="muted">Every plan reads the same sources and keeps your data private to your workspace. ${p.checkout ? 'You pay by card through Stripe, and you can change plan, update the card, download invoices or cancel any time under Manage billing. Need an invoice or purchase order instead? Email kmelie@cloudonesoftware.com.' : "Card checkout isn't switched on yet: choosing a plan sends a request, and the operator confirms it and sends an invoice."} <a href="/pricing/" target="_blank" rel="noopener">Compare plans</a></p></div>`;
}

function workspaceView() {
  const el = $('#workspace'); if (!el) return;
  const p = U.plan; if (!p) { el.innerHTML = '<div class="empty">Loading…</div>'; refreshPlan().then(render); return; }
  const owner = p.role === 'owner';
  const pct = p.allowance ? Math.min(100, Math.round(p.used / p.allowance * 100)) : 0;
  const sam = p.secrets.sam_api_key;
  const m = U.members;
  if (!m) C.api('members').then(r => { U.members = r; render(); }).catch(err => { U.err = err.message; render(); });
  el.innerHTML = `${U.err ? `<div class="banner">${esc(U.err)}</div>` : ''}${U.msg ? `<div class="banner ok">${esc(U.msg)}</div>` : ''}
  <div class="cgkpis">
    <div class="cgcard"><h4>${esc(p.name)}</h4><div class="cgrow"><div class="cgk"><b>${esc(p.planName)}</b><span>plan</span>${p.trialEnds && p.plan === 'trial' ? `<small>trial ends ${esc(p.trialEnds)}</small>` : ''}</div><div class="cgk"><b>${p.allowance ? `${p.used}/${p.allowance}` : p.used}</b><span>AI actions this month</span>${p.allowance ? `<small>${pct}% used</small>` : '<small>no limit</small>'}</div><div class="cgk"><b>${p.seats}</b><span>seats</span></div><div class="cgk"><b>${esc(p.status)}</b><span>status</span></div></div>
      <p class="muted">Your workspace's bids, drafts, documents and settings are visible only to the people listed below. ${p.kind === 'customer' ? 'The CloudGovSI operator sees usage counts, never your content.' : 'This is the operator workspace.'}</p></div>
    <div class="cgcard"><h4>SAM.gov API key</h4>${p.kind === 'internal' ? `<p class="muted">The operator key is kept in the Worker settings. ${sam ? `Last replaced ${sam.ageDays} day${sam.ageDays === 1 ? '' : 's'} ago.${sam.ageDays >= 80 ? ' <b>SAM.gov requires a new key every 90 days: replace it now.</b>' : ''}` : 'Its rotation date isn\'t recorded yet.'} When you make a new key on <a href="https://sam.gov/profile/details" target="_blank" rel="noopener">sam.gov</a>, paste it into the Worker's SAM_API_KEY secret, then record it here.</p><div class="bar"><input id="opLast4" maxlength="4" placeholder="Last 4 characters" style="width:160px" ${owner ? '' : 'disabled'}><button class="ghost" id="opRotated" ${owner ? '' : 'disabled'}>I replaced the key today</button></div>` : `
      <p class="muted">${sam ? `Key ending …${esc(sam.last4)}, set ${sam.ageDays} day${sam.ageDays === 1 ? '' : 's'} ago.${sam.ageDays >= 80 ? ' <b>SAM.gov asks for a new key every 90 days: replace it now.</b>' : ''}` : 'No key yet. SAM.gov scans, attachments and the registration check need your own key.'} Get it at <a href="https://sam.gov/profile/details" target="_blank" rel="noopener">sam.gov → your profile → Public API Key</a>. It is stored encrypted and never shown again.</p>
      <div class="bar"><input id="samKey" type="password" autocomplete="off" placeholder="Paste your SAM.gov API key" ${owner ? '' : 'disabled'} style="flex:1"><button class="pri" id="samSave" ${owner ? '' : 'disabled'}>Save key</button></div>`}</div>
  </div>
  ${planCard(p, owner)}
  <div class="cgcard"><h4>Bid email inbox</h4><p class="muted">Send Public Purchase, IonWave and BidNet Direct bid notices to <b>${esc(p.inbound || 'not set up')}</b>. They land on this workspace's board only.</p>${p.inbound ? `<button class="ghost copy" data-copytext="${esc(p.inbound)}">Copy address</button>` : ''}</div>
  <div class="cgcard"><h4>Team and advisers</h4>
    <p class="muted">Add teammates, or up to ${p.advisers || 3} outside advisers (your APEX Accelerator counselor, a mentor, your accountant) on free read-only seats that don't count against your plan: they can read packages and comment, but can't change or approve anything.</p>
    ${owner ? `<div class="bar"><input id="mEmail" type="email" placeholder="name@company.com" style="flex:1"><select id="mRole" style="width:auto"><option value="editor">Editor</option><option value="viewer">Viewer (read only)</option><option value="owner">Owner</option></select><input id="mLabel" placeholder="Label, e.g. NJIT APEX counselor" style="flex:1"><label class="chk"><input type="checkbox" id="mAdviser"> Free adviser seat (read only)</label><button class="pri" id="mAdd">Add</button></div>` : ''}
    ${m ? `<div class="scroll"><table class="stack"><thead><tr><th>Person</th><th>Role</th><th>Since</th><th></th></tr></thead><tbody>${m.invites.map(i => `<tr><td data-l="Person">${esc(i.email)}${i.label ? ` <small class="muted">· ${esc(i.label)}</small>` : ''}${i.adviser ? ' <small class="muted">· free adviser seat</small>' : ''}</td><td data-l="Role">${esc(ROLE[i.role] || i.role)}</td><td data-l="Since">${esc(String(i.created_at).slice(0, 10))}</td><td>${owner ? `<button class="ghost" data-mdel="${esc(i.email)}">Remove</button>` : ''}</td></tr>`).join('')}</tbody></table></div><p class="muted">${m.members.length} signed-in member${m.members.length === 1 ? '' : 's'}.</p>` : '<p class="muted">Loading…</p>'}
  </div>`;
}

function operatorView() {
  const el = $('#operator'); if (!el) return;
  if (!U.tenants) { el.innerHTML = '<div class="empty">Loading workspaces…</div>'; C.api('admin').then(t => { U.tenants = t; render(); }).catch(err => { el.innerHTML = `<div class="banner">${esc(err.message)}</div>`; }); return; }
  const T = U.tenants;
  el.innerHTML = `<div class="banner ok">Counts only. The operator console never shows a workspace's bids, drafts, documents or settings.</div>
  <div class="cgfunnel" style="margin-bottom:10px"><span><b>${T.filter(t => t.kind === 'customer').length}</b> customer workspaces</span><span><b>${T.filter(t => t.plan === 'trial').length}</b> on trial</span><span><b>${T.filter(t => t.status === 'suspended').length}</b> suspended</span><span><b>${T.filter(t => t.plan_requested).length}</b> plan requests</span></div>
  <div class="scroll"><table class="stack"><thead><tr><th>Workspace</th><th>Created</th><th>Members</th><th>Bids</th><th>Submitted</th><th>AI this month</th><th>Plan</th><th>Status</th></tr></thead><tbody>${T.map(t => `<tr><td data-l="Workspace" class="nm">${esc(t.name)}<small>${esc(t.created_by || '')}${t.kind === 'internal' ? ' · operator' : ''}</small></td><td data-l="Created" class="nowrap">${esc(String(t.created_at).slice(0, 10))}</td><td data-l="Members">${t.members}</td><td data-l="Bids">${t.opportunities}</td><td data-l="Submitted">${t.submitted}</td><td data-l="AI">${t.usage_month === new Date().toISOString().slice(0, 7) ? t.claude_calls : 0}</td>
    <td data-l="Plan">${t.kind === 'internal' ? 'Operator' : `<select class="tplan" data-id="${esc(t.id)}" style="width:auto">${['trial', 'scout', 'starter', 'pro', 'enterprise'].map(p => `<option ${t.plan === p ? 'selected' : ''}>${p}</option>`).join('')}</select>${t.plan === 'trial' ? `<small> to ${esc(t.trial_ends || '')}</small>` : ''}${t.plan_requested ? `<small> · <b>asked for ${esc(t.plan_requested)}</b> (${esc(t.plan_billing || 'annual')}${t.apex_client ? ', APEX client' : ''})</small>` : t.apex_client ? '<small> · APEX client</small>' : ''}`}</td>
    <td data-l="Status">${t.kind === 'internal' ? 'active' : `<select class="tstat2" data-id="${esc(t.id)}" style="width:auto">${['active', 'suspended'].map(p => `<option ${t.status === p ? 'selected' : ''}>${p}</option>`).join('')}</select>`}</td></tr>`).join('')}</tbody></table></div>`;
}

document.addEventListener('change', async e => {
  const p = e.target.closest?.('.tplan, .tstat2'); if (!p) return;
  try { await C.api('admin/' + enc(p.dataset.id), 'PATCH', p.classList.contains('tplan') ? { plan: p.value } : { status: p.value }); U.tenants = null; render(); } catch (err) { C.note(err.message); }
});

async function click(e) {
  const t = e.target;
  if (t.id === 'samSave') { const v = $('#samKey').value.trim(); if (!v) return true; t.disabled = true; try { await C.api('secret', 'PUT', { name: 'sam_api_key', value: v }); U.msg = 'SAM.gov key saved.'; U.err = ''; await refreshPlan(); } catch (err) { U.err = err.message; } render(); return true; }
  if (t.id === 'opRotated') { t.disabled = true; try { await C.api('keyrotated', 'POST', { last4: $('#opLast4').value }); U.msg = 'Rotation recorded. You will be reminded at 80 days.'; await refreshPlan(); } catch (err) { U.err = err.message; } render(); return true; }
  const by = t.closest('[data-buy]'); if (by) { by.disabled = true; by.textContent = 'Opening checkout…'; try { const r = await C.api('checkout', 'POST', { plan: by.dataset.buy, billing: U.bill || 'annual', apexClient: U.apex ?? !!U.plan.apexClient }); location.href = r.url; return true; } catch (err) { U.err = err.message; } render(); return true; }
  const po = t.closest('[data-portal]'); if (po) { po.disabled = true; try { const r = await C.api('billingportal', 'POST', {}); location.href = r.url; return true; } catch (err) { U.err = err.message; } render(); return true; }
  const pk = t.closest('[data-pick]'); if (pk) { pk.disabled = true; try { const r = await C.api('subscription', 'POST', { plan: pk.dataset.pick, billing: U.bill || 'annual', apexClient: U.apex ?? !!U.plan.apexClient }); U.msg = r.quote ? `Requested ${r.quote.plan}: ${usd(r.quote.total)} a ${r.quote.per}${r.quote.discount ? ` after the ${usd(r.quote.discount)} APEX discount` : ''}. The operator will confirm and send an invoice.` : 'Requested.'; U.err = ''; await refreshPlan(); } catch (err) { U.err = err.message; } render(); return true; }
  if (t.id === 'mAdd') { t.disabled = true; try { const r = await C.api('members', 'POST', { email: $('#mEmail').value, role: $('#mRole').value, label: $('#mLabel').value, adviser: $('#mAdviser').checked }); U.msg = r.joined ? 'Added. They can open this workspace now.' : 'Added. They join the first time they sign in with that email.'; U.err = ''; U.members = null; } catch (err) { U.err = err.message; } render(); return true; }
  const d = t.closest('[data-mdel]'); if (d) { if (d.dataset.sure !== '1') { d.dataset.sure = '1'; d.textContent = 'Click again to remove'; return true; } try { await C.api('members/' + enc(d.dataset.mdel), 'DELETE'); U.members = null; U.msg = 'Removed.'; } catch (err) { U.err = err.message; } render(); return true; }
  return false;
}

function render() { if (S.view === 'workspace') workspaceView(); if (S.view === 'operator') operatorView(); }
const X = window.CGSX || {};
window.CGSX = {
  ...X,
  titles: { ...(X.titles || {}), workspace: ['Workspace & team', 'Your plan, your SAM.gov key, your bid inbox, and who can see this workspace.'], operator: ['Operator console', 'Every company workspace on CloudGovSI, by the numbers.'] },
  render(v) { X.render?.(v); if (v === 'workspace' && Date.now() - (U.at || 0) > 30000) { U.at = Date.now(); refreshPlan().then(render); } render(); },
  async click(e) { if (['workspace', 'operator'].includes(S.view) && await click(e)) return true; return X.click ? X.click(e) : false; },
};
setTimeout(() => { if (C.token) refreshMe(); }, 1500);
})();
