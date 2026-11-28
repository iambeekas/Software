'use strict';
const test = require('node:test'); const assert = require('node:assert');
const H = require('./helpers'); const { S, M, U } = H;
const R = require('../src/engine/reports');

function setup() {
  const { co, owner } = H.newCompany(); const db = co.db; const A = c => H.acc(co, c);
  const cust = M.upsert(co, owner, 'parties', { name: 'Butwal Hardware', kind: 'customer', pan: '301234567', vat_reg: 1, terms: 30 });
  const sup = M.upsert(co, owner, 'parties', { name: 'Kathmandu Steel', kind: 'supplier', pan: '500111222', vat_reg: 1 });
  const ca = M.upsert(co, owner, 'parties', { name: 'Shrestha CA', kind: 'supplier', pan: '601122334', vat_reg: 1, tds_code: 'SVC-VAT' });
  const trans = M.upsert(co, owner, 'parties', { name: 'Annapurna Transport', kind: 'supplier', pan: '603344556', vat_reg: 0, tds_code: 'TRANS' });
  const wh2 = M.upsert(co, owner, 'warehouses', { name: 'Godown 2' });
  const rod = M.upsert(co, owner, 'items', { name: 'TMT Rod', type: 'stock', unit: 'kg', alt_unit: 'bundle', conv: 10, sales_price: 125, purchase_price: 98, sales_acc: A('4000') });
  const cem = M.upsert(co, owner, 'items', { name: 'Cement', type: 'stock', unit: 'bag', sales_price: 960, purchase_price: 760, sales_acc: A('4000') });
  const svc = M.upsert(co, owner, 'items', { name: 'Supervision', type: 'service', sales_acc: A('4100') });
  const bank = A('1010'), cash = A('1000');
  return { co, owner, db, A, cust, sup, ca, trans, wh2, rod, cem, svc, bank, cash };
}
const T = U.today(); const d = n => U.addDays(T, -n);

test('purchase with landed cost, sale at average cost, returns at original cost', () => {
  const c = setup(); const { co, owner } = c;
  const bill = H.post(co, owner, { type: 'BILL', date: d(20), party_id: c.sup.id, ref: 'KS-1', data: { lines: [{ item: c.rod.id, qty: 1000, rate: 100 }, { item: c.cem.id, qty: 100, rate: 800 }, { kind: 'charge', desc: 'Freight', rate: 9000, landed: true, tax: 'NOVAT' }] } });
  assert.equal(bill.status, 'posted');
  // landed cost 9,000 spread by value: rods 100,000 / cement 80,000 → rods +5,000, cement +4,000
  const ss = R.stockSummary(co, T); const rod = ss.rows.find(r => r.id === c.rod.id), cem = ss.rows.find(r => r.id === c.cem.id);
  assert.equal(rod.value, U.toP(105000)); assert.equal(cem.value, U.toP(84000));
  const inv = H.post(co, owner, { type: 'INV', date: d(15), party_id: c.cust.id, data: { lines: [{ item: c.rod.id, qty: 30, unit: 'alt', rate: 1300 }] } });
  // 300 kg sold at avg 105 → COGS 31,500
  const cogs = co.db.prepare('SELECT SUM(dr-cr) s FROM journal_lines WHERE jid=? AND account_id=?').get(inv.journal_id, c.A('5000')).s; assert.equal(cogs, U.toP(31500));
  // a later purchase changes the average; a sales return must still come back at 105
  H.post(co, owner, { type: 'BILL', date: d(14), party_id: c.sup.id, ref: 'KS-2', data: { lines: [{ item: c.rod.id, qty: 1000, rate: 120 }] } });
  const cn = H.post(co, owner, { type: 'CN', date: d(13), party_id: c.cust.id, data: { against: inv.id, lines: [{ item: c.rod.id, qty: 10, unit: 'alt', rate: 1300, ref: 0 }] } });
  const back = co.db.prepare("SELECT value FROM stock_ledger WHERE doc_id=? AND kind='sale-return'").get(cn.id).value; assert.equal(back, U.toP(10500));
  // purchase return of cement at original cost incl. landed (840/bag); supplier gives credit at 800 → 40/bag price variance
  const dn = H.post(co, owner, { type: 'DN', date: d(12), party_id: c.sup.id, data: { against: bill.id, lines: [{ item: c.cem.id, qty: 10, rate: 800, ref: 1 }] } });
  const out = co.db.prepare("SELECT value FROM stock_ledger WHERE doc_id=? AND kind='purchase-return'").get(dn.id).value; assert.equal(out, -U.toP(8400));
  const ppv = co.db.prepare('SELECT SUM(dr-cr) s FROM journal_lines WHERE jid=? AND account_id=?').get(dn.journal_id, c.A('5150')).s; assert.equal(ppv, U.toP(400));
  const r = H.allPass(co); assert.ok(r.ok, JSON.stringify(r.bad));
});

