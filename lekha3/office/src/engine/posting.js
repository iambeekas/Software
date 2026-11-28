'use strict';
/*
 * Posting engine. Turns an approved source document into a permanent journal:
 *  - journal header + balanced lines (paisa)
 *  - stock ledger movements at moving weighted-average cost (IAS 2), costed at posting time
 *  - open items for receivables / payables and their allocations
 *  - asset ledger movements for the fixed-asset register (IAS 16)
 * Everything is written in one transaction, then the integrity checks run inside the same
 * transaction; if any check fails the whole posting is rolled back.
 */
const U = require('../util');
const D = require('../defaults');
const { Ctx, lineCalc, computeDoc, qtyBase } = require('./calc');
const E = (m, extra) => new U.AppError(m, 400, extra);

/* ---------- stock state with in-document running deltas ---------- */
class Stock {
  constructor(db) { this.db = db; this.item = {}; this.wh = {}; }
  bal(item) { if (!this.item[item]) { const r = this.db.prepare('SELECT COALESCE(SUM(qty),0) q, COALESCE(SUM(value),0) v FROM stock_ledger WHERE item_id=?').get(item); this.item[item] = { q: r.q, v: r.v }; } return this.item[item]; }
  whq(item, wh) { const k = item + ':' + wh; if (!(k in this.wh)) this.wh[k] = this.db.prepare('SELECT COALESCE(SUM(qty),0) q FROM stock_ledger WHERE item_id=? AND wh_id=?').get(item, wh).q; return this.wh[k]; }
  avg(item, fallback) { const b = this.bal(item); return b.q > 1e-9 ? b.v / b.q : (fallback || 0); }
  move(item, wh, q, v) { const b = this.bal(item); b.q = U.qty(b.q + q); b.v += v; const k = item + ':' + wh; this.wh[k] = U.qty(this.whq(item, wh) + q); }
  /* value of taking q out at average; clears residual value when the item empties */
  outValue(item, q) { const b = this.bal(item); if (Math.abs(b.q - q) < 1e-9) return b.v; return Math.round(q * (b.q > 1e-9 ? b.v / b.q : 0)); }
}

function mainWh(db) { return db.prepare('SELECT id FROM warehouses ORDER BY id LIMIT 1').get().id; }

