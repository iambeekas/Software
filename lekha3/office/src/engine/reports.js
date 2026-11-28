'use strict';
/* Reports computed from the permanent ledger with SQL. Amounts in paisa. */
const U = require('../util');
const D = require('../defaults');
const { outstanding, unapplied, deprTarget, assetBal } = require('./posting');

function balances(co, from, to, opts) {
  opts = opts || {}; const w = []; const a = [];
  if (from) { w.push('j.date >= ?'); a.push(from); } if (to) { w.push('j.date <= ?'); a.push(to); } if (opts.noClosing) w.push("j.kind != 'closing'");
  const rows = co.db.prepare('SELECT jl.account_id id, SUM(jl.dr) dr, SUM(jl.cr) cr FROM journal_lines jl JOIN journals j ON j.id=jl.jid' + (w.length ? ' WHERE ' + w.join(' AND ') : '') + ' GROUP BY jl.account_id').all(...a);
  const b = {}; rows.forEach(r => b[r.id] = { dr: r.dr, cr: r.cr, bal: r.dr - r.cr }); return b;
}
const accounts = co => co.db.prepare('SELECT * FROM accounts ORDER BY code').all();
function trialBalance(co, asAt, opts) {
  opts = opts || {}; const fy = U.fyOf(asAt); const all = balances(co, null, asAt, { noClosing: !opts.postClosing }), pre = balances(co, null, U.addDays(fy.start, -1), { noClosing: !opts.postClosing });
  const RE = co.sys('RE'); let prior = 0; const rows = [];
  const accs = accounts(co); accs.forEach(a => { if (D.isPL(a.cls)) prior += (pre[a.id] || {}).bal || 0; });
  accs.forEach(a => { let bal = D.isPL(a.cls) ? ((all[a.id] || {}).bal || 0) - ((pre[a.id] || {}).bal || 0) : ((all[a.id] || {}).bal || 0); if (a.id === RE && !opts.postClosing) bal += prior; if (bal) rows.push({ id: a.id, code: a.code, name: a.name, cls: a.cls, line: D.CLASSES[a.cls][1], dr: bal > 0 ? bal : 0, cr: bal < 0 ? -bal : 0 }); });
  return rows;
}
function plFigures(co, from, to) {
  const b = balances(co, from, to, { noClosing: true }); const g = {};
  accounts(co).forEach(a => { if (!D.isPL(a.cls)) return; const v = (b[a.id] || {}).bal || 0; const key = D.CLASSES[a.cls][1]; g[key] = g[key] || { total: 0, accs: [] }; const amt = D.TYPE_OF(a.cls) === 'income' ? -v : v; g[key].total += amt; if (amt) g[key].accs.push({ code: a.code, name: a.name, amt }); });
  const G = k => g[k] || { total: 0, accs: [] };
  const rev = G('Revenue').total, cos = G('Cost of sales').total, gp = rev - cos, oi = G('Other income').total, dist = G('Distribution costs').total, adm = G('Administrative expenses').total, fin = G('Finance costs').total;
  const op = gp + oi - dist - adm, pbt = op - fin, tax = G('Income tax expense').total;
  const nature = {}; accounts(co).forEach(a => { if (D.TYPE_OF(a.cls) !== 'expense') return; const v = (b[a.id] || {}).bal || 0; if (!v) return; const k = D.NATURE[a.cls] || 'Other expenses'; nature[k] = (nature[k] || 0) + v; });
  return { groups: g, rev, cos, gp, oi, dist, adm, op, fin, pbt, tax, pat: pbt - tax, nature };
}
function sofp(co, asAt) {
  const all = balances(co, null, asAt); const fy = U.fyOf(asAt);
  const cyp = plFigures(co, fy.start, asAt).pat;
  let unclosedPL = 0; const sec = {};
  accounts(co).forEach(a => { const v = (all[a.id] || {}).bal || 0; if (D.isPL(a.cls)) { unclosedPL -= v; return; } const val = D.DEBIT_NATURE(a.cls) ? v : -v; const [, line, head] = D.CLASSES[a.cls]; const s = sec[head] = sec[head] || {}; const ln = s[line] = s[line] || { total: 0, accs: [] }; ln.total += val; if (val) ln.accs.push({ code: a.code, name: a.name, amt: val }); });
  const eq = sec.Equity = sec.Equity || {}; const re = eq['Retained earnings'] = eq['Retained earnings'] || { total: 0, accs: [] };
  const priorUnclosed = unclosedPL - cyp;
  if (priorUnclosed) re.accs.push({ code: '', name: 'Profit of earlier years not yet closed', amt: priorUnclosed });
  re.accs.push({ code: '', name: 'Profit/(loss) for the current year', amt: cyp }); re.total += unclosedPL;
  const sum = h => Object.values(sec[h] || {}).reduce((s, l) => s + l.total, 0);
  return { sec, nca: sum('Non-current assets'), ca: sum('Current assets'), eq: sum('Equity'), ncl: sum('Non-current liabilities'), cl: sum('Current liabilities') };
}
/* IAS 7 indirect method; closing entries are excluded so the P&L-to-retained-earnings transfer is not a cash item */
function cashFlow(co, from, to) {
  const accs = accounts(co); const open = balances(co, null, U.addDays(from, -1), { noClosing: true }), close = balances(co, null, to, { noClosing: true }), mv = balances(co, from, to, { noClosing: true });
  const pl = plFigures(co, from, to); let depr = 0, gain = 0, cash0 = 0, cash1 = 0, ncaNet = 0, loansGiven = 0; const wc = {}, fin = {};
  const add = (o, k, v) => o[k] = (o[k] || 0) + v; const B = (m, id) => (m[id] || {}).bal || 0;
  const gainAcc = co.sys('GAIN');
  accs.forEach(a => {
    const d = B(close, a.id) - B(open, a.id);
    if (a.cls === 'exp-depr') depr += B(mv, a.id); if (a.id === gainAcc) gain += -B(mv, a.id);
    if (D.isPL(a.cls)) return;
    if (a.cls === 'ca-cash') { cash0 += B(open, a.id); cash1 += B(close, a.id); return; }
    if (!d) return; const label = D.CLASSES[a.cls][1].toLowerCase();
    if (a.cls.startsWith('ca-')) add(wc, '(Increase)/decrease in ' + label, -d);
    else if (['cl-payable', 'cl-tax', 'cl-other'].includes(a.cls)) add(wc, 'Increase/(decrease) in ' + label, -d);
    else if (a.cls === 'nca-invest') loansGiven += -d;
    else if (a.cls.startsWith('nca-')) ncaNet += d;
    else if (a.cls === 'eq-capital') add(fin, 'Capital introduced / (drawings)', -d);
    else if (a.cls.startsWith('eq')) add(fin, 'Dividends and other equity movements', -d);
    else add(fin, 'Proceeds from / (repayment of) borrowings', -d);
  });
  const opBefore = pl.pbt + depr - gain + pl.fin; const wcT = Object.values(wc).reduce((s, v) => s + v, 0);
  const ops = opBefore + wcT - pl.tax - pl.fin; const capex = -ncaNet - depr + gain; const inv = capex + loansGiven; const finT = Object.values(fin).reduce((s, v) => s + v, 0);
  return { pl, depr, gain, opBefore, wc, wcT, ops, capex, loansGiven, inv, fin, finT, net: ops + inv + finT, cash0, cash1 };
}
function ledger(co, accId, from, to, party) {
  const db = co.db; const a = co.account(accId); if (!a) throw new U.AppError('Account not found');
  let ob; const pf = party ? ' AND jl.party_id=?' : ''; const pa = party ? [party] : [];
  if (D.isPL(a.cls)) { const fy = U.fyOf(from); ob = db.prepare("SELECT COALESCE(SUM(jl.dr-jl.cr),0) s FROM journal_lines jl JOIN journals j ON j.id=jl.jid WHERE jl.account_id=? AND j.date>=? AND j.date<? AND j.kind!='closing'" + pf).get(accId, fy.start, from, ...pa).s; }
  else ob = db.prepare('SELECT COALESCE(SUM(jl.dr-jl.cr),0) s FROM journal_lines jl JOIN journals j ON j.id=jl.jid WHERE jl.account_id=? AND j.date<?' + pf).get(accId, from, ...pa).s;
  const rows = db.prepare('SELECT j.id jid, j.jno, j.date, j.kind, j.doc_id, j.doc_type, j.doc_no, j.narration, jl.dr, jl.cr, jl.memo, p.name party FROM journal_lines jl JOIN journals j ON j.id=jl.jid LEFT JOIN parties p ON p.id=jl.party_id WHERE jl.account_id=? AND j.date BETWEEN ? AND ?' + pf + ' ORDER BY j.date, j.seq, jl.line').all(accId, from, to, ...pa);
  let run = ob; rows.forEach(r => { run += r.dr - r.cr; r.bal = run; });
  return { account: a, opening: ob, rows, closing: run };
}
function aged(co, ctrl, asAt) {
  const db = co.db; const rows = {};
  db.prepare('SELECT o.*, p.name FROM open_items o JOIN parties p ON p.id=o.party_id WHERE o.ctrl=? AND o.date<=?').all(ctrl, asAt).forEach(o => {
    const r = rows[o.party_id] = rows[o.party_id] || { party_id: o.party_id, name: o.name, b: [0, 0, 0, 0, 0], advance: 0, total: 0 };
    if (o.amount > 0) { const al = db.prepare('SELECT COALESCE(SUM(amount),0) s FROM allocations WHERE debit_item=? AND date<=?').get(o.id, asAt).s; const out = o.amount - al; if (!out) return; const days = U.daysBetween(o.due, asAt); const k = days <= 0 ? 0 : days <= 30 ? 1 : days <= 60 ? 2 : days <= 90 ? 3 : 4; r.b[k] += out; r.total += out; }
    else if (o.amount < 0) { const al = db.prepare('SELECT COALESCE(SUM(amount),0) s FROM allocations WHERE credit_item=? AND date<=?').get(o.id, asAt).s; const un = -o.amount - al; if (un) { r.advance -= un; r.total -= un; } }
  });
  return Object.values(rows).filter(r => r.total || r.b.some(Boolean) || r.advance).sort((a, b) => b.total - a.total);
}
function openItems(co, party, ctrl) {
  const db = co.db; return db.prepare('SELECT o.*, d.number, d.type FROM open_items o LEFT JOIN documents d ON d.id=o.doc_id WHERE o.party_id=? AND o.ctrl=? AND o.amount>0 ORDER BY o.due, o.id').all(party, ctrl).map(o => Object.assign(o, { outstanding: outstanding(db, o.id) })).filter(o => o.outstanding > 0);
}
function partyStatement(co, party, from, to) {
  const p = co.db.prepare('SELECT * FROM parties WHERE id=?').get(party); const out = [];
  ['AR', 'AP'].forEach(c => { if ((c === 'AR' && p.kind === 'supplier') || (c === 'AP' && p.kind === 'customer')) return; const l = ledger(co, co.sys(c), from, to, party); out.push(Object.assign({ ctrl: c }, l)); });
  return { party: p, ledgers: out };
}
function vatRegister(co, from, to) {
  const db = co.db; const { Ctx, computeDoc } = require('./calc'); const ctx = new Ctx(co); const sales = [], purch = [];
  db.prepare("SELECT d.*, p.name pname, p.pan FROM documents d LEFT JOIN parties p ON p.id=d.party_id WHERE d.type IN ('INV','CN','MIN','BILL','DN','MOUT') AND d.status IN ('posted','reversed','voided') AND d.date BETWEEN ? AND ? ORDER BY d.date, d.id").all(from, to).forEach(d => {
    const doc = Object.assign({}, d, { data: JSON.parse(d.data) }); const T = computeDoc(ctx, doc); const sg = (d.type === 'CN' || d.type === 'DN') ? -1 : 1; const k = d.status === 'voided' ? 0 : sg;
    const row = { id: d.id, type: d.type, date: d.date, no: d.number, ref: d.ref, name: d.pname || '', pan: d.pan || '', total: k * T.total, exempt: k * T.exempt, zero: k * T.zero, taxable: k * T.taxable, vat: k * T.vat, rcm: k * T.rcm, status: d.status };
    if (['INV', 'CN', 'MIN'].includes(d.type)) { if (d.type !== 'MIN' || T.vat) sales.push(row); } else if (d.type !== 'MOUT' || T.vat || T.rcm) purch.push(row);
  });
  // reversals dated in this period of documents from earlier periods
  db.prepare("SELECT d.*, j.date rdate, p.name pname, p.pan FROM documents d JOIN journals j ON j.id=d.reversal_jid LEFT JOIN parties p ON p.id=d.party_id WHERE d.status='reversed' AND d.type IN ('INV','CN','MIN','BILL','DN','MOUT') AND j.date BETWEEN ? AND ?").all(from, to).forEach(d => {
    const doc = Object.assign({}, d, { data: JSON.parse(d.data) }); const T = computeDoc(ctx, doc); const sg = (d.type === 'CN' || d.type === 'DN') ? 1 : -1;
    const row = { id: d.id, type: d.type, date: d.rdate, no: d.number + ' (reversal)', ref: d.ref, name: d.pname || '', pan: d.pan || '', total: sg * T.total, exempt: sg * T.exempt, zero: sg * T.zero, taxable: sg * T.taxable, vat: sg * T.vat, rcm: sg * T.rcm, status: 'reversal' };
    (['INV', 'CN', 'MIN'].includes(d.type) ? sales : purch).push(row);
  });
  const sum = (a, k) => a.reduce((s, r) => s + r[k], 0);
  const out = sum(sales, 'vat') + sum(purch, 'rcm'), inp = sum(purch, 'vat') + sum(purch, 'rcm');
  const ledgerVat = db.prepare("SELECT COALESCE(SUM(CASE WHEN jl.account_id=? THEN jl.cr-jl.dr ELSE 0 END),0) o, COALESCE(SUM(CASE WHEN jl.account_id=? THEN jl.dr-jl.cr ELSE 0 END),0) i FROM journal_lines jl JOIN journals j ON j.id=jl.jid JOIN documents d ON d.id=j.doc_id WHERE j.date BETWEEN ? AND ? AND d.type != 'VATPAY'").get(co.sys('VATOUT'), co.sys('VATIN'), from, to);
  return { sales, purch, out, inp, net: out - inp, ledger: { out: ledgerVat.o, inp: ledgerVat.i }, totals: { s: ['total', 'exempt', 'zero', 'taxable', 'vat'].map(k => sum(sales, k)), p: ['total', 'exempt', 'zero', 'taxable', 'vat', 'rcm'].map(k => sum(purch, k)) } };
}
function tdsRegister(co, from, to) {
  const db = co.db; const tp = co.sys('TDSPAY'), tr = co.sys('TDSREC');
  const rows = db.prepare('SELECT j.date, j.jno, j.doc_id, j.doc_no, jl.tds_code code, jl.tds_base base, jl.cr - jl.dr tds, jl.emp, p.name, p.pan, c.section, c.name cname FROM journal_lines jl JOIN journals j ON j.id=jl.jid LEFT JOIN parties p ON p.id=jl.party_id LEFT JOIN tds_codes c ON c.code=jl.tds_code WHERE jl.account_id=? AND jl.tds_code IS NOT NULL AND j.date BETWEEN ? AND ? ORDER BY j.date, j.seq').all(tp, from, to);
  rows.forEach(r => { const rt = db.prepare('SELECT rate FROM tds_rates WHERE code=? AND eff_from<=? ORDER BY eff_from DESC LIMIT 1').get(r.code, r.date); r.rate = rt ? rt.rate : 0; });
  const deposited = db.prepare('SELECT COALESCE(SUM(jl.dr - jl.cr),0) s FROM journal_lines jl JOIN journals j ON j.id=jl.jid WHERE jl.account_id=? AND jl.tds_code IS NULL AND j.date BETWEEN ? AND ?').get(tp, from, to).s;
  const recv = db.prepare('SELECT j.date, j.doc_id, j.doc_no, jl.dr - jl.cr tds, p.name, p.pan FROM journal_lines jl JOIN journals j ON j.id=jl.jid LEFT JOIN parties p ON p.id=jl.party_id WHERE jl.account_id=? AND j.date BETWEEN ? AND ? AND j.kind != \'closing\' ORDER BY j.date').all(tr, from, to);
  const by = {}; rows.forEach(r => { const b = by[r.code] = by[r.code] || { code: r.code, name: r.cname, section: r.section, base: 0, tds: 0, n: 0 }; b.base += r.base || 0; b.tds += r.tds; b.n++; });
  const bal = db.prepare('SELECT COALESCE(SUM(jl.cr - jl.dr),0) s FROM journal_lines jl JOIN journals j ON j.id=jl.jid WHERE jl.account_id=? AND j.date<=?').get(tp, to).s;
  return { rows, recv, byCode: Object.values(by), deducted: rows.reduce((s, r) => s + r.tds, 0), deposited, payable: bal, recvTotal: recv.reduce((s, r) => s + r.tds, 0) };
}
function stockSummary(co, asAt, wh) {
  const db = co.db; const whs = db.prepare('SELECT * FROM warehouses ORDER BY id').all();
  const items = db.prepare("SELECT * FROM items WHERE type='stock' ORDER BY COALESCE(code,name)").all();
  const q = db.prepare('SELECT item_id, wh_id, SUM(qty) q, SUM(value) v FROM stock_ledger WHERE date<=? GROUP BY item_id, wh_id').all(asAt);
  const m = {}; q.forEach(r => { const o = m[r.item_id] = m[r.item_id] || { q: 0, v: 0, wh: {} }; o.q += r.q; o.v += r.v; o.wh[r.wh_id] = (o.wh[r.wh_id] || 0) + r.q; });
  return { warehouses: whs, rows: items.map(i => { const o = m[i.id] || { q: 0, v: 0, wh: {} }; const avg = o.q > 1e-9 ? o.v / o.q : 0; const qty = wh ? (o.wh[wh] || 0) : o.q; return { id: i.id, code: i.code, name: i.name, unit: i.unit, grp: i.grp, reorder: i.reorder, qty: U.qty(qty), avg, value: wh ? Math.round(qty * avg) : o.v, wh: o.wh }; }) };
}
function stockLedger(co, item, from, to) {
  const db = co.db; const ob = db.prepare('SELECT COALESCE(SUM(qty),0) q, COALESCE(SUM(value),0) v FROM stock_ledger WHERE item_id=? AND date<?').get(item, from);
  const rows = db.prepare('SELECT s.*, j.jno, j.doc_no, j.doc_type, w.name wh FROM stock_ledger s JOIN journals j ON j.id=s.jid JOIN warehouses w ON w.id=s.wh_id WHERE s.item_id=? AND s.date BETWEEN ? AND ? ORDER BY s.date, s.id').all(item, from, to);
  let q = ob.q, v = ob.v; rows.forEach(r => { q = U.qty(q + r.qty); v += r.value; r.bq = q; r.bv = v; });
  return { opening: ob, rows, closing: { q, v } };
}
function assetRegister(co, asAt) {
  const db = co.db; return db.prepare('SELECT f.*, a.name cls FROM fixed_assets f JOIN accounts a ON a.id=f.cost_acc ORDER BY f.tag, f.id').all().map(f => { const b = db.prepare('SELECT COALESCE(SUM(cost),0) c, COALESCE(SUM(accdep),0) d FROM asset_ledger WHERE asset_id=? AND date<=?').get(f.id, asAt); const pending = f.status === 'active' && b.c > 0 ? Math.max(0, deprTarget(f, b.c, asAt) - b.d) : 0; return Object.assign(f, { cost: b.c, accdep: b.d, nbv: b.c - b.d, pending }); });
}
function ppeSchedule(co, from, to) {
  const db = co.db; const cls = {};
  db.prepare("SELECT al.*, f.cost_acc, a.name cls FROM asset_ledger al JOIN fixed_assets f ON f.id=al.asset_id JOIN accounts a ON a.id=f.cost_acc WHERE al.date<=?").all(to).forEach(m => {
    const c = cls[m.cls] = cls[m.cls] || { cost0: 0, add: 0, disp: 0, cost1: 0, dep0: 0, charge: 0, depDisp: 0, dep1: 0 };
    if (m.date < from) { c.cost0 += m.cost; c.dep0 += m.accdep; } else { if (m.cost > 0) c.add += m.cost; else c.disp += m.cost; if (m.accdep > 0) c.charge += m.accdep; else c.depDisp += m.accdep; }
    c.cost1 += m.cost; c.dep1 += m.accdep;
  });
  return cls;
}
function daybook(co, from, to, type) {
  return co.db.prepare("SELECT d.id, d.type, d.number, d.date, d.status, d.total, d.ref, d.narration, p.name party FROM documents d LEFT JOIN parties p ON p.id=d.party_id WHERE d.date BETWEEN ? AND ? AND d.status IN ('posted','reversed','voided')" + (type ? ' AND d.type=?' : '') + ' ORDER BY d.date, d.id').all(...[from, to].concat(type ? [type] : []));
}
function journalReport(co, from, to) {
  const db = co.db; return db.prepare('SELECT * FROM journals WHERE date BETWEEN ? AND ? ORDER BY seq').all(from, to).map(j => Object.assign(j, { lines: db.prepare('SELECT jl.*, a.code, a.name acc FROM journal_lines jl JOIN accounts a ON a.id=jl.account_id WHERE jid=? ORDER BY line').all(j.id) }));
}
/* financial statements pack with notes */
function fsPack(co, from, to) {
  const s = co.settings(); const pl = plFigures(co, from, to); const pf = U.addDays(from, -1); const pfy = U.fyOf(pf);
  const plPrior = plFigures(co, pfy.start, pf); const sp = sofp(co, to), spPrior = sofp(co, pf); const cf = cashFlow(co, from, to);
  const ppe = ppeSchedule(co, from, to); const ss = stockSummary(co, to); const ar = aged(co, 'AR', to), ap = aged(co, 'AP', to);
  const borrowings = accounts(co).filter(a => a.cls === 'ncl-borrowings' || a.cls === 'cl-borrowings').map(a => ({ name: a.name, current: a.cls === 'cl-borrowings', bal: -(((balances(co, null, to)[a.id]) || {}).bal || 0) })).filter(b => b.bal);
  const rev = (pl.groups.Revenue || { accs: [] }).accs;
  const related = co.db.prepare('SELECT id, name FROM parties WHERE related=1').all().map(p => ({ name: p.name, ar: aged(co, 'AR', to).filter(x => x.party_id === p.id).reduce((s2, x) => s2 + x.total, 0), ap: aged(co, 'AP', to).filter(x => x.party_id === p.id).reduce((s2, x) => s2 + x.total, 0) }));
  return { company: s, from, to, prior: { from: pfy.start, to: pf }, pl, plPrior, sofp: sp, sofpPrior: spPrior, cf, notes: { policies: s.policies, ppe, inventories: ss.rows.filter(r => r.qty || r.value), ar, ap, borrowings, revenue: rev, nature: pl.nature, related } };
}
module.exports = { balances, trialBalance, plFigures, sofp, cashFlow, ledger, aged, openItems, partyStatement, vatRegister, tdsRegister, stockSummary, stockLedger, assetRegister, ppeSchedule, daybook, journalReport, fsPack, unapplied };