test('negative stock is refused and nothing is posted', () => {
  const c = setup(); const { co, owner } = c;
  H.post(co, owner, { type: 'BILL', date: d(10), party_id: c.sup.id, ref: 'A1', data: { lines: [{ item: c.cem.id, qty: 5, rate: 700, wh: 1 }] } });
  const before = co.db.prepare('SELECT COUNT(*) n FROM journals').get().n;
  const dr = S.save(co, owner, { type: 'INV', date: d(9), party_id: c.cust.id, data: { lines: [{ item: c.cem.id, qty: 6, rate: 900, wh: 1 }] } });
  assert.throws(() => S.submit(co, owner, dr.id), /Not enough stock/);
  // stock is in warehouse 1, not in Godown 2
  const dr2 = S.save(co, owner, { type: 'INV', date: d(9), party_id: c.cust.id, data: { lines: [{ item: c.cem.id, qty: 1, rate: 900, wh: c.wh2.id }] } });
  assert.throws(() => S.submit(co, owner, dr2.id), /Not enough stock/);
  assert.equal(co.db.prepare('SELECT COUNT(*) n FROM journals').get().n, before);
});

test('receipt with TDS and allocation; reversal restores the invoice balance', () => {
  const c = setup(); const { co, owner } = c;
  const inv = H.post(co, owner, { type: 'INV', date: d(10), party_id: c.cust.id, data: { lines: [{ item: c.svc.id, qty: 1, rate: 100000 }] } }); // 113,000
  const oi = R.openItems(co, c.cust.id, 'AR'); assert.equal(oi[0].outstanding, U.toP(113000));
  const rc = H.post(co, owner, { type: 'RCPT', date: d(5), party_id: c.cust.id, data: { bank: c.bank, amount: 111500, tds: 1500, alloc: [{ item: oi[0].id, amt: 113000 }] } });
  assert.equal(R.openItems(co, c.cust.id, 'AR').length, 0);
  // invoice cannot be reversed while settled
  assert.throws(() => S.reverse(co, owner, inv.id, { reason: 'test', date: T }), /already settled/);
  S.reverse(co, owner, rc.id, { reason: 'Cheque bounced', date: T });
  assert.equal(R.openItems(co, c.cust.id, 'AR')[0].outstanding, U.toP(113000));
  const tdsrec = co.db.prepare('SELECT SUM(dr-cr) s FROM journal_lines WHERE account_id=?').get(c.A('1320')).s; assert.equal(tdsrec, 0);
  // now the invoice can be voided (same open period) and its number stays used
  const v = S.reverse(co, owner, inv.id, { reason: 'Wrong customer', void: true });
  assert.equal(v.doc.status, 'voided'); assert.equal(R.openItems(co, c.cust.id, 'AR').length, 0);
  const r = H.allPass(co); assert.ok(r.ok, JSON.stringify(r.bad));
});

test('purchase with TDS and VAT from non-registered supplier; VAT and TDS registers', () => {
  const c = setup(); const { co, owner } = c;
  const b1 = H.post(co, owner, { type: 'BILL', date: d(8), party_id: c.ca.id, ref: 'SA-1', data: { lines: [{ acc: c.A('6450'), qty: 1, rate: 50000, tax: 'VAT13', tds: 'SVC-VAT' }] } });
  const b2 = H.post(co, owner, { type: 'BILL', date: d(8), party_id: c.trans.id, ref: 'T-9', data: { lines: [{ acc: c.A('5100'), qty: 1, rate: 12000, tax: 'VAT13', tds: 'TRANS' }] } });
  const ap = R.openItems(co, c.ca.id, 'AP')[0]; assert.equal(ap.outstanding, U.toP(56500 - 750));
  const ap2 = R.openItems(co, c.trans.id, 'AP')[0]; assert.equal(ap2.outstanding, U.toP(12000 - 300)); // no VAT: supplier not registered
  const t = R.tdsRegister(co, d(30), T); assert.equal(t.deducted, U.toP(1050));
  const v = R.vatRegister(co, d(30), T); assert.equal(v.inp, U.toP(6500));
  // duplicate supplier bill number is refused
  const dup = S.save(co, owner, { type: 'BILL', date: d(7), party_id: c.ca.id, ref: 'SA-1', data: { lines: [{ acc: c.A('6450'), qty: 1, rate: 100 }] } });
  assert.throws(() => S.submit(co, owner, dup.id), /already entered/);
});