/* ---------- build postings for a document (no writes) ---------- */
function build(co, doc, opts) {
  opts = opts || {};
  const ctx = new Ctx(co); const db = co.db; const S = r => co.sys(r); const d = doc.data; const t = doc.type;
  const C = computeDoc(ctx, doc);
  const J = []; const SL = []; const ALLOC = []; const ERR = []; const st = new Stock(db); const WH0 = mainWh(db);
  const add = (acc, amt, o) => { if (!amt) return; o = o || {}; const l = Object.assign({ acc: +acc, dr: amt > 0 ? amt : 0, cr: amt < 0 ? -amt : 0 }, o); J.push(l); };
  const party = doc.party_id ? +doc.party_id : null;
  const stockOut = (it, wh, q, i, kind, memo) => {
    const have = st.whq(it.id, wh);
    if (q > have + 1e-9 && !ctx.s.allowNegativeStock) ERR.push('Not enough stock of ' + it.name + ' in ' + whName(db, wh) + ': available ' + have + ', needed ' + q + '.');
    const v = st.outValue(it.id, q); st.move(it.id, wh, -q, -v); SL.push({ item: it.id, wh, qty: -q, value: -v, unit: q ? v / q : 0, src: i, kind }); return v;
  };
  const stockIn = (it, wh, q, v, i, kind, ref) => { st.move(it.id, wh, q, v); SL.push({ item: it.id, wh, qty: q, value: v, unit: q ? v / q : 0, src: i, kind, ref }); };
  const origMove = (refDoc, refLine) => { if (!refDoc && refDoc !== 0) return null; return db.prepare('SELECT * FROM stock_ledger WHERE doc_id=? AND src_line=? AND kind IN (\'purchase\',\'sale\') ORDER BY id LIMIT 1').get(+refDoc, +refLine) || null; };
  const vatByCode = (sign, acc, rcmAcc) => { const g = {}; C.lines.forEach(c => { if (c.vat) g[c.code] = (g[c.code] || 0) + c.vat; }); Object.entries(g).forEach(([code, v]) => add(acc, sign * v, { tax: code, memo: 'VAT ' + code })); };

  switch (t) {
    case 'INV': case 'CN': {
      const sg = t === 'INV' ? 1 : -1; // INV: credit revenue
      d.lines.forEach((l, i) => {
        const c = C.lines[i]; const it = ctx.item(l.item); const acc = l.acc || (it && it.sales_acc) || S('SALES');
        add(acc, -sg * c.net, { item: it ? it.id : null, tax: c.code, memo: l.desc || (it && it.name) || '' });
        if (it && it.type === 'stock') {
          const wh = +(l.wh || WH0); const q = qtyBase(l, it); if (q <= 0) return;
          if (t === 'INV') { const v = stockOut(it, wh, q, i, 'sale'); add(S('COGS'), v, { item: it.id, wh, memo: 'Cost of goods sold' }); add(S('INV'), -v, { item: it.id, wh, memo: 'Cost of goods sold' }); }
          else { const m = origMove(d.against, l.ref); const unit = m ? Math.abs(m.unit_cost) : st.avg(it.id, it.purchase_price); const v = Math.round(q * unit); stockIn(it, wh, q, v, i, 'sale-return', m ? m.id : null); add(S('INV'), v, { item: it.id, wh, memo: 'Returned to stock at original cost' }); add(S('COGS'), -v, { item: it.id, wh, memo: 'Returned to stock at original cost' }); }
        }
      });
      vatByCode(-sg, S('VATOUT'));
      if (C.round) add(S('ROUND'), -sg * C.round, { memo: 'Rounding' });
      add(S('AR'), sg * C.total, { party, memo: doc.number || '' , due: d.due || doc.date });
      if (t === 'CN' && d.against) ALLOC.push({ against: +d.against, amount: C.total, ctrl: 'AR' });
      break;
    }
    case 'BILL': case 'DN': {
      const sg = t === 'BILL' ? 1 : -1;
      // landed cost: charge lines marked "add to stock cost" are spread over stock lines of this bill by value
      const stockIdx = d.lines.map((l, i) => i).filter(i => { const it = ctx.item(d.lines[i].item); return it && it.type === 'stock' && !d.lines[i].kind; });
      const landed = d.lines.map((l, i) => i).filter(i => d.lines[i].kind === 'charge' && d.lines[i].landed && !d.lines[i].landedFor);
      const landedTot = landed.reduce((s, i) => s + C.lines[i].net, 0);
      if (landedTot && !stockIdx.length && t === 'BILL') ERR.push('Landed cost needs at least one stock item on this bill, or choose the earlier purchase bill it relates to.');
      const baseTot = stockIdx.reduce((s, i) => s + C.lines[i].net, 0); let left = landedTot;
      const share = {}; stockIdx.forEach((i, k) => { const v = k === stockIdx.length - 1 ? left : Math.round(landedTot * (baseTot ? C.lines[i].net / baseTot : 1 / stockIdx.length)); share[i] = v; left -= v; });
      d.lines.forEach((l, i) => {
        const c = C.lines[i]; const it = ctx.item(l.item); const memo = l.desc || (it && it.name) || '';
        if (l.kind === 'charge' && l.landed && t === 'BILL') {
          if (l.landedFor) landedToEarlier(+l.landedFor, c.net, i, memo); // allocate to an earlier purchase
          // otherwise already spread via share{}
        } else if (it && it.type === 'stock') {
          const wh = +(l.wh || WH0); const q = qtyBase(l, it);
          if (t === 'BILL') { const v = c.net + (share[i] || 0); stockIn(it, wh, q, v, i, 'purchase'); add(S('INV'), v, { item: it.id, wh, tax: c.code, memo }); }
          else {
            const m = origMove(d.against, l.ref); const have = st.whq(it.id, wh);
            if (q > have + 1e-9) ERR.push('Not enough stock of ' + it.name + ' to return: available ' + have + ', returning ' + q + '.');
            const b = st.bal(it.id); let got = m ? Math.round(q * m.unit_cost) : st.outValue(it.id, q);
            if (Math.abs(b.q - q) < 1e-9 || got > b.v) got = b.v; // never leave negative value; clear residual when emptied
            st.move(it.id, wh, -q, -got); SL.push({ item: it.id, wh, qty: -q, value: -got, unit: q ? got / q : 0, src: i, kind: 'purchase-return', ref: m ? m.id : null });
            add(S('INV'), -got, { item: it.id, wh, tax: c.code, memo: m ? 'Returned at original purchase cost' : 'Returned at average cost' });
            if (c.net !== got) add(S('PPV'), got - c.net, { item: it.id, memo: 'Difference between return price and carrying cost' });
          }
        } else {
          let acc = l.acc || (it && it.purchase_acc) || S('PURCH'); let asset = null;
          if (l.asset) { const a = db.prepare('SELECT * FROM fixed_assets WHERE id=?').get(+l.asset); if (!a) ERR.push('Line ' + (i + 1) + ': asset not found.'); else { acc = a.cost_acc; asset = a.id; } }
          add(acc, sg * c.net, { item: it ? it.id : null, asset, tax: c.code, memo });
        }
        if (c.tds) add(S('TDSPAY'), -sg * c.tds, { party, tds: l.tds, tdsBase: sg * c.net, memo: 'TDS ' + l.tds });
      });
      vatByCode(sg, S('VATIN'));
      if (C.rcm) { add(S('VATIN'), sg * C.rcm, { memo: 'Reverse charge VAT (input)', tax: 'RCM' }); add(S('VATOUT'), -sg * C.rcm, { memo: 'Reverse charge VAT (output)', tax: 'RCM' }); }
      if (C.round) add(S('ROUND'), sg * C.round, { memo: 'Rounding' });
      add(S('AP'), -sg * C.due, { party, memo: doc.number || '', due: d.due || doc.date });
      if (t === 'DN' && d.against) ALLOC.push({ against: +d.against, amount: C.due, ctrl: 'AP' });
      break;
    }
    case 'RCPT': { const a = U.toP(d.amount), tds = U.toP(d.tds), disc = U.toP(d.disc); add(d.bank, a, { memo: 'Receipt' }); if (tds) add(S('TDSREC'), tds, { party, memo: 'TDS deducted by customer', tdsr: 1 }); if (disc) add(S('DISCALL'), disc, { party, memo: 'Discount allowed' }); add(S('AR'), -(a + tds + disc), { party, memo: doc.number || '' }); (d.alloc || []).forEach(x => ALLOC.push({ item: +x.item, amount: U.toP(x.amt), ctrl: 'AR' })); break; }
    case 'PAY': { const a = U.toP(d.amount), disc = U.toP(d.disc); add(S('AP'), a + disc, { party, memo: doc.number || '' }); if (disc) add(S('DISCREC'), -disc, { party, memo: 'Discount received' }); add(d.bank, -a, { memo: 'Payment' }); (d.alloc || []).forEach(x => ALLOC.push({ item: +x.item, amount: U.toP(x.amt), ctrl: 'AP' })); break; }
    case 'MIN': { d.lines.forEach((l, i) => add(l.acc, -C.lines[i].net, { party, tax: C.lines[i].code, memo: l.desc || '' })); vatByCode(-1, S('VATOUT')); const ti = C.tdsIn || 0; if (ti) add(S('TDSREC'), ti, { party, memo: 'TDS deducted by payer', tdsr: 1 }); add(d.bank, C.total - ti, { memo: doc.number || '' }); break; }
    case 'MOUT': { d.lines.forEach((l, i) => { const c = C.lines[i]; let acc = l.acc, asset = null; if (l.asset) { const a = db.prepare('SELECT * FROM fixed_assets WHERE id=?').get(+l.asset); if (a) { acc = a.cost_acc; asset = a.id; } } add(acc, c.net, { party, asset, tax: c.code, memo: l.desc || '' }); if (c.tds) add(S('TDSPAY'), -c.tds, { party, tds: l.tds, tdsBase: c.net, memo: 'TDS ' + l.tds }); }); vatByCode(1, S('VATIN')); if (C.rcm) { add(S('VATIN'), C.rcm, { tax: 'RCM', memo: 'Reverse charge VAT (input)' }); add(S('VATOUT'), -C.rcm, { tax: 'RCM', memo: 'Reverse charge VAT (output)' }); } add(d.bank, -C.due, { memo: doc.number || '' }); break; }
    case 'TRF': { const a = U.toP(d.amount); add(d.to, a, { memo: 'Transfer in' }); add(d.from, -a, { memo: 'Transfer out' }); break; }
    case 'JNL': case 'OPEN': d.lines.forEach(l => { const amt = U.toP(l.dr) - U.toP(l.cr); add(l.acc, amt, { party: l.party ? +l.party : null, asset: l.asset ? +l.asset : null, memo: l.desc || '', due: l.due || doc.date }); }); break;
    case 'ADJ': {
      const reasonAcc = { damage: S('DAMAGE'), opening: S('RE') }[d.reason] || S('SHORT'); const off = d.acc ? +d.acc : reasonAcc;
      d.lines.forEach((l, i) => { const it = ctx.item(l.item); if (!it) return; const wh = +(l.wh || WH0); const q = qtyBase(l, it); if (!q) return;
        if (q > 0) { const unit = l.rate !== '' && l.rate != null && +l.rate ? U.toP(l.rate) : Math.round(st.avg(it.id, it.purchase_price)); const v = Math.round(q * unit); stockIn(it, wh, q, v, i, 'adjust-in'); add(S('INV'), v, { item: it.id, wh, memo: l.desc || D.ADJ_REASONS[d.reason] || '' }); add(off, -v, { item: it.id, memo: D.ADJ_REASONS[d.reason] || 'Stock adjustment' }); }
        else { const v = stockOut(it, wh, -q, i, 'adjust-out'); add(off, v, { item: it.id, memo: D.ADJ_REASONS[d.reason] || 'Stock adjustment' }); add(S('INV'), -v, { item: it.id, wh, memo: l.desc || '' }); } });
      break;
    }
    case 'STR': { const f = +d.from, to = +d.to; d.lines.forEach((l, i) => { const it = ctx.item(l.item); if (!it) return; const q = qtyBase(l, it); if (q <= 0) return; const v = stockOut(it, f, q, i, 'transfer-out'); stockIn(it, to, q, v, i, 'transfer-in'); }); break; }
    case 'NRV': {
      d.lines.forEach((l, i) => { const it = ctx.item(l.item); if (!it) return; const b = st.bal(it.id); if (b.q <= 1e-9) { ERR.push(it.name + ' has no stock to write down.'); return; }
        const avg = b.v / b.q; const nrv = U.toP(l.nrv); const wd = Math.round(b.q * (avg - nrv)); if (wd <= 0) return;
        const wh = db.prepare('SELECT wh_id, SUM(qty) q FROM stock_ledger WHERE item_id=? GROUP BY wh_id ORDER BY q DESC LIMIT 1').get(it.id).wh_id;
        st.move(it.id, wh, 0, -wd); SL.push({ item: it.id, wh, qty: 0, value: -wd, unit: 0, src: i, kind: 'nrv' });
        add(S('SHORT'), wd, { item: it.id, memo: 'Write-down to NRV: ' + it.name + ' (cost ' + (avg / 100).toFixed(2) + ', NRV ' + (nrv / 100).toFixed(2) + ')' }); add(S('INV'), -wd, { item: it.id, wh, memo: 'Write-down to NRV' }); });
      break;
    }
    case 'DEP': { depreciationLines(co, d.to || doc.date, d.assets, null).forEach(x => { add(S('DEPEXP'), x.amt, { asset: x.id, memo: 'Depreciation – ' + x.name }); add(S('ACCDEP'), -x.amt, { asset: x.id, memo: 'Depreciation – ' + x.name }); }); break; }
    case 'DISP': {
      const a = db.prepare('SELECT * FROM fixed_assets WHERE id=?').get(+d.asset); if (!a) { ERR.push('Choose the asset to dispose.'); break; }
      if (a.status !== 'active') ERR.push(a.name + ' is already disposed.');
      depreciationLines(co, doc.date, [a.id], null).forEach(x => { add(S('DEPEXP'), x.amt, { asset: a.id, memo: 'Depreciation to disposal date' }); add(S('ACCDEP'), -x.amt, { asset: a.id, memo: 'Depreciation to disposal date' }); });
      const bal = assetBal(db, a.id); const extra = J.filter(l => l.asset === a.id && l.acc === S('ACCDEP')).reduce((s, l) => s + l.cr - l.dr, 0);
      const accd = bal.accdep + extra; const pr = U.toP(d.proceeds);
      if (pr) add(d.bank, pr, { memo: 'Sale proceeds – ' + a.name });
      add(S('ACCDEP'), accd, { asset: a.id, memo: 'Remove accumulated depreciation' }); add(a.cost_acc, -bal.cost, { asset: a.id, memo: 'Remove cost' });
      const gain = pr + accd - bal.cost; if (gain) add(S('GAIN'), -gain, { memo: gain > 0 ? 'Gain on disposal' : 'Loss on disposal' });
      break;
    }
    case 'VATPAY': { const o = U.toP(d.output), i = U.toP(d.input); add(S('VATOUT'), o, { memo: 'Output VAT settled' }); add(S('VATIN'), -i, { memo: 'Input VAT set off' }); if (o - i) add(d.bank, -(o - i), { memo: 'VAT paid to IRD' }); break; }
    default: throw E('Unknown document type ' + t);
  }
  function landedToEarlier(billId, amount, i, memo) {
    const moves = db.prepare("SELECT * FROM stock_ledger WHERE doc_id=? AND kind='purchase' AND qty>0").all(billId);
    if (!moves.length) { ERR.push('Line ' + (i + 1) + ': the selected purchase bill has no stock received.'); return; }
    const tot = moves.reduce((s, m) => s + m.value, 0); let left = amount;
    moves.forEach((m, k) => {
      const part = k === moves.length - 1 ? left : Math.round(amount * (tot ? m.value / tot : 1 / moves.length)); left -= part;
      const b = st.bal(m.item_id); const inStock = Math.max(0, Math.min(1, b.q / m.qty)); const toInv = Math.round(part * inStock);
      if (toInv) { st.move(m.item_id, m.wh_id, 0, toInv); SL.push({ item: m.item_id, wh: m.wh_id, qty: 0, value: toInv, unit: 0, src: i, kind: 'landed', ref: m.id }); add(S('INV'), toInv, { item: m.item_id, wh: m.wh_id, memo: 'Landed cost: ' + memo }); }
      if (part - toInv) add(S('COGS'), part - toInv, { item: m.item_id, memo: 'Landed cost on goods already sold: ' + memo });
    });
  }
  // balance check
  const dr = J.reduce((s, l) => s + l.dr, 0), cr = J.reduce((s, l) => s + l.cr, 0);
  if (dr !== cr) ERR.push('Entries do not balance: debits ' + (dr / 100).toFixed(2) + ', credits ' + (cr / 100).toFixed(2) + '.');
  return { lines: J, stock: SL, alloc: ALLOC, errors: ERR, totals: C };
}
function whName(db, id) { const r = db.prepare('SELECT name FROM warehouses WHERE id=?').get(id); return r ? r.name : 'warehouse ' + id; }
function assetBal(db, id, upto) { const r = db.prepare('SELECT COALESCE(SUM(cost),0) cost, COALESCE(SUM(accdep),0) accdep FROM asset_ledger WHERE asset_id=?' + (upto ? ' AND date<=?' : '')).get(...(upto ? [id, upto] : [id])); return r; }
/* IAS 16 depreciation from the day the asset is ready for use; amounts in paisa */
function deprTarget(a, cost, date) {
  if (!a.in_use || date < a.in_use) return 0; const yrs = (U.daysBetween(a.in_use, date) + 1) / 365; const res = a.residual || 0; let dep;
  if (a.method === 'WDV') dep = cost - cost * Math.pow(1 - (a.rate || 0) / 100, yrs); else dep = a.life > 0 ? (cost - res) / a.life * yrs : 0;
  return Math.round(Math.max(0, Math.min(dep, cost - res)));
}
function depreciationLines(co, date, only, _) {
  const db = co.db; const out = [];
  const assets = db.prepare("SELECT * FROM fixed_assets WHERE status='active'").all().filter(a => !only || !only.length || only.map(Number).includes(a.id));
  assets.forEach(a => { const b = assetBal(db, a.id); if (b.cost <= 0) return; const amt = deprTarget(a, b.cost, date) - b.accdep; if (amt > 0) out.push({ id: a.id, name: a.name, amt }); });
  return out;
}

