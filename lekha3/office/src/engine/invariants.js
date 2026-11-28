'use strict';
/*
 * Accounting invariants. These must hold at all times. They run inside every posting
 * transaction (the posting is rolled back if any fails) and on demand from the Integrity page.
 */
const U = require('../util');
const D = require('../defaults');
const { journalFingerprint } = require('./posting');

function sumAcc(db, where, args) { return db.prepare('SELECT COALESCE(SUM(jl.dr - jl.cr),0) s FROM journal_lines jl JOIN accounts a ON a.id = jl.account_id JOIN journals j ON j.id = jl.jid WHERE ' + where).get(...(args || [])).s; }

function checks(co, opts) {
  opts = opts || {}; const db = co.db; const R = [];
  const add = (key, name, pass, detail) => R.push({ key, name, pass: !!pass, detail: detail || '' });
  const fmt = p => ((p / 100) + 0 || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  // 1. debits = credits (overall and per journal)
  const tot = db.prepare('SELECT COALESCE(SUM(dr),0) dr, COALESCE(SUM(cr),0) cr FROM journal_lines').get();
  const bad = db.prepare('SELECT j.jno FROM journal_lines jl JOIN journals j ON j.id=jl.jid GROUP BY jl.jid HAVING SUM(jl.dr) != SUM(jl.cr) LIMIT 5').all();
  add('balanced', 'Total debits equal total credits', tot.dr === tot.cr && !bad.length, tot.dr === tot.cr && !bad.length ? 'Debits and credits both ' + fmt(tot.dr) : 'Debits ' + fmt(tot.dr) + ', credits ' + fmt(tot.cr) + (bad.length ? '; unbalanced: ' + bad.map(b => b.jno).join(', ') : ''));

  // 2. assets = equity + liabilities (+ unclosed profit)
  const byType = {}; db.prepare('SELECT a.cls, COALESCE(SUM(jl.dr - jl.cr),0) s FROM journal_lines jl JOIN accounts a ON a.id = jl.account_id GROUP BY a.cls').all().forEach(r => { const t = D.TYPE_OF(r.cls); byType[t] = (byType[t] || 0) + r.s; });
  const A = byType.asset || 0, L = -(byType.liability || 0), Eq = -(byType.equity || 0), P = -((byType.income || 0) + (byType.expense || 0));
  add('accounting_equation', 'Assets equal equity plus liabilities', A === L + Eq + P, 'Assets ' + fmt(A) + ' = liabilities ' + fmt(L) + ' + equity ' + fmt(Eq + P) + (A === L + Eq + P ? '' : ' (difference ' + fmt(A - L - Eq - P) + ')'));

  // 3. inventory subledger = inventory control; quantities never negative
  const inv = co.sys('INV'); const glInv = sumAcc(db, 'jl.account_id = ?', [inv]);
  const sl = db.prepare('SELECT COALESCE(SUM(value),0) v FROM stock_ledger').get().v;
  add('inventory', 'Inventory subledger reconciles to the inventory control account', glInv === sl, 'Stock ledger ' + fmt(sl) + ', inventory account ' + fmt(glInv));
  const neg = db.prepare('SELECT i.name, w.name wh, SUM(s.qty) q FROM stock_ledger s JOIN items i ON i.id=s.item_id JOIN warehouses w ON w.id=s.wh_id GROUP BY s.item_id, s.wh_id HAVING SUM(s.qty) < -0.00001 LIMIT 5').all();
  const negv = db.prepare('SELECT i.name, SUM(s.value) v, SUM(s.qty) q FROM stock_ledger s JOIN items i ON i.id=s.item_id GROUP BY s.item_id HAVING SUM(s.value) < 0 OR (ABS(SUM(s.qty)) < 0.00001 AND SUM(s.value) != 0) LIMIT 5').all();
  add('stock_nonnegative', 'Stock quantities and values are never negative', !neg.length && !negv.length, neg.length || negv.length ? neg.map(n => n.name + ' in ' + n.wh + ': ' + n.q).concat(negv.map(n => n.name + ': value ' + fmt(n.v) + ' on qty ' + n.q)).join('; ') : 'All items and warehouses have zero or positive stock');

  // 4/5. receivables and payables subledgers = control accounts
  ['AR', 'AP'].forEach(c => {
    const acc = co.sys(c); const gl = sumAcc(db, 'jl.account_id = ?', [acc]) * (c === 'AR' ? 1 : -1);
    const sub = db.prepare('SELECT COALESCE(SUM(amount),0) s FROM open_items WHERE ctrl=?').get(c).s;
    const noParty = db.prepare('SELECT COUNT(*) n FROM journal_lines WHERE account_id=? AND party_id IS NULL').get(acc).n;
    const overAlloc = db.prepare('SELECT COUNT(*) n FROM (SELECT o.id, o.amount, COALESCE((SELECT SUM(amount) FROM allocations WHERE debit_item=o.id),0) al FROM open_items o WHERE o.ctrl=? AND o.amount>0) WHERE al > amount OR al < 0').get(c).n;
    add(c === 'AR' ? 'receivables' : 'payables', (c === 'AR' ? 'Receivables' : 'Payables') + ' subledger reconciles to the ' + (c === 'AR' ? 'AR' : 'AP') + ' control account', gl === sub && !noParty && !overAlloc, 'Party ledgers ' + fmt(sub) + ', control account ' + fmt(gl) + (noParty ? '; ' + noParty + ' line(s) without a party' : '') + (overAlloc ? '; ' + overAlloc + ' over-allocated item(s)' : ''));
  });

  // 6. fixed-asset register = PPE cost and accumulated depreciation
  const faAccs = db.prepare("SELECT id FROM accounts WHERE control='FA'").all().map(r => r.id); const depAcc = co.sys('ACCDEP');
  const glCost = faAccs.length ? sumAcc(db, 'jl.account_id IN (' + faAccs.join(',') + ')') : 0; const glDep = -sumAcc(db, 'jl.account_id = ?', [depAcc]);
  const reg = db.prepare('SELECT COALESCE(SUM(cost),0) c, COALESCE(SUM(accdep),0) d FROM asset_ledger').get();
  const faNoAsset = faAccs.length ? db.prepare('SELECT COUNT(*) n FROM journal_lines WHERE (account_id IN (' + faAccs.join(',') + ') OR account_id=?) AND asset_id IS NULL').get(depAcc).n : 0;
  add('fixed_assets', 'Fixed-asset register reconciles to PPE and accumulated depreciation', glCost === reg.c && glDep === reg.d && !faNoAsset, 'Register cost ' + fmt(reg.c) + ' vs accounts ' + fmt(glCost) + '; register depreciation ' + fmt(reg.d) + ' vs account ' + fmt(glDep) + (faNoAsset ? '; ' + faNoAsset + ' line(s) without an asset' : ''));

  // 7. cash flow movement = closing − opening cash, for the current financial year to date
  try {
    const fy = U.fyOf(U.today()); const cf = require('./reports').cashFlow(co, fy.start, U.today());
    add('cash_flow', 'Cash flow movement reconciles to opening and closing cash', cf.cash0 + cf.net === cf.cash1, 'Opening ' + fmt(cf.cash0) + ' + net cash flow ' + fmt(cf.net) + ' = closing ' + fmt(cf.cash1) + (cf.cash0 + cf.net === cf.cash1 ? '' : ' (difference ' + fmt(cf.cash0 + cf.net - cf.cash1) + ')'));
  } catch (e) { add('cash_flow', 'Cash flow movement reconciles to opening and closing cash', false, e.message); }

  // 8. closed periods unchanged
  const closed = db.prepare("SELECT * FROM periods WHERE status IN ('closed','locked')").all(); const changed = [];
  closed.forEach(p => { const c = db.prepare("SELECT * FROM period_closures WHERE period_id=? AND action IN ('close','lock') ORDER BY id DESC LIMIT 1").get(p.id); if (!c) return; if (periodSnapshot(db, p).hash !== c.snapshot) changed.push(p.name); });
  add('closed_periods', 'Closed periods remain unchanged', !changed.length, changed.length ? 'Changed after closing: ' + changed.join(', ') : closed.length + ' closed period(s) verified against their closing fingerprint');

  if (!opts.fast) {
    // 9. gapless journal numbering and intact seal chain
    const js = db.prepare('SELECT j.id, j.seq, s.hash, s.prev_hash FROM journals j LEFT JOIN journal_seals s ON s.jid=j.id ORDER BY j.seq').all();
    let gap = null, broken = null, prev = 'GENESIS';
    js.forEach((j, i) => { if (j.seq !== i + 1 && !gap) gap = j.seq; if (!broken) { if (!j.hash || j.prev_hash !== prev || U.sha(prev + journalFingerprint(db, j.id)) !== j.hash) broken = j.seq; prev = j.hash; } });
    add('journal_sequence', 'Journal numbers are continuous and every journal is sealed', !gap && !broken, gap ? 'Gap at journal ' + gap : broken ? 'Seal does not match at journal ' + broken + ' (record altered outside Lekha)' : js.length + ' journals, numbering continuous, seals intact');
    // 10. audit chain
    const au = co.verifyAudit(); add('audit_chain', 'Audit trail is complete and untampered', au.ok, au.ok ? au.n + ' audit records verified' : 'Audit chain broken at record ' + au.at);
    // 11. documents and journals agree
    const orphan = db.prepare("SELECT COUNT(*) n FROM documents d WHERE d.status IN ('posted','reversed','voided') AND (d.journal_id IS NULL OR NOT EXISTS (SELECT 1 FROM journals j WHERE j.id=d.journal_id AND j.doc_id=d.id))").get().n;
    const unrev = db.prepare("SELECT COUNT(*) n FROM documents d WHERE d.status IN ('reversed','voided') AND NOT EXISTS (SELECT 1 FROM journal_links l WHERE l.jid=d.journal_id)").get().n;
    add('doc_journal', 'Every posted document has its journal, and every reversal is linked', !orphan && !unrev, orphan || unrev ? orphan + ' document(s) without a journal, ' + unrev + ' reversal(s) without a link' : 'All source documents trace to their journals');
  }
  return R;
}
function periodSnapshot(db, p) {
  const js = db.prepare('SELECT id FROM journals WHERE date BETWEEN ? AND ? ORDER BY seq').all(p.start, p.end);
  let h = ''; js.forEach(j => { h = U.sha(h + journalFingerprint(db, j.id)); });
  return { hash: U.sha('P' + p.id + ':' + h), n: js.length };
}
function assertAll(co) { const r = checks(co, { fast: true }); const f = r.filter(x => !x.pass); if (f.length) throw new U.AppError('Integrity check failed — nothing was posted. ' + f.map(x => x.name + ': ' + x.detail).join(' | '), 409); }
module.exports = { checks, periodSnapshot, assertAll };