test('fixed assets: capitalise, depreciate, dispose — register reconciles', () => {
  const c = setup(); const { co, owner } = c;
  const fa = M.upsert(co, owner, 'fixed_assets', { name: 'Delivery truck', tag: 'FA-1', cost_acc: c.A('1540'), in_use: d(300), method: 'SLM', life: 8 });
  // direct journal to PPE without asset is refused
  const bad = S.save(co, owner, { type: 'JNL', date: d(300), narration: 'x', data: { lines: [{ acc: c.A('1540'), dr: 1000 }, { acc: c.bank, cr: 1000 }] } });
  assert.throws(() => S.submit(co, owner, bad.id), /choose the fixed asset/);
  H.post(co, owner, { type: 'MOUT', date: d(300), data: { bank: c.bank, lines: [{ acc: c.A('1540'), asset: fa.id, rate: 1800000, tax: 'NOVAT' }] } });
  H.post(co, owner, { type: 'DEP', date: d(30), data: { to: d(30) } });
  const reg = R.assetRegister(co, T)[0]; assert.ok(reg.accdep > 0);
  const disp = H.post(co, owner, { type: 'DISP', date: d(1), data: { asset: fa.id, proceeds: 1500000, bank: c.bank } });
  assert.equal(co.db.prepare('SELECT status FROM fixed_assets WHERE id=?').get(fa.id).status, 'disposed');
  assert.equal(R.assetRegister(co, T)[0].cost, 0);
  const r = H.allPass(co); assert.ok(r.ok, JSON.stringify(r.bad));
  S.reverse(co, owner, disp.id, { reason: 'Sale cancelled', date: T });
  assert.equal(co.db.prepare('SELECT status FROM fixed_assets WHERE id=?').get(fa.id).status, 'active');
  assert.ok(H.allPass(co).ok);
});

test('NRV write-down, damage, transfers keep inventory reconciled', () => {
  const c = setup(); const { co, owner } = c;
  H.post(co, owner, { type: 'BILL', date: d(20), party_id: c.sup.id, ref: 'N1', data: { lines: [{ item: c.cem.id, qty: 100, rate: 800 }] } });
  H.post(co, owner, { type: 'STR', date: d(19), data: { from: 1, to: c.wh2.id, lines: [{ item: c.cem.id, qty: 40 }] } });
  H.post(co, owner, { type: 'ADJ', date: d(18), narration: 'Rain damage', data: { reason: 'damage', lines: [{ item: c.cem.id, qty: -5, wh: c.wh2.id }] } });
  H.post(co, owner, { type: 'NRV', date: d(17), data: { lines: [{ item: c.cem.id, nrv: 700 }] } });
  const ss = R.stockSummary(co, T).rows.find(r => r.id === c.cem.id); assert.equal(ss.qty, 95); assert.equal(ss.value, U.toP(95 * 700));
  const r = H.allPass(co); assert.ok(r.ok, JSON.stringify(r.bad));
});

test('posted records are immutable at database level', () => {
  const c = setup(); const { co, owner } = c;
  const inv = H.post(co, owner, { type: 'INV', date: d(3), party_id: c.cust.id, data: { lines: [{ item: c.svc.id, qty: 1, rate: 1000 }] } });
  assert.throws(() => co.db.prepare('UPDATE journal_lines SET dr = dr + 100 WHERE jid=?').run(inv.journal_id), /cannot be changed/);
  assert.throws(() => co.db.prepare('DELETE FROM journals WHERE id=?').run(inv.journal_id), /cannot be deleted/);
  assert.throws(() => co.db.prepare('UPDATE documents SET data=? WHERE id=?').run('{}', inv.id), /cannot be edited/);
  assert.throws(() => co.db.prepare('UPDATE audit_log SET action=?').run('x'), /cannot be changed/);
  assert.throws(() => co.db.prepare('INSERT INTO journal_lines(jid,line,account_id,dr) VALUES(?,?,?,?)').run(inv.journal_id, 99, c.bank, 5), /sealed/);
  assert.throws(() => S.save(co, owner, { id: inv.id, type: 'INV', date: d(3), party_id: c.cust.id, data: { lines: [] } }), /Only drafts/);
});