/* ---------- write a built posting into the ledger ---------- */
function writeJournal(co, doc, built, user, kind, extra) {
  const db = co.db; extra = extra || {};
  const date = extra.date || doc.date; const p = co.periodFor(date);
  if (p.status !== 'open') throw E('The period ' + p.name + ' is ' + p.status + '. Choose a date in an open period.');
  const last = db.prepare('SELECT MAX(seq) s FROM journals').get().s || 0; const seq = last + 1; const jno = 'GL-' + String(seq).padStart(7, '0');
  const jid = db.prepare('INSERT INTO journals(seq,jno,date,period_id,kind,doc_id,doc_type,doc_no,narration,reverses,posted_by,posted_at,approved_by) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)')
    .run(seq, jno, date, p.id, kind, doc ? doc.id : null, doc ? doc.type : null, doc ? doc.number : null, extra.narration != null ? extra.narration : (doc ? doc.narration : ''), extra.reverses || null, user.name, U.now(), extra.approvedBy || null).lastInsertRowid;
  const ins = db.prepare('INSERT INTO journal_lines(jid,line,account_id,dr,cr,party_id,item_id,wh_id,asset_id,tax_code,tds_code,tds_base,emp,memo) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)');
  const lineIds = [];
  built.lines.forEach((l, i) => { if (!l.dr && !l.cr) return; lineIds.push({ id: ins.run(jid, i + 1, l.acc, l.dr, l.cr, l.party || null, l.item || null, l.wh || null, l.asset || null, l.tax || null, l.tds || null, l.tdsBase == null ? null : l.tdsBase, l.emp || null, l.memo || '').lastInsertRowid, l }); });
  // seal the journal (hash chain)
  const prev = (db.prepare('SELECT hash FROM journal_seals ORDER BY jid DESC LIMIT 1').get() || { hash: 'GENESIS' }).hash;
  db.prepare('INSERT INTO journal_seals(jid,hash,prev_hash) VALUES(?,?,?)').run(jid, U.sha(prev + journalFingerprint(db, jid)), prev);
  // stock ledger
  const sIns = db.prepare('INSERT INTO stock_ledger(jid,doc_id,date,item_id,wh_id,qty,value,unit_cost,src_line,ref_move,kind) VALUES(?,?,?,?,?,?,?,?,?,?,?)');
  built.stock.forEach(m => sIns.run(jid, doc ? doc.id : null, date, m.item, m.wh, m.qty, m.value, m.unit || 0, m.src == null ? null : m.src, m.ref || null, m.kind));
  // open items for every receivable/payable line
  const AR = co.sys('AR'), AP = co.sys('AP'); const newItems = [];
  const oIns = db.prepare('INSERT INTO open_items(jid,doc_id,party_id,ctrl,date,due,amount,ref) VALUES(?,?,?,?,?,?,?,?)');
  lineIds.forEach(({ l }) => { if (l.acc !== AR && l.acc !== AP) return; const ctrl = l.acc === AR ? 'AR' : 'AP'; const amt = ctrl === 'AR' ? l.dr - l.cr : l.cr - l.dr; newItems.push({ id: oIns.run(jid, doc ? doc.id : null, l.party, ctrl, date, l.due || date, amt, doc ? (doc.number || '') : '').lastInsertRowid, amt, ctrl, party: l.party }); });
  // allocations
  const aIns = db.prepare('INSERT INTO allocations(jid,credit_item,debit_item,amount,date) VALUES(?,?,?,?,?)');
  (built.alloc || []).forEach(a => {
    const neg = newItems.find(x => x.ctrl === a.ctrl && x.amt < 0); if (!neg) throw E('Allocation needs a settling entry.');
    let target = a.item;
    if (a.against) { const oi = db.prepare('SELECT id FROM open_items WHERE doc_id=? AND ctrl=? AND amount>0 ORDER BY id LIMIT 1').get(a.against, a.ctrl); if (!oi) return; target = oi.id; const out = outstanding(db, target); a.amount = Math.min(a.amount, out); if (a.amount <= 0) return; }
    if (a.amount) aIns.run(jid, neg.id, target, a.amount, date);
  });
  (built.rawAlloc || []).forEach(a => aIns.run(jid, a.credit, a.debit, a.amount, date));
  // reversal: pair each original open item with its mirror so both are fully settled
  if (extra.reverseItems) { const used = new Set(); extra.reverseItems.forEach(o => { const m = newItems.find(x => !used.has(x.id) && x.ctrl === o.ctrl && x.party === o.party_id && x.amt === -o.amount); if (!m) throw E('Could not match reversal for receivable/payable item.'); used.add(m.id); if (o.amount > 0) aIns.run(jid, m.id, o.id, o.amount, date); else if (o.amount < 0) aIns.run(jid, o.id, m.id, -o.amount, date); }); }
  // asset ledger from lines that carry an asset on fixed-asset accounts
  const fa = new Set(db.prepare("SELECT id FROM accounts WHERE control='FA'").all().map(r => r.id)); const dep = co.sys('ACCDEP');
  const alIns = db.prepare('INSERT INTO asset_ledger(jid,asset_id,date,kind,cost,accdep) VALUES(?,?,?,?,?,?)');
  lineIds.forEach(({ l }) => { if (!l.asset) return; if (fa.has(l.acc)) alIns.run(jid, l.asset, date, extra.assetKind || (l.dr ? 'acquisition' : 'disposal'), l.dr - l.cr, 0); else if (l.acc === dep) alIns.run(jid, l.asset, date, extra.assetKind || (l.cr ? 'depreciation' : 'disposal'), 0, l.cr - l.dr); });
  return { jid, jno, seq };
}
function journalFingerprint(db, jid) {
  const j = db.prepare('SELECT seq,jno,date,kind,doc_id,doc_type,doc_no,reverses FROM journals WHERE id=?').get(jid);
  const ls = db.prepare('SELECT line,account_id,dr,cr,party_id,item_id,wh_id,asset_id,tax_code,tds_code,tds_base FROM journal_lines WHERE jid=? ORDER BY line').all(jid);
  return JSON.stringify([j, ls.map(l => Object.values(l))]);
}
function outstanding(db, itemId) { const it = db.prepare('SELECT amount FROM open_items WHERE id=?').get(itemId); if (!it) return 0; const a = db.prepare('SELECT COALESCE(SUM(amount),0) s FROM allocations WHERE debit_item=?').get(itemId).s; return it.amount - a; }
function unapplied(db, itemId) { const it = db.prepare('SELECT amount FROM open_items WHERE id=?').get(itemId); if (!it) return 0; const a = db.prepare('SELECT COALESCE(SUM(amount),0) s FROM allocations WHERE credit_item=?').get(itemId).s; return -it.amount - a; }

