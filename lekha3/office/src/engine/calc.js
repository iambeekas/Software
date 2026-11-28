'use strict';
/* Tax engine and document arithmetic. All results in paisa. */
const U = require('../util');
const SALES = t => ['INV', 'CN', 'MIN'].includes(t);
const PURCH = t => ['BILL', 'DN', 'MOUT'].includes(t);
const LINE_DOCS = ['INV', 'CN', 'BILL', 'DN', 'MIN', 'MOUT'];

class Ctx {
  constructor(co) { this.co = co; this.db = co.db; this.s = co.settings(); this._tax = {}; this._tds = {}; this._items = {}; this._parties = {}; this._acc = {}; }
  item(id) { if (!id) return null; if (!(id in this._items)) this._items[id] = this.db.prepare('SELECT * FROM items WHERE id=?').get(+id) || null; return this._items[id]; }
  party(id) { if (!id) return null; if (!(id in this._parties)) this._parties[id] = this.db.prepare('SELECT * FROM parties WHERE id=?').get(+id) || null; return this._parties[id]; }
  acc(id) { if (!id) return null; if (!(id in this._acc)) this._acc[id] = this.db.prepare('SELECT * FROM accounts WHERE id=?').get(+id) || null; return this._acc[id]; }
  taxCode(code) { if (!(code in this._tax)) this._tax[code] = this.db.prepare('SELECT * FROM tax_codes WHERE code=?').get(code) || null; return this._tax[code]; }
  taxRate(code, date) { const r = this.db.prepare('SELECT rate, eff_from FROM tax_rates WHERE code=? AND eff_from<=? ORDER BY eff_from DESC LIMIT 1').get(code, date); return r || { rate: 0, eff_from: '' }; }
  tdsCode(code) { if (!(code in this._tds)) this._tds[code] = this.db.prepare('SELECT * FROM tds_codes WHERE code=?').get(code) || null; return this._tds[code]; }
  tdsRate(code, date) { const r = this.db.prepare('SELECT rate, eff_from FROM tds_rates WHERE code=? AND eff_from<=? ORDER BY eff_from DESC LIMIT 1').get(code, date); return r || { rate: 0, eff_from: '' }; }
}

/* base quantity in the item's main unit */
function qtyBase(l, it) { const q = U.qty(l.qty); return (l.unit === 'alt' && it && it.conv > 0) ? U.qty(q * it.conv) : q; }

/* one line: net, VAT, reverse-charge VAT and TDS, with a trace of how each was determined */
function lineCalc(ctx, doc, l) {
  const t = doc.type; const s = ctx.s; const trace = [];
  const isAmt = t === 'MIN' || t === 'MOUT' || l.kind === 'charge';
  const q = isAmt ? 1 : U.qty(l.qty);
  const rate = Number(l.rate || 0); const disc = Number(l.disc || 0);
  let gross = Math.round(q * rate * 100 * (1 - disc / 100));
  let code = l.tax || (SALES(t) ? s.vat.defaultSales : PURCH(t) ? s.vat.defaultPurch : 'NOVAT');
  let tc = ctx.taxCode(code) || { code, kind: 'none' };
  let kind = tc.kind;
  if (kind === 'standard' && SALES(t) && !s.vatReg) { trace.push(code + ' not applied: company is not VAT registered'); kind = 'none'; code = 'NOVAT'; }
  if (kind === 'standard' && (t === 'BILL' || t === 'DN') && s.vat.claimOnlyRegistered) { const p = ctx.party(doc.party_id); if (p && !p.vat_reg) { trace.push(code + ' not applied: supplier is not VAT registered'); kind = 'none'; code = 'NOVAT'; } }
  const r = (kind === 'standard' || kind === 'reverse') ? ctx.taxRate(code, doc.date) : { rate: 0, eff_from: '' };
  let net, vat = 0, rcm = 0;
  if (kind === 'standard' && doc.data.inclusive) { net = Math.round(gross / (1 + r.rate / 100)); vat = gross - net; trace.push(code + ' ' + r.rate + '% (rate from ' + r.eff_from + ') included in price'); }
  else { net = gross; if (kind === 'standard') { vat = Math.round(net * r.rate / 100); trace.push(code + ' ' + r.rate + '% (rate from ' + r.eff_from + ') on ' + (net / 100).toFixed(2)); } if (kind === 'reverse') { rcm = Math.round(net * r.rate / 100); trace.push(code + ' reverse charge ' + r.rate + '% on ' + (net / 100).toFixed(2)); } }
  let tds = 0, tdsRate = 0;
  if (l.tds && PURCH(t)) {
    const tr = ctx.tdsRate(l.tds, doc.date); tdsRate = tr.rate;
    if (l.tdsAmt !== '' && l.tdsAmt != null && !isNaN(+l.tdsAmt)) { tds = U.toP(l.tdsAmt); trace.push('TDS ' + l.tds + ' entered manually ' + (tds / 100).toFixed(2)); }
    else { tds = Math.round(net * tr.rate / 100); trace.push('TDS ' + l.tds + ' ' + tr.rate + '% (rate from ' + tr.eff_from + ') on ' + (net / 100).toFixed(2) + ' before VAT'); }
  }
  return { net, vat, rcm, tds, kind, code, vatRate: r.rate, tdsRate, trace };
}

function computeDoc(ctx, doc) {
  const d = doc.data; const t = doc.type; const out = { lines: [], net: 0, vat: 0, rcm: 0, tds: 0, taxable: 0, zero: 0, exempt: 0, total: 0, due: 0 };
  if (LINE_DOCS.includes(t)) {
    (d.lines || []).forEach(l => { const c = lineCalc(ctx, doc, l); out.lines.push(c); out.net += c.net; out.vat += c.vat; out.rcm += c.rcm; out.tds += c.tds; if (c.kind === 'standard') out.taxable += c.net; else if (c.kind === 'zero') out.zero += c.net; else out.exempt += c.net; });
    const round = U.toP(d.round || 0);
    out.round = round; out.total = out.net + out.vat + round;
    if (t === 'MIN') out.tdsIn = U.toP(d.tdsIn || 0);
    out.due = PURCH(t) ? out.total - out.tds : out.total;
  } else if (t === 'RCPT' || t === 'PAY') { out.total = U.toP(d.amount) + U.toP(d.tds) + U.toP(d.disc); out.due = out.total; }
  else if (t === 'TRF') out.total = U.toP(d.amount);
  else if (t === 'JNL' || t === 'OPEN') { (d.lines || []).forEach(l => { out.total += U.toP(l.dr); out.cr = (out.cr || 0) + U.toP(l.cr); }); }
  else if (t === 'VATPAY') out.total = U.toP(d.output) - U.toP(d.input);
  else if (t === 'DISP') out.total = U.toP(d.proceeds);
  return out;
}
module.exports = { Ctx, lineCalc, computeDoc, qtyBase, SALES, PURCH, LINE_DOCS };