test('maker-checker, approval limits and permissions', () => {
  const c = setup(); const { co, owner } = c;
  const s = co.settings(); s.approval.BILL = { mode: 'above', amount: 10000 }; co.saveSettings(s);
  const clerk = H.mkUser('Clerk', 'ap_clerk'); const fm = H.mkUser('Manager', 'finance_manager', { approval_limit: U.toP(50000) }); const boss = H.mkUser('Director', 'finance_manager');
  const small = S.save(co, clerk, { type: 'BILL', date: d(2), party_id: c.sup.id, ref: 'S1', data: { lines: [{ acc: c.A('6250'), qty: 1, rate: 5000, tax: 'NOVAT' }] } });
  assert.equal(S.submit(co, clerk, small.id).status, 'posted'); // under the limit: posts directly
  const big = S.save(co, clerk, { type: 'BILL', date: d(2), party_id: c.sup.id, ref: 'B1', data: { lines: [{ acc: c.A('6250'), qty: 1, rate: 80000, tax: 'NOVAT' }] } });
  assert.equal(S.submit(co, clerk, big.id).status, 'submitted');
  assert.throws(() => S.approve(co, clerk, big.id), /permission/);
  assert.throws(() => S.approve(co, fm, big.id), /above your approval limit/);
  const ok = S.approve(co, boss, big.id, 'Checked against PO'); assert.equal(ok.status, 'posted'); assert.equal(ok.approved_by, 'Director');
  // segregation of duties: manager cannot approve own submission
  const own = S.save(co, boss, { type: 'JNL', date: d(2), narration: 'accrual', data: { lines: [{ acc: c.A('6450'), dr: 100 }, { acc: c.A('2150'), cr: 100 }] } });
  const s2 = co.settings(); s2.approval.JNL = { mode: 'always' }; co.saveSettings(s2);
  assert.equal(S.submit(co, boss, own.id).status, 'submitted');
  assert.throws(() => S.approve(co, boss, own.id), /Segregation of duties/);
  assert.throws(() => S.save(co, H.mkUser('Aud', 'auditor'), { type: 'INV', date: T, party_id: c.cust.id, data: { lines: [] } }), /permission/);
});

test('period close, fingerprint, locked period, year-end closing', () => {
  const c = setup(); const { co, owner } = c;
  const fy = U.fyOf(T); const prevFy = U.fyOf(U.addDays(fy.start, -1));
  co.ensureFY(prevFy.start);
  H.post(co, owner, { type: 'OPEN', date: U.addDays(prevFy.start, 5), data: { lines: [{ acc: c.bank, dr: 500000 }, { acc: c.A('3000'), cr: 500000 }] } });
  H.post(co, owner, { type: 'INV', date: U.addDays(prevFy.start, 40), party_id: c.cust.id, data: { lines: [{ item: c.svc.id, qty: 1, rate: 20000 }] } });
  const p1 = co.db.prepare('SELECT * FROM periods WHERE ? BETWEEN start AND end').get(U.addDays(prevFy.start, 40));
  const p0 = co.db.prepare('SELECT * FROM periods WHERE ? BETWEEN start AND end').get(U.addDays(prevFy.start, 5));
  assert.throws(() => S.closePeriod(co, owner, p1.id, 'close'), /Close earlier periods first/);
  S.closePeriod(co, owner, p0.id, 'close'); S.closePeriod(co, owner, p1.id, 'lock');
  const late = S.save(co, owner, { type: 'INV', date: U.addDays(prevFy.start, 41), party_id: c.cust.id, data: { lines: [{ item: c.svc.id, qty: 1, rate: 1 }] } });
  assert.throws(() => S.submit(co, owner, late.id), /locked/);
  assert.throws(() => S.closePeriod(co, owner, p1.id, 'reopen', 'x'), /locked period can never/);
  S.deleteDraft(co, owner, late.id);
  const ye = S.yearEnd(co, owner, co.db.prepare('SELECT id FROM fiscal_years WHERE name=?').get(prevFy.name).id, 'Year end');
  assert.equal(ye.profit, U.toP(20000));
  const sp = R.sofp(co, T); assert.equal(sp.nca + sp.ca, sp.eq + sp.ncl + sp.cl);
  assert.equal(R.plFigures(co, prevFy.start, prevFy.end).rev, U.toP(20000)); // closing entry excluded from P&L
  const r = H.allPass(co); assert.ok(r.ok, JSON.stringify(r.bad));
});