/* ---------- reversal of a posted journal ---------- */
function buildReversal(co, jid, date) {
  const db = co.db; const ERR = [];
  const lines = db.prepare('SELECT * FROM journal_lines WHERE jid=? ORDER BY line').all(jid);
  const J = lines.map(l => ({ acc: l.account_id, dr: l.cr, cr: l.dr, party: l.party_id, item: l.item_id, wh: l.wh_id, asset: l.asset_id, tax: l.tax_code, tds: l.tds_code, tdsBase: l.tds_base == null ? null : -l.tds_base, emp: l.emp, memo: 'Reversal: ' + (l.memo || '') }));
  const st = new Stock(db); const SL = [];
  db.prepare('SELECT * FROM stock_ledger WHERE jid=? ORDER BY id').all(jid).forEach(m => {
    if (m.qty > 0) { const have = st.whq(m.item_id, m.wh_id); if (m.qty > have + 1e-9) ERR.push('Cannot reverse: ' + m.qty + ' units of item #' + m.item_id + ' were received but only ' + have + ' are left in stock. Reverse the later issues first.'); }
    st.move(m.item_id, m.wh_id, -m.qty, -m.value); SL.push({ item: m.item_id, wh: m.wh_id, qty: -m.qty, value: -m.value, unit: m.unit_cost, src: m.src_line, ref: m.id, kind: 'reversal' });
  });
  // receivables/payables: original items must not be settled by other entries
  const items = db.prepare('SELECT * FROM open_items WHERE jid=?').all(jid); const raw = [];
  items.forEach(oi => {
    const others = db.prepare('SELECT a.*, j.jno FROM allocations a JOIN journals j ON j.id=a.jid WHERE (a.debit_item=? OR a.credit_item=?) AND a.jid != ?').all(oi.id, oi.id, jid);
    const net = others.reduce((s, a) => s + a.amount, 0);
    if (net !== 0) { const docs = [...new Set(others.map(a => db.prepare('SELECT doc_no FROM journals WHERE id=?').get(a.jid).doc_no))].join(', '); ERR.push('This entry is already settled or allocated by ' + docs + '. Reverse that first.'); }
  });
  // undo allocations made by this journal
  db.prepare('SELECT * FROM allocations WHERE jid=?').all(jid).forEach(a => raw.push({ credit: a.credit_item, debit: a.debit_item, amount: -a.amount }));
  // asset register: block reversal of acquisitions that already carry depreciation
  db.prepare('SELECT * FROM asset_ledger WHERE jid=?').all(jid).forEach(m => { if (m.cost > 0) { const later = db.prepare('SELECT COUNT(*) n FROM asset_ledger WHERE asset_id=? AND jid != ? AND accdep != 0').get(m.asset_id, jid).n; if (later) ERR.push('The asset has depreciation posted. Reverse the depreciation first.'); } });
  return { lines: J, stock: SL, alloc: [], rawAlloc: raw, items, errors: ERR };
}
module.exports = { build, writeJournal, buildReversal, journalFingerprint, outstanding, unapplied, depreciationLines, deprTarget, assetBal, Stock };
