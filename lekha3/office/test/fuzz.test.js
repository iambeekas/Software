'use strict';
/* Property test: thousands of random transactions, reversals and voids. Invariants must hold after every one. */
const test = require('node:test'); const assert = require('node:assert');
const H = require('./helpers'); const { S, M, U } = H; const R = require('../src/engine/reports');

function rng(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }
const STEPS = +(process.env.FUZZ_STEPS || 1500);

test('random operations keep every accounting invariant (' + STEPS + ' steps)', () => {
  const { co, owner } = H.newCompany('fuzz'); const r = rng(20830811); const pick = a => a[Math.floor(r() * a.length)]; const amt = (lo, hi) => Math.round((lo + r() * (hi - lo)) * 100) / 100;
  const A = c => H.acc(co, c); const banks = [A('1000'), A('1010')];
  const custs = [1, 2, 3, 4].map(i => M.upsert(co, owner, 'parties', { name: 'Customer ' + i, kind: 'customer', vat_reg: i % 2, pan: '30000000' + i }));
  const sups = [1, 2, 3].map(i => M.upsert(co, owner, 'parties', { name: 'Supplier ' + i, kind: 'supplier', vat_reg: i !== 3, pan: '50000000' + i, tds_code: i === 2 ? 'SVC-VAT' : '' }));
  const whs = [1, M.upsert(co, owner, 'warehouses', { name: 'Godown B' }).id];
  const items = [1, 2, 3, 4].map(i => M.upsert(co, owner, 'items', { name: 'Item ' + i, type: 'stock', unit: 'pcs', alt_unit: i === 1 ? 'box' : '', conv: i === 1 ? 12 : 0, sales_acc: A('4000'), purchase_price: 50 * i }));
  const fa = M.upsert(co, owner, 'fixed_assets', { name: 'Machine', cost_acc: A('1520'), in_use: U.addDays(U.today(), -200), method: 'WDV', rate: 20 });
  H.post(co, owner, { type: 'OPEN', date: U.addDays(U.today(), -200), data: { lines: [{ acc: banks[1], dr: 2000000 }, { acc: banks[0], dr: 100000 }, { acc: A('3000'), cr: 2100000 }] } });
  H.post(co, owner, { type: 'MOUT', date: U.addDays(U.today(), -199), data: { bank: banks[1], lines: [{ acc: A('1520'), asset: fa.id, rate: 500000, tax: 'NOVAT' }] } });
  const posted = []; let ok = 0, refused = 0, reversed = 0;
  for (let step = 0; step < STEPS; step++) {
    const date = U.addDays(U.today(), -Math.floor(190 - step * 190 / STEPS)); const k = r();
    let doc;
    try {
      if (k < 0.22) doc = { type: 'BILL', date, party_id: pick(sups).id, ref: 'B' + step, data: { lines: [{ item: pick(items).id, qty: 1 + Math.floor(r() * 40), rate: amt(20, 300), wh: pick(whs), tax: 'VAT13' }].concat(r() < 0.3 ? [{ kind: 'charge', desc: 'Freight', rate: amt(50, 500), landed: true, tax: 'NOVAT' }] : []).concat(r() < 0.3 ? [{ acc: A('6300'), qty: 1, rate: amt(100, 2000), tax: 'VAT13', tds: 'SVC-VAT' }] : []) } };
      else if (k < 0.45) { const it = pick(items); doc = { type: 'INV', date, party_id: pick(custs).id, data: { inclusive: r() < 0.3, lines: [{ item: it.id, qty: 1 + Math.floor(r() * 15), unit: it.alt_unit && r() < 0.3 ? 'alt' : '', rate: amt(50, 600), disc: r() < 0.2 ? 5 : 0, wh: pick(whs), tax: pick(['VAT13', 'VAT13', 'EXEMPT', 'ZERO']) }], round: r() < 0.2 ? amt(-0.5, 0.5) : 0 } }; }
      else if (k < 0.55) { const p = pick(custs); const its = R.openItems(co, p.id, 'AR'); if (!its.length) continue; const o = pick(its); const pay = Math.min(o.outstanding, Math.round(o.outstanding * (0.3 + r() * 0.7))) / 100; doc = { type: 'RCPT', date: date < o.date ? o.date : date, party_id: p.id, data: { bank: pick(banks), amount: pay, alloc: [{ item: o.id, amt: pay }] } }; }
      else if (k < 0.62) { const p = pick(sups); const its = R.openItems(co, p.id, 'AP'); const o = its.length ? pick(its) : null; const pay = o ? o.outstanding / 100 : amt(100, 1000); doc = { type: 'PAY', date: o && date < o.date ? o.date : date, party_id: p.id, data: { bank: pick(banks), amount: pay, alloc: o ? [{ item: o.id, amt: pay }] : [] } }; }
      else if (k < 0.67) { const inv = pick(posted.filter(x => x.type === 'INV') || []); if (!inv) continue; const L = inv.data.lines[0]; doc = { type: 'CN', date: date < inv.date ? inv.date : date, party_id: inv.party_id, data: { against: inv.id, lines: [{ item: L.item, qty: 1, unit: L.unit, rate: L.rate, wh: L.wh, tax: L.tax, ref: 0 }] } }; }
      else if (k < 0.71) { const b = pick(posted.filter(x => x.type === 'BILL') || []); if (!b) continue; const L = b.data.lines[0]; doc = { type: 'DN', date: date < b.date ? b.date : date, party_id: b.party_id, data: { against: b.id, lines: [{ item: L.item, qty: 1, rate: L.rate, wh: L.wh, tax: L.tax, ref: 0 }] } }; }
      else if (k < 0.76) doc = { type: 'STR', date, data: { from: whs[0], to: whs[1], lines: [{ item: pick(items).id, qty: 1 + Math.floor(r() * 5) }] } };
      else if (k < 0.80) doc = { type: 'ADJ', date, narration: 'Count', data: { reason: pick(['count', 'damage']), lines: [{ item: pick(items).id, qty: r() < 0.5 ? -1 : 2, rate: amt(20, 100), wh: pick(whs) }] } };
      else if (k < 0.82) doc = { type: 'NRV', date, data: { lines: [{ item: pick(items).id, nrv: amt(10, 80) }] } };
      else if (k < 0.85) doc = { type: 'MOUT', date, data: { bank: pick(banks), lines: [{ acc: A('6150'), rate: amt(100, 3000), tax: 'NOVAT' }] } };
      else if (k < 0.87) doc = { type: 'TRF', date, data: { from: banks[1], to: banks[0], amount: amt(100, 5000) } };
      else if (k < 0.89) doc = { type: 'JNL', date, narration: 'Accrual', data: { lines: [{ acc: A('6450'), dr: amt(100, 900) }, { acc: A('2150'), cr: 0 }].map((l, i, a) => i ? Object.assign(l, { cr: a[0].dr }) : l) } };
      else if (k < 0.90) doc = { type: 'DEP', date, data: { to: date } };
      else if (k < 0.97) { // reverse or void something
        const cand = posted.filter(x => x.status === 'posted'); if (!cand.length) continue; const x = pick(cand); const isVoid = r() < 0.4;
        try { S.reverse(co, owner, x.id, { reason: 'fuzz', void: isVoid, date: date < x.date ? x.date : date }); x.status = 'reversed'; reversed++; } catch (e) { if (e.status && e.status < 500 && !/Integrity/.test(e.message)) refused++; else throw e; }
        const chk = H.allPass(co, true); assert.ok(chk.ok, 'after reversal step ' + step + ': ' + JSON.stringify(chk.bad)); continue;
      } else continue;
      const dr = S.save(co, owner, doc);
      try { const p = S.submit(co, owner, dr.id); p.data = typeof p.data === 'string' ? JSON.parse(p.data) : p.data; posted.push(p); ok++; }
      catch (e) { if (!e.status || e.status >= 500 || /Integrity/.test(e.message)) throw e; refused++; S.deleteDraft(co, owner, dr.id); }
    } catch (e) { if (e.status && e.status < 500 && !/Integrity/.test(e.message)) { refused++; continue; } throw e; }
    if (step % 100 === 0) { const chk = H.allPass(co); assert.ok(chk.ok, 'step ' + step + ': ' + JSON.stringify(chk.bad)); }
  }
  const fin = H.allPass(co); assert.ok(fin.ok, JSON.stringify(fin.bad));
  const tb = R.trialBalance(co, U.today()); assert.equal(tb.reduce((s, x) => s + x.dr, 0), tb.reduce((s, x) => s + x.cr, 0));
  console.log('  posted', ok, 'refused by validation', refused, 'reversed/voided', reversed, 'journals', co.db.prepare('SELECT COUNT(*) n FROM journals').get().n);
  assert.ok(ok > STEPS * 0.4, 'too few postings succeeded: ' + ok);
});
