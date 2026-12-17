/* Grants with GrantMe: the Grants.gov calls CloudGovSI already scans, shown apart from contracts, each one
   handed to GrantMe for a readiness score, plus the capture profile written out as a file GrantMe imports. */
(() => {
const C = window.CGS; const { S, $, esc } = C;
const GM = 'https://getgrantme.com/app/';
const U = { msg: '' };
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const isGrant = o => o.source === 'Grants.gov' || /^grant\b/i.test(o.type || '');
const grants = () => Object.values(S.opps).filter(isGrant).sort((a, b) => (a.due || '9999').localeCompare(b.due || '9999'));
const safe = u => /^https:\/\//.test(u || '') ? u : '';

/** The capture profile as plain sentences, one fact per line: the format GrantMe's import reads. */
function profileText() {
  const p = S.profile || {};
  const arr = v => Array.isArray(v) ? v.join(', ') : String(v || '');
  const line = (label, v) => arr(v).trim() ? `${label}: ${arr(v).trim()}.` : '';
  const block = (label, v) => String(v || '').trim() ? `\n${label}\n${String(v).trim()}\n` : '';
  const name = p.legalName || 'The company';
  const head = [
    `# ${name}: company profile from CloudGovSI`,
    `Exported ${today()}. Each line is one fact. Confirm the ones that are still true when GrantMe asks.`,
    p.legalName ? `${p.legalName} is the legal name of the company${p.dba ? `, doing business as ${p.dba}` : ''}.` : '',
    p.founded ? `${name} was founded in ${p.founded}.` : '',
    p.state ? `${name} is registered in ${p.state}.` : '',
    p.address ? `${name} is headquartered at ${p.address}.` : '',
    p.uei ? `${name}'s UEI is ${p.uei}.` : '',
    p.cage ? `${name}'s CAGE code is ${p.cage}.` : '',
    line('NAICS codes', p.naics),
    line('SBA size and socioeconomic status', p.sizeStatus),
    line('New Jersey SBE / M/WBE registration', p.njSbe),
    line('Registrations', p.registrations),
    line('Partner statuses', p.partners),
    line('Certifications', p.certifications),
    p.samRegistration?.status ? `SAM.gov registration is ${p.samRegistration.status} until ${p.samRegistration.expires || 'the date on SAM.gov'}.` : '',
  ].filter(Boolean);
  return [head[0], head[1], '', ...head.slice(2), block('## Capabilities', p.capabilities), block('## Past performance', p.pastPerformance), block('## Key personnel', p.personnel)]
    .join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}
function saveProfile() {
  const name = ((S.profile || {}).legalName || 'company').replace(/[^\p{L}\p{N} ._-]/gu, '').trim() || 'company';
  const url = URL.createObjectURL(new Blob([profileText()], { type: 'text/plain;charset=utf-8' }));
  const a = document.createElement('a'); a.href = url; a.download = `${name} profile for GrantMe.txt`; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function view() {
  const el = $('#grants'); if (!el) return;
  const list = grants(); const t = today();
  const open = list.filter(g => !g.due || g.due >= t);
  const p = S.profile || {};
  const filled = ['legalName', 'uei', 'capabilities', 'pastPerformance'].filter(k => String(p[k] || '').trim()).length;
  $('#ctGrants').textContent = open.length || '';
  el.innerHTML = `${U.msg ? `<div class="banner ok">${esc(U.msg)}</div>` : ''}
  <div class="cgcard">
    <h4 style="margin:0 0 6px">Enter your company once, use it for grants too</h4>
    <p class="muted" style="margin:0 0 10px">GrantMe scores how ready a project is for each grant, checks the hard eligibility rules first, and lists the fixes that raise the score. Save your capture profile as a file, then in GrantMe go to <b>Projects → Import a proposal → Or open a text file</b>. Your UEI, NAICS codes, certifications, capabilities, past performance and team come across, and GrantMe asks you to confirm each fact before it uses it.</p>
    <div class="bar" style="margin:0"><button class="pri" id="gmProfile">Save profile for GrantMe (.txt)</button><a class="btn ghost" href="${GM}" target="_blank" rel="noopener">Open GrantMe</a><span class="muted">${filled} of 4 key profile parts filled in${filled < 4 ? ' · <button class="ghost" data-go="profile">Finish the capture profile</button>' : ''}</span></div>
  </div>
  <div class="cgcard" style="margin-top:16px">
    <h4 style="margin:0 0 6px">Grants.gov calls for your company <small class="muted">${open.length} open or forecast</small></h4>
    <p class="muted" style="margin:0 0 10px">From the morning Grants.gov scan, kept apart from contracts. GrantMe reads Grants.gov every day too, so most of these are already on its board with a readiness score. If one is missing, copy its link and paste it in GrantMe's board under <b>Found a call that isn’t here?</b>, then click <b>Add call</b>.</p>
    ${open.length ? `<div class="scroll"><table class="stack"><thead><tr><th>Grant</th><th>Agency</th><th>Closes</th><th>Status</th><th></th></tr></thead><tbody>${open.map(g => `<tr>
      <td data-l="Grant" class="nm">${esc(g.title)}<small>${esc(g.number || '')}${g.summary ? ' · ' + esc(g.summary) : ''}</small></td>
      <td data-l="Agency">${esc(g.agency || '')}</td>
      <td data-l="Closes" class="nowrap">${esc(g.due || 'Not set')}</td>
      <td data-l="Status">${esc(String(g.type || 'Grant').replace(/^Grant\s*/i, '') || 'posted')}</td>
      <td data-l="" class="nowrap">${safe(g.url) ? `<button class="ghost copy" data-copytext="${esc(g.url)}">Copy link</button> <a class="btn ghost" href="${esc(safe(g.url))}" target="_blank" rel="noopener">Grants.gov</a>` : ''} <a class="btn pri" href="${GM}" target="_blank" rel="noopener">Check in GrantMe</a></td>
    </tr>`).join('')}</tbody></table></div>`
    : `<div class="empty"><b>No open grants yet.</b><br>Run the Grants.gov scan from Discover, or wait for tomorrow's 6:17 AM scan.<br><button class="pri" data-go="discover" style="margin-top:10px">Open Discover</button></div>`}
  </div>
  <p class="muted" style="margin-top:12px">GrantMe also covers foundations, past winners, SBIR topics and calls outside the U.S. that CloudGovSI does not scan. <a href="https://getgrantme.com/" target="_blank" rel="noopener">getgrantme.com</a></p>`;
}

async function click(e) {
  const t = e.target;
  if (t.id === 'gmProfile') { saveProfile(); U.msg = 'Saved. In GrantMe, open Projects → Import a proposal and pick the file.'; view(); return true; }
  return false;
}

const X = window.CGSX || {};
window.CGSX = {
  ...X,
  titles: { ...(X.titles || {}), grants: ['Grants with GrantMe', 'Federal grants from Grants.gov, kept apart from contracts, with your company profile ready for GrantMe.'] },
  render(w) { X.render?.(w); const c = $('#ctGrants'); if (c) c.textContent = grants().filter(g => !g.due || g.due >= today()).length || ''; if (w === 'grants') view(); },
  async click(e) { if (S.view === 'grants' && await click(e)) return true; return X.click ? X.click(e) : false; },
};
})();
