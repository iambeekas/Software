'use strict';
/* Validation rule engine. Each rule returns errors (block) or warnings (inform). */
const U = require('../util');
const D = require('../defaults');
const { Ctx, computeDoc, qtyBase, LINE_DOCS, SALES, PURCH } = require('./calc');
const { outstanding } = require('./posting');

function validate(co, doc, stage) {
  const ctx = new Ctx(co); const db = co.db; const s = ctx.s; const d = doc.data || {}; const t = doc.type; const T = D.DOC_TYPES[t];
  const errors = [], warnings = []; const err = (code, msg, field) => errors.push({ code, msg, field }); const warn = (code, msg, field) => warnings.push({ code, msg, field });
  if (!T) { err('TYPE', 'Unknown document type.'); return { errors, warnings }; }
  // ---- dates and periods
  if (!U.isDate(doc.date)) err('DATE', 'Enter a valid date.', 'date');
  else {
    let p; try { p = co.periodFor(doc.date, true); } catch (e) { err('DATE_RANGE', e.message, 'date'); }
    if (p && p.status !== 'open') err('PERIOD_CLOSED', 'The period ' + p.name + ' is ' + p.status + '. Entries cannot be dated in it.', 'date');
    const fy = p && db.prepare('SELECT * FROM fiscal_years WHERE id=?').get(p.fy_id); if (fy && fy.status === 'closed') err('FY_CLOSED', 'The financial year ' + fy.name + ' is closed.', 'date');
    if (doc.date > U.addDays(U.today(), s.futureDays || 0)) warn('FUTURE', 'The date is in the future.', 'date');
  }
  // ---- party
  let party = null;
  if (T.party) {
    if (!doc.party_id) err('PARTY', 'Choose the ' + T.party + '.', 'party');
    else { party = ctx.party(doc.party_id); if (!party) err('PARTY', 'The ' + T.party + ' was not found.', 'party'); else { if (!party.active) err('PARTY_INACTIVE', party.name + ' is inactive.', 'party'); if (party.kind !== 'both' && party.kind !== T.party) warn('PARTY_KIND', party.name + ' is set up as a ' + party.kind + '.', 'party'); } }
  } else if (doc.party_id) party = ctx.party(doc.party_id);
  const accOk = (id, where) => { const a = ctx.acc(id); if (!a) { err('ACC', where + ': choose an account.'); return null; } if (!a.active) err('ACC_INACTIVE', where + ': account ' + a.code + ' is archived.'); return a; };
  const bankOk = (id, label) => { const a = ctx.acc(id); if (!a) err('BANK', 'Choose the ' + label + ' account.', label); else if (!a.bank) err('BANK', a.name + ' is not a bank or cash account.', label); return a; };
  const C = computeDoc(ctx, doc);
  // ---- lines
  if (LINE_DOCS.includes(t)) {
    if (!(d.lines || []).length) err('LINES', 'Add at least one line.');
    (d.lines || []).forEach((l, i) => {
      const w = 'Line ' + (i + 1); const it = ctx.item(l.item); const c = C.lines[i] || {};
      if (l.item && !it) err('ITEM', w + ': item not found.');
      if (it && !it.active) err('ITEM_INACTIVE', w + ': ' + it.name + ' is inactive.');
      const isAmt = t === 'MIN' || t === 'MOUT' || l.kind === 'charge';
      if (!isAmt && !(U.qty(l.qty) > 0)) err('QTY', w + ': quantity must be more than zero.');
      if (!isAmt && Number(l.rate) < 0) err('RATE', w + ': rate cannot be negative.');
      if (Number(l.disc || 0) < 0 || Number(l.disc || 0) > 100) err('DISC', w + ': discount must be between 0 and 100%.');
      if (l.tax && !ctx.taxCode(l.tax)) err('TAX', w + ': VAT code ' + l.tax + ' does not exist.');
      if (l.unit === 'alt' && !(it && it.conv > 0)) err('UNIT', w + ': this item has no alternate unit.');
      if (!(it && it.type === 'stock') && !l.asset && !(l.kind === 'charge' && l.landed)) {
        const a = l.acc ? accOk(l.acc, w) : (it ? null : (err('ACC', w + ': choose an item or an account.'), null));
        if (a) {
          if (['AR', 'AP', 'INV', 'FA', 'FADEP'].includes(a.control)) err('ACC_CONTROL', w + ': ' + a.name + ' is a control account. ' + ({ AR: 'Use a receipt.', AP: 'Use a payment.', INV: 'Choose a stock item instead.', FA: 'Choose the fixed asset on the line.', FADEP: 'Use a depreciation run.' })[a.control]);
          if (a.bank) err('ACC_BANK', w + ': a bank account cannot be a line account here.');
          if (SALES(t) && t !== 'MIN' && L(a) === 'expense') warn('ACC_TYPE', w + ': ' + a.name + ' is an expense account on a sale.');
          if (PURCH(t) && L(a) === 'income') warn('ACC_TYPE', w + ': ' + a.name + ' is an income account on a purchase.');
        }
      }
      if (l.asset) { const fa = db.prepare('SELECT * FROM fixed_assets WHERE id=?').get(+l.asset); if (!fa) err('ASSET', w + ': fixed asset not found.'); else if (fa.status !== 'active') err('ASSET', w + ': ' + fa.name + ' is disposed.'); if (!PURCH(t)) err('ASSET', w + ': assets can only be capitalised on purchases and expenses.'); }
      if (it && it.type === 'stock' && ['INV', 'CN', 'BILL', 'DN'].includes(t) && l.wh && !db.prepare('SELECT 1 FROM warehouses WHERE id=? AND active=1').get(+l.wh)) err('WH', w + ': warehouse not found.');
      if (l.tds) { const tc = ctx.tdsCode(l.tds); if (!tc) err('TDS', w + ': TDS code ' + l.tds + ' does not exist.'); else if (tc.threshold && c.net < tc.threshold) warn('TDS_THRESHOLD', w + ': payment is below the ' + tc.code + ' threshold of ' + (tc.threshold / 100).toFixed(2) + '. Check whether TDS applies.'); if (party && !party.pan) warn('TDS_PAN', 'TDS is deducted but ' + party.name + ' has no PAN. Add it before filing e-TDS.'); }
      if (l.kind === 'charge' && l.landed && !['BILL'].includes(t)) err('LANDED', w + ': landed cost can only be added on a purchase bill.');
      if (l.kind === 'charge' && l.landedFor) { const b = db.prepare('SELECT * FROM documents WHERE id=?').get(+l.landedFor); if (!b || b.type !== 'BILL' || b.status !== 'posted') err('LANDED', w + ': choose a posted purchase bill for the landed cost.'); }
      if (c.kind === 'none' && l.tax === 'VAT13' && (t === 'BILL' || t === 'DN') && party && !party.vat_reg) warn('VAT_UNREG', w + ': ' + party.name + ' is not VAT registered, so no input VAT is claimed.');
    });
    if (Math.abs(C.round || 0) > (s.maxRounding || 100)) err('ROUND', 'Rounding cannot be more than ' + ((s.maxRounding || 100) / 100).toFixed(2) + '.');
    if (C.total < 0) err('TOTAL', 'The total cannot be negative.');
    if (t === 'BILL' && party && doc.ref) { const dup = db.prepare("SELECT number FROM documents WHERE type='BILL' AND party_id=? AND ref=? AND id != ? AND status IN ('submitted','approved','posted')").get(party.id, doc.ref, doc.id || 0); if (dup) err('DUP_BILL', 'Supplier bill no. ' + doc.ref + ' from ' + party.name + ' is already entered as ' + dup.number + '.', 'ref'); }
    if (t === 'BILL' && !doc.ref) warn('BILL_REF', "Enter the supplier's bill number — it is needed in the VAT purchase book.", 'ref');
    if (t === 'INV' && party && C.total >= 10000000 && !party.pan) warn('BUYER_PAN', 'Large tax invoice: add the buyer\'s PAN.');
    if (t === 'INV' && party && party.credit_limit) { const bal = arBalance(db, party.id); if (bal + C.total > party.credit_limit) warn('CREDIT_LIMIT', party.name + ' will be over the credit limit of ' + (party.credit_limit / 100).toFixed(2) + '.'); }
    if (['MIN', 'MOUT'].includes(t)) bankOk(d.bank, 'bank');
    if ((t === 'CN' || t === 'DN') && d.against) returnsCheck();
    if ((t === 'CN' || t === 'DN') && !d.against) warn('RETURN_LINK', 'Link the return to the original ' + (t === 'CN' ? 'invoice' : 'bill') + ' so stock goes back at the original cost.', 'against');
  }
  function returnsCheck() {
    const o = db.prepare('SELECT * FROM documents WHERE id=?').get(+d.against); const base = t === 'CN' ? 'INV' : 'BILL';
    if (!o || o.type !== base || o.status !== 'posted') { err('RETURN_LINK', 'Choose a posted ' + (t === 'CN' ? 'sales invoice' : 'purchase bill') + '.', 'against'); return; }
    if (o.party_id !== +doc.party_id) err('RETURN_PARTY', 'The original document is for a different party.', 'against');
    const ol = JSON.parse(o.data).lines; const prev = db.prepare("SELECT data FROM documents WHERE type=? AND status='posted' AND link_doc=? AND id != ?").all(t, o.id, doc.id || 0).map(r => JSON.parse(r.data).lines).flat();
    (d.lines || []).forEach((l, i) => { if (l.ref == null || l.ref === '') return; const src = ol[+l.ref]; if (!src) { err('RETURN_LINE', 'Line ' + (i + 1) + ': original line not found.'); return; } const it = ctx.item(src.item); const done = prev.filter(p => +p.ref === +l.ref).reduce((s2, p) => s2 + qtyBase(p, it), 0); if (qtyBase(l, it) + done > qtyBase(src, it) + 1e-9) err('RETURN_QTY', 'Line ' + (i + 1) + ': returning more than was ' + (t === 'CN' ? 'sold' : 'bought') + ' (' + qtyBase(src, it) + ', already returned ' + done + ').'); });
  }
  // ---- receipts and payments
  if (t === 'RCPT' || t === 'PAY') {
    bankOk(d.bank, 'bank'); const tot = U.toP(d.amount) + U.toP(d.tds) + U.toP(d.disc);
    if (!(U.toP(d.amount) > 0) && !(U.toP(d.tds) > 0)) err('AMOUNT', 'Enter the amount.', 'amount');
    let al = 0; const ctrl = t === 'RCPT' ? 'AR' : 'AP';
    (d.alloc || []).forEach(a => { const amt = U.toP(a.amt); if (!amt) return; al += amt; const oi = db.prepare('SELECT * FROM open_items WHERE id=?').get(+a.item); if (!oi || oi.ctrl !== ctrl || oi.party_id !== +doc.party_id || oi.amount <= 0) err('ALLOC', 'An allocation does not belong to this party.'); else { const out = outstanding(db, oi.id); if (amt > out) err('ALLOC_OVER', 'Allocation to ' + oi.ref + ' is more than its balance of ' + (out / 100).toFixed(2) + '.'); } });
    if (al > tot) err('ALLOC_TOTAL', 'Allocated ' + (al / 100).toFixed(2) + ' is more than the amount settled ' + (tot / 100).toFixed(2) + '.');
    if (al < tot) warn('ADVANCE', ((tot - al) / 100).toFixed(2) + ' is not allocated and will be held as an advance on account.');
  }
  if (t === 'TRF') { bankOk(d.from, 'from'); bankOk(d.to, 'to'); if (+d.from === +d.to) err('TRF_SAME', 'Choose two different accounts.'); if (!(U.toP(d.amount) > 0)) err('AMOUNT', 'Enter the amount.', 'amount'); }
  // ---- journals
  if (t === 'JNL' || t === 'OPEN') {
    let dr = 0, cr = 0; const ls = (d.lines || []).filter(l => l.acc || U.toP(l.dr) || U.toP(l.cr));
    if (ls.length < 2) err('LINES', 'A journal needs at least two lines.');
    ls.forEach((l, i) => {
      const w = 'Line ' + (i + 1); const a = accOk(l.acc, w); const D1 = U.toP(l.dr), C1 = U.toP(l.cr);
      if (D1 < 0 || C1 < 0) err('NEG', w + ': amounts cannot be negative.'); if (D1 && C1) err('BOTH', w + ': enter either a debit or a credit.'); if (!D1 && !C1) err('ZERO', w + ': enter an amount.');
      dr += D1; cr += C1; if (!a) return;
      if (a.control === 'INV') err('JNL_INV', w + ': inventory changes need a stock journal so the stock ledger stays in step.');
      if (a.control === 'FA' || a.control === 'FADEP') { if (!l.asset) err('JNL_FA', w + ': choose the fixed asset this line relates to, so the asset register stays in step.'); }
      if ((a.control === 'AR' || a.control === 'AP') && !l.party) err('JNL_PARTY', w + ': choose the customer or supplier for ' + a.name + '.');
      if (a.control === 'TAX' && t === 'JNL') warn('JNL_TAX', w + ': manual entries to ' + a.name + ' will not appear in the VAT or TDS registers.');
    });
    if (dr !== cr) err('BALANCE', 'Debits (' + (dr / 100).toFixed(2) + ') and credits (' + (cr / 100).toFixed(2) + ') must be equal.');
    if (t === 'JNL' && s.requireNarrationJNL && !(doc.narration || '').trim()) err('NARRATION', 'Enter a narration explaining the journal.', 'narration');
  }
  if (['ADJ', 'STR', 'NRV'].includes(t)) {
    if (!(d.lines || []).length) err('LINES', 'Add at least one item.');
    (d.lines || []).forEach((l, i) => { const it = ctx.item(l.item); if (!it || it.type !== 'stock') err('ITEM', 'Line ' + (i + 1) + ': choose a stock item.'); if (t === 'ADJ' && !U.qty(l.qty)) err('QTY', 'Line ' + (i + 1) + ': enter a quantity (negative to take out).'); if (t === 'STR' && !(U.qty(l.qty) > 0)) err('QTY', 'Line ' + (i + 1) + ': enter the quantity.'); if (t === 'NRV' && !(U.toP(l.nrv) >= 0)) err('NRV', 'Line ' + (i + 1) + ': enter net realisable value per unit.'); });
    if (t === 'STR' && (!d.from || !d.to || +d.from === +d.to)) err('STR', 'Choose two different warehouses.');
    if (t === 'ADJ' && d.reason === 'opening' && !doc.narration) warn('NARRATION', 'Add a narration for opening stock.');
  }
  if (t === 'DISP') { bankOk(d.bank, 'bank'); const a = db.prepare('SELECT * FROM fixed_assets WHERE id=?').get(+d.asset); if (!a) err('ASSET', 'Choose the asset.'); else if (doc.date < a.in_use) err('ASSET_DATE', 'Disposal date is before the asset was put into use.'); }
  if (t === 'VATPAY') { bankOk(d.bank, 'bank'); if (U.toP(d.output) - U.toP(d.input) <= 0) err('VAT_CREDIT', 'There is no VAT to pay — the credit carries forward.'); }
  return { errors, warnings, totals: C };
}
function L(a) { return D.TYPE_OF(a.cls); }
function arBalance(db, party) { return db.prepare("SELECT COALESCE(SUM(amount),0) s FROM open_items WHERE party_id=? AND ctrl='AR'").get(party).s; }
module.exports = { validate };
