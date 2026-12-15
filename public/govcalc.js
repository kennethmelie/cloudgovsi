/* Pure date and price math for debriefs, protests and the price volume. No DOM, no network: loaded by the app and by tests. */
(function (root) {
const pad = n => String(n).padStart(2, '0');
const iso = d => d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate());
const parse = s => { if (!/^\d{4}-\d{2}-\d{2}$/.test(s || '')) return null; const d = new Date(s + 'T12:00:00Z'); return isNaN(d) ? null : d; };
const plus = (d, n) => { const t = new Date(d); t.setUTCDate(t.getUTCDate() + n); return t; };

/* Federal holidays (5 U.S.C. 6103), with the Friday/Monday observed day when one falls on a weekend. */
function nth(y, m, wd, n) { const d = new Date(Date.UTC(y, m, 1, 12)); while (d.getUTCDay() !== wd) d.setUTCDate(d.getUTCDate() + 1); d.setUTCDate(d.getUTCDate() + 7 * (n - 1)); return d; }
function last(y, m, wd) { const d = new Date(Date.UTC(y, m + 1, 0, 12)); while (d.getUTCDay() !== wd) d.setUTCDate(d.getUTCDate() - 1); return d; }
function observed(d) { const w = d.getUTCDay(); return w === 6 ? plus(d, -1) : w === 0 ? plus(d, 1) : d; }
const HOL = {};
function holidays(y) {
  if (HOL[y]) return HOL[y];
  const f = (m, day) => observed(new Date(Date.UTC(y, m, day, 12)));
  const list = [f(0, 1), nth(y, 0, 1, 3), nth(y, 1, 1, 3), last(y, 4, 1), f(5, 19), f(6, 4), nth(y, 8, 1, 1), nth(y, 9, 1, 2), f(10, 11), nth(y, 10, 4, 4), f(11, 25)];
  return (HOL[y] = new Set(list.map(iso).concat(iso(observed(new Date(Date.UTC(y + 1, 0, 1, 12)))))));
}
const isBiz = d => d.getUTCDay() !== 0 && d.getUTCDay() !== 6 && !holidays(d.getUTCFullYear()).has(iso(d));
/* Calendar days; a period that ends on a weekend or federal holiday runs to the next business day (FAR 33.101, 4 CFR 21.0(d)). */
function calDays(s, n) { const d0 = parse(s); if (!d0) return null; let d = plus(d0, n); while (!isBiz(d)) d = plus(d, 1); return iso(d); }
function bizDays(s, n) { const d0 = parse(s); if (!d0) return null; let d = d0, k = 0; while (k < n) { d = plus(d, 1); if (isBiz(d)) k++; } return iso(d); }
const later = (...xs) => xs.filter(Boolean).sort().slice(-1)[0] || null;
const daysLeft = (date, today) => { const a = parse(date), b = parse(today); return a && b ? Math.round((a - b) / 864e5) : null; };

/* Kinds of buy, as the person picks them. */
const KINDS = {
  far15: 'Negotiated contract (FAR Part 15)',
  far16: 'Task or delivery order under an IDIQ (FAR 16.5)',
  far8: 'GSA Schedule order (FAR 8.4)',
  far13: 'Simplified acquisition (FAR Part 13)',
  far14: 'Sealed bid (FAR Part 14)',
  nj: 'New Jersey state contract (Division of Purchase and Property)',
  state: 'Other state or local',
};

/**
 * Deadlines after a loss. Input dates are YYYY-MM-DD.
 * x = { kind, dod, notice: 'award'|'exclusion', noticeDate, requested, offered, held, answered, setAside, orderOver75 }
 * Returns [{ key, label, date, rule, note, done }] in date order, plus warnings.
 */
function deadlines(x) {
  const out = []; const warn = [];
  const add = (key, label, date, rule, note) => { if (date) out.push({ key, label, date, rule, note: note || '' }); };
  const n = x.noticeDate; if (!parse(n)) return { list: [], warn: ['Enter the date you were told about the award or your exclusion.'] };
  const fed = !['nj', 'state'].includes(x.kind);
  if (!fed) {
    if (x.kind === 'nj') add('njprotest', 'Protest the notice of intent to award', bizDays(n, 10), 'N.J.A.C. 17:12-3.3', 'Ten business days from the notice of intent to award, unless the solicitation sets another period. Check the notice itself.');
    warn.push(x.kind === 'nj' ? 'New Jersey also lets you ask for the evaluation committee report through OPRA. Ask the procurement specialist first.' : "State and local protest rules differ by jurisdiction. Read the solicitation's protest clause today: many give only 5 to 10 days.");
    if (x.setAside) add('size', 'Size or status protest (if the award used an SBA program)', bizDays(n, 5), '13 CFR 121.1004', 'Only for SBA-defined set-asides.');
    return { list: out.sort((a, b) => a.date.localeCompare(b.date)), warn };
  }
  const debriefRule = { far15: x.notice === 'exclusion' ? 'FAR 15.505(a)(1)' : 'FAR 15.506(a)(1)', far16: 'FAR 16.505(b)(6)' }[x.kind];
  const required = x.kind === 'far15' || (x.kind === 'far16' && x.orderOver75);
  const reqBy = required ? calDays(n, 3) : null;
  if (required) add('request', x.notice === 'exclusion' ? 'Ask in writing for a pre-award debriefing' : 'Ask in writing for a debriefing', reqBy, debriefRule, 'Miss this and you lose the right to a required debriefing, and the later protest clocks below.');
  else if (x.kind === 'far8') add('explain', 'Ask for a brief explanation of the award', calDays(n, 3), 'FAR 8.405-2(d)', 'Not a required debriefing, so it does not extend the protest clock.');
  else if (x.kind === 'far16') warn.push('Orders of $7.5 million or less get no required debriefing, so the protest clock runs from the award notice.');
  else if (['far13', 'far14'].includes(x.kind)) warn.push(x.kind === 'far14' ? 'Sealed bids have no debriefing. The protest clock runs from bid opening or the award notice.' : 'Simplified buys have only a brief explanation on request (FAR 13.106-3(d)). The protest clock runs from the award notice.');
  const timely = required && x.requested && reqBy && x.requested <= reqBy;
  if (required && x.requested && !timely) warn.push('The debriefing request went in after the 3-day deadline, so the protest clocks run from the award notice.');
  if (timely && x.dod && x.held && x.notice !== 'exclusion') add('questions', 'Send any follow-up questions (DoD enhanced debriefing)', bizDays(x.held, 2), 'DFARS 215.506-70(b)', 'The debriefing stays open until the agency answers them in writing.');
  const concluded = timely ? (x.dod && x.answered ? x.answered : x.held) : null;
  const basis = concluded || n;
  if (timely && !x.held) warn.push('Enter the date the debriefing was held. Until then the protest deadline counts from it, not from the award notice.');
  else add('gao', 'File a protest at GAO', calDays(basis, 10), '4 CFR 21.2(a)(2)', timely ? 'Ten days after the debriefing ends. Do not file before the debriefing date offered.' : 'Ten days after you knew, or should have known, the grounds for protest.');
  if (timely && !x.held) { /* skip GAO and agency until held */ } else add('agency', 'Or protest to the agency', calDays(basis, 10), 'FAR 33.103(e)', 'Agency-level protests use the same ten days.');
  if (x.notice !== 'exclusion') {
    const stay = timely ? later(calDays(n, 10), calDays(x.dod && concluded ? concluded : x.offered || x.held, 5)) : calDays(n, 10);
    if (stay && !(timely && !x.held && !x.offered)) add('stay', 'File, and have GAO notify the agency, to stop performance', stay, '31 U.S.C. 3553(d)(4)', 'Inside this window the agency must suspend work while GAO decides. After it, work goes on during the protest.');
  }
  if (x.setAside) add('size', 'Size or status protest to the contracting officer', bizDays(n, 5), '13 CFR 121.1004', 'If you think the winner is not small, or not eligible for the set-aside.');
  if (x.kind === 'far16') warn.push('GAO hears protests of IDIQ orders only above a dollar threshold, and some orders can only go to the agency ombudsman. Check the current threshold before filing.');
  warn.push('The Court of Federal Claims has no fixed deadline, but waiting can cost you the right to a stay. Talk to procurement counsel early.');
  return { list: out.sort((a, b) => a.date.localeCompare(b.date)), warn };
}

/* Price volume. m = { years, esc, fringe, overhead, ga, fee, odc, ptw, lines: [{cat, rate, hours, wd}] } with percents as numbers (25 = 25%). */
function price(m) {
  const num = v => { const x = Number(String(v ?? '').replace(/[$,%\s]/g, '')); return isFinite(x) ? x : 0; };
  const p = k => num(m[k]) / 100;
  const years = Math.min(10, Math.max(1, Math.round(num(m.years)) || 1));
  const esc = p('esc');
  const wrap = (1 + p('fringe')) * (1 + p('overhead')) * (1 + p('ga')) * (1 + p('fee'));
  const lines = (m.lines || []).filter(l => l && (l.cat || num(l.rate) || num(l.hours))).map(l => {
    const rate = num(l.rate), hours = num(l.hours), wd = num(l.wd);
    const perYear = []; for (let y = 0; y < years; y++) { const r = rate * Math.pow(1 + esc, y); perYear.push({ rate: r, billed: r * wrap, total: r * wrap * hours }); }
    return { cat: String(l.cat || ''), rate, hours, wd, billed: rate * wrap, belowWd: wd > 0 && rate < wd, perYear };
  });
  const odcRow = []; for (let y = 0; y < years; y++) odcRow.push(num(m.odc) * Math.pow(1 + esc, y) * (1 + p('ga')) * (1 + p('fee')));
  const yearTotals = []; for (let y = 0; y < years; y++) yearTotals.push(lines.reduce((s, l) => s + l.perYear[y].total, 0) + odcRow[y]);
  const total = yearTotals.reduce((s, v) => s + v, 0);
  const labor = lines.reduce((s, l) => s + l.perYear.reduce((a, b) => a + b.rate * l.hours, 0), 0);
  const ptw = num(m.ptw);
  return { years, wrap, lines, odcRow, yearTotals, total, directLabor: labor, hours: lines.reduce((s, l) => s + l.hours, 0) * years, ptw, gap: ptw > 0 ? (total - ptw) / ptw : null, belowWd: lines.filter(l => l.belowWd).length };
}

const api = { holidays, isBiz, calDays, bizDays, deadlines, price, daysLeft, KINDS };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
else root.CGSCalc = api;
})(typeof window !== 'undefined' ? window : globalThis);
